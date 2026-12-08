// The sign-up grant on Elysium (grants/signup-elysium.ts) against a real Test
// USDC on a local chain (anvil), with the queue and the database in memory.
// The reservation rules live in SQL (start_signup_grant); here a reserved row
// is set up directly and what's tested is sending, recovery and safety.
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
import { recoverElysiumGrants, sendElysiumGrant } from "../grants/signup-elysium.ts";

const URL = process.env.ANVIL_URL;
const root = new globalThis.URL("../../../", import.meta.url);
const artifact = (name: string) =>
  JSON.parse(readFileSync(new globalThis.URL(`contracts/out/${name}.sol/${name}.json`, root), "utf8")) as { abi: unknown[]; bytecode: { object: Hex } };

type Admin = Parameters<typeof sendElysiumGrant>[0];
type Row = Record<string, unknown>;

describe("Sign-up grants on Elysium", { skip: !URL && "ANVIL_URL not set" }, () => {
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

  /** A grant as start_signup_grant leaves it: reserved, not sent. */
  function reserve(wallet: string, cents = 500, extra: Row = {}): string {
    const userId = crypto.randomUUID();
    db.rows("signup_grants").push({ user_id: userId, wallet, cents, chain: "elysium", status: "pending", attempts: 0, tx_signature: null, error: null, updated_at: new Date().toISOString(), ...extra });
    return userId;
  }
  const grant = (userId: string) => db.rows("signup_grants").find((r) => r.user_id === userId)!;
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

  it("a reserved grant is sent from the welcome wallet and recorded with its transaction", async () => {
    await mint(welcome.address, 10_000);
    const user = someone();
    const before = await cents(welcome.address);
    const id = reserve(user);
    assert.equal(await sendElysiumGrant(admin, id, user, 500), "sent");
    assert.equal(await cents(user), 500);
    assert.equal(await cents(welcome.address), before - 500);
    const g = grant(id);
    assert.equal(g.status, "confirmed");
    assert.match(String(g.tx_signature), /^0x[0-9a-f]{64}$/);
    assert.equal(g.attempts, 1);
    assert.equal(await reader.getBalance({ address: user }), BigInt(0), "the new user needs no gas");
  });

  it("a welcome wallet too low to pay sends nothing", async () => {
    const user = someone();
    const id = reserve(user, 999_999_00);
    assert.equal(await sendElysiumGrant(admin, id, user, 999_999_00), "low_balance");
    assert.equal(grant(id).status, "pending", "left for the caller to release");
    assert.equal(await cents(user), 0);
  });

  it("a bad wallet address sends nothing", async () => {
    const id = reserve("not-a-wallet");
    assert.equal(await sendElysiumGrant(admin, id, "not-a-wallet", 500), "failed");
  });

  it("recovery finishes a grant whose request died after queueing it, and never sends it twice", async () => {
    const user = someone();
    const id = reserve(user, 500, { status: "sent", attempts: 1 });
    // What the dead request had done: the job queued under this attempt's key, nothing more.
    const deps = queueDeps(admin);
    const data = encodeFunctionData({ abi: usdcAbi, functionName: "transfer", args: [user, BigInt(5_000_000)] });
    await enqueue(deps, { key: `signup_grant:${id}:1`, role: "welcome", kind: "signup_grant", to: cfg.usdc, data, userId: id });
    await processQueue(deps); // the settle cron works the queue first
    await processQueue(deps);
    assert.ok((await recoverElysiumGrants(admin)) >= 1);
    assert.equal(grant(id).status, "confirmed");
    assert.equal(await cents(user), 500);
    await processQueue(deps);
    await recoverElysiumGrants(admin);
    assert.equal(await cents(user), 500, "paid once");
  });

  it("recovery fails a grant that was never queued, but only once it's clearly abandoned", async () => {
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    const abandoned = reserve(someone(), 500, { status: "sent", attempts: 1, updated_at: old });
    const live = reserve(someone(), 500, { status: "sent", attempts: 1 });
    const stuck = reserve(someone(), 500, { status: "pending", updated_at: old });
    await recoverElysiumGrants(admin);
    assert.equal(grant(abandoned).status, "failed");
    assert.equal(grant(stuck).status, "failed");
    assert.equal(grant(live).status, "sent", "a request may be about to queue it");
  });
});
