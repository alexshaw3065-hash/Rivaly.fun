// Elysium wallet history (history.ts) against a real Test USDC on a local chain
// (anvil), with the database in memory. "Rooms" here is a plain wallet standing
// in for the escrow, so stakes and payouts are ordinary transfers to and from
// it: what's under test is reading, netting, labelling and saving them.
// Skipped unless ANVIL_URL is set. Run with --test-concurrency=1 (see queue.anvil.test.ts).

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicClient, createTestClient, createWalletClient, http, parseEther, type Address, type Hex, type PrivateKeyAccount, type PublicClient } from "viem";
import { foundry } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { type ChainConfig } from "./config.ts";
import { historyLabel, HISTORY_BATCH, readWalletMoves, syncElysiumHistory } from "./history.ts";
import { MemoryAdmin } from "./testing/memory-admin.ts";

const URL = process.env.ANVIL_URL;
const root = new globalThis.URL("../../../", import.meta.url);
const artifact = (name: string) =>
  JSON.parse(readFileSync(new globalThis.URL(`contracts/out/${name}.sol/${name}.json`, root), "utf8")) as { abi: unknown[]; bytecode: { object: Hex } };

type Admin = Parameters<typeof syncElysiumHistory>[0];
const MICROS = BigInt(1_000_000);

describe("Elysium wallet history on a local chain", { skip: !URL && "ANVIL_URL not set" }, () => {
  const transport = http(URL);
  const reader = createPublicClient({ chain: foundry, transport }) as PublicClient;
  const test = createTestClient({ chain: foundry, mode: "anvil", transport });
  const owner = privateKeyToAccount(generatePrivateKey());
  const rooms = privateKeyToAccount(generatePrivateKey());
  let cfg: ChainConfig;
  const usdcAbi = artifact("TestUSDC").abi;

  async function send(from: PrivateKeyAccount, to: Address, dollars: number) {
    const w = createWalletClient({ account: from, chain: foundry, transport });
    const hash = await w.writeContract({ address: cfg.usdc, abi: usdcAbi, functionName: "transfer", args: [to, BigInt(dollars) * MICROS] });
    await reader.waitForTransactionReceipt({ hash });
    return hash;
  }

  async function funded(dollars: number) {
    const a = privateKeyToAccount(generatePrivateKey());
    await test.setBalance({ address: a.address, value: parseEther("1") });
    const w = createWalletClient({ account: owner, chain: foundry, transport });
    const hash = await w.writeContract({ address: cfg.usdc, abi: usdcAbi, functionName: "mint", args: [a.address, BigInt(dollars) * MICROS] });
    await reader.waitForTransactionReceipt({ hash });
    return { account: a, mint: hash };
  }

  before(async () => {
    await test.setAutomine(true);
    for (const a of [owner, rooms]) await test.setBalance({ address: a.address, value: parseEther("10") });
    const a = artifact("TestUSDC");
    const w = createWalletClient({ account: owner, chain: foundry, transport });
    const hash = await w.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args: [owner.address] });
    const usdc = (await reader.waitForTransactionReceipt({ hash })).contractAddress!;
    const other = privateKeyToAccount(generatePrivateKey()).address;
    cfg = { chain: foundry, rpcUrl: URL!, usdc, rooms: rooms.address, transfers: other };
    const mint = await w.writeContract({ address: usdc, abi: a.abi, functionName: "mint", args: [rooms.address, BigInt(1_000) * MICROS] });
    await reader.waitForTransactionReceipt({ hash: mint });
  });

  it("deposits, stakes, payouts and withdrawals are each read, labelled and saved once", async () => {
    const { account: user, mint } = await funded(100);
    const friend = privateKeyToAccount(generatePrivateKey()).address;
    const stake = await send(user, rooms.address, 25);
    const payout = await send(rooms, user.address, 40);
    const out = await send(user, friend, 15);

    const db = new MemoryAdmin();
    const admin = db as unknown as Admin;
    const userId = crypto.randomUUID();
    assert.equal(await syncElysiumHistory(admin, reader, cfg, userId, user.address), 4);

    const rows = db.rows("wallet_transactions");
    const row = (h: Hex) => rows.find((r) => String(r.tx_signature).toLowerCase() === h.toLowerCase())!;
    const show = (h: Hex) => {
      const r = row(h);
      return [historyLabel(cfg, r.type as "deposit" | "withdrawal", r.counterparty_address as string | null), r.amount_micros];
    };
    assert.deepEqual(show(mint), ["deposit", 100_000_000]);
    assert.deepEqual(show(stake), ["stake", 25_000_000]);
    assert.deepEqual(show(payout), ["payout", 40_000_000]);
    assert.deepEqual(show(out), ["withdrawal", 15_000_000]);
    assert.equal(String(row(out).counterparty_address).toLowerCase(), friend.toLowerCase());
    for (const r of rows) {
      assert.equal(r.user_id, userId);
      assert.ok(!Number.isNaN(Date.parse(String(r.created_at))));
    }

    // Loading again adds nothing; a new move adds just that one.
    assert.equal(await syncElysiumHistory(admin, reader, cfg, userId, user.address), 0);
    const later = await send(user, friend, 1);
    assert.equal(await syncElysiumHistory(admin, reader, cfg, userId, user.address), 1);
    assert.deepEqual(show(later), ["withdrawal", 1_000_000]);
    assert.equal(rows.length, 5);
  });

  it("only this wallet's moves are read, newest first", async () => {
    const { account: a } = await funded(10);
    const { account: b } = await funded(10);
    await send(b, rooms.address, 3); // someone else's stake
    const first = await send(a, b.address, 2);
    const second = await send(b, a.address, 1);
    const moves = await readWalletMoves(reader, cfg, a.address);
    assert.equal(moves.length, 3); // mint, first, second
    assert.equal(moves[0].hash, second);
    assert.equal(moves[1].hash, first);
    assert.equal(moves[0].delta, MICROS);
    assert.equal(moves[1].delta, -BigInt(2) * MICROS);
    assert.equal(moves[1].counterparty?.toLowerCase(), b.address.toLowerCase());
  });

  it("a long history is saved a batch at a time, newest first, until it's all there", async () => {
    const { account: user } = await funded(HISTORY_BATCH + 10);
    const sink = privateKeyToAccount(generatePrivateKey()).address;
    for (let i = 0; i < HISTORY_BATCH + 5; i++) await send(user, sink, 1);
    const db = new MemoryAdmin();
    const admin = db as unknown as Admin;
    const id = crypto.randomUUID();
    assert.equal(await syncElysiumHistory(admin, reader, cfg, id, user.address), HISTORY_BATCH);
    assert.equal(await syncElysiumHistory(admin, reader, cfg, id, user.address), 6); // 5 sends + the mint
    assert.equal(await syncElysiumHistory(admin, reader, cfg, id, user.address), 0);
  });
});
