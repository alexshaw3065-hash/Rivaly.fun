// The Test USDC faucet (grants/faucet.ts) against a real Test USDC on a local
// chain (anvil), with the queue and the database in memory. The claim rules
// live in SQL (start_faucet_claim); here a reserved claim is set up directly
// and what's tested is sending, recovery and safety.
// Skipped unless ANVIL_URL is set. Run with --test-concurrency=1 (see queue.anvil.test.ts).

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, parseEther, type Address, type Hex, type PublicClient } from "viem";
import { foundry } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { setChainConfigForTests, type ChainConfig } from "./config.ts";
import { MemoryQueueStore } from "./queue-store.ts";
import { enqueue, processQueue } from "./queue.ts";
import { queueDeps, setQueueStoreForTests } from "./stake-flow.ts";
import { usdcCents } from "./stakes.ts";
import { MemoryAdmin } from "./testing/memory-admin.ts";
import { faucetKey, recoverFaucetClaims, sendFaucetClaim } from "../grants/faucet.ts";

const URL = process.env.ANVIL_URL;
const root = new globalThis.URL("../../../", import.meta.url);
const artifact = (name: string) =>
  JSON.parse(readFileSync(new globalThis.URL(`contracts/out/${name}.sol/${name}.json`, root), "utf8")) as { abi: unknown[]; bytecode: { object: Hex } };

type Admin = Parameters<typeof sendFaucetClaim>[0];
type Row = Record<string, unknown>;

describe("Test USDC faucet on Elysium", { skip: !URL && "ANVIL_URL not set" }, () => {
  const transport = http(URL);
  const reader = createPublicClient({ chain: foundry, transport }) as PublicClient;
  const test = createTestClient({ chain: foundry, mode: "anvil", transport });
  const owner = privateKeyToAccount(generatePrivateKey());
  const relayerKey = generatePrivateKey();
  const welcomeKey = generatePrivateKey();
  const welcome = privateKeyToAccount(welcomeKey);
  const store = new MemoryQueueStore();
  const db = new MemoryAdmin();
  const admin = db as unknown as Admin;
  let cfg: ChainConfig;
  const usdcAbi = artifact("TestUSDC").abi;

  async function mint(to: Address, cents: number) {
    const w = createWalletClient({ account: owner, chain: foundry, transport });
    const hash = await w.writeContract({ address: cfg.usdc, abi: usdcAbi, functionName: "mint", args: [to, BigInt(cents) * BigInt(10_000)] });
    await reader.waitForTransactionReceipt({ hash });
  }

  /** A claim as start_faucet_claim leaves it: reserved, not sent. */
  function reserve(wallet: string, cents = 1000, extra: Row = {}) {
    const claim = { id: crypto.randomUUID(), userId: crypto.randomUUID(), wallet, cents };
    db.rows("faucet_claims").push({ id: claim.id, user_id: claim.userId, wallet, cents, status: "pending", tx_hash: null, error: null, updated_at: new Date().toISOString(), ...extra });
    return claim;
  }
  const row = (id: string) => db.rows("faucet_claims").find((r) => r.id === id);
  const cents = (a: Address) => usdcCents(reader, cfg, a);
  const someone = () => privateKeyToAccount(generatePrivateKey()).address;

  before(async () => {
    await test.setAutomine(true);
    for (const a of [owner.address, privateKeyToAccount(relayerKey).address, welcome.address]) await test.setBalance({ address: a, value: parseEther("1") });
    const a = artifact("TestUSDC");
    const w = createWalletClient({ account: owner, chain: foundry, transport });
    const hash = await w.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args: [owner.address] });
    const usdc = (await reader.waitForTransactionReceipt({ hash })).contractAddress!;
    cfg = { chain: foundry, rpcUrl: URL!, usdc, rooms: someone(), transfers: someone() };

    process.env.ELYSIUM_RELAYER_KEY = relayerKey;
    process.env.ELYSIUM_WELCOME_KEY = welcomeKey;
    setChainConfigForTests(cfg);
    setQueueStoreForTests(store);
  });

  after(() => {
    setChainConfigForTests(undefined);
    setQueueStoreForTests(null);
    delete process.env.ELYSIUM_RELAYER_KEY;
    delete process.env.ELYSIUM_WELCOME_KEY;
  });

  it("a reserved claim is sent from the welcome wallet and recorded with its transaction", async () => {
    await mint(welcome.address, 10_000);
    const user = someone();
    const before = await cents(welcome.address);
    const c = reserve(user);
    assert.equal(await sendFaucetClaim(admin, c), "sent");
    assert.equal(await cents(user), 1000);
    assert.equal(await cents(welcome.address), before - 1000);
    assert.equal(row(c.id)!.status, "confirmed");
    assert.match(String(row(c.id)!.tx_hash), /^0x[0-9a-f]{64}$/);
    assert.equal(await reader.getBalance({ address: user }), BigInt(0), "the user needs no gas");
  });

  it("a welcome wallet too low to pay sends nothing and drops the reservation", async () => {
    const user = someone();
    const c = reserve(user, 999_999_00);
    assert.equal(await sendFaucetClaim(admin, c), "low_balance");
    assert.equal(row(c.id), undefined, "doesn't count against the cooldown or today's cap");
    assert.equal(await cents(user), 0);
  });

  it("a bad wallet address sends nothing", async () => {
    const c = reserve("not-a-wallet");
    assert.equal(await sendFaucetClaim(admin, c), "failed");
    assert.equal(row(c.id)!.status, "failed");
  });

  it("recovery finishes a claim whose request died after queueing it, and never sends it twice", async () => {
    const user = someone();
    const c = reserve(user, 1000, { status: "sent" });
    const deps = queueDeps(admin);
    const data = encodeFunctionData({ abi: usdcAbi, functionName: "transfer", args: [user, BigInt(10_000_000)] });
    await enqueue(deps, { key: faucetKey(c.id), role: "welcome", kind: "faucet", to: cfg.usdc, data, userId: c.userId });
    await processQueue(deps);
    await processQueue(deps);
    assert.ok((await recoverFaucetClaims(admin)) >= 1);
    assert.equal(row(c.id)!.status, "confirmed");
    assert.equal(await cents(user), 1000);
    await processQueue(deps);
    await recoverFaucetClaims(admin);
    assert.equal(await cents(user), 1000, "paid once");
  });

  it("recovery fails a claim that was never queued, but only once it's clearly abandoned", async () => {
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    const abandoned = reserve(someone(), 1000, { status: "sent", updated_at: old });
    const live = reserve(someone(), 1000, { status: "sent" });
    const stuck = reserve(someone(), 1000, { status: "pending", updated_at: old });
    await recoverFaucetClaims(admin);
    assert.equal(row(abandoned.id)!.status, "failed");
    assert.equal(row(stuck.id)!.status, "failed");
    assert.equal(row(live.id)!.status, "sent", "a request may be about to queue it");
  });
});
