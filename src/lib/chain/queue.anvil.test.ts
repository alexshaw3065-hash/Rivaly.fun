// The transaction queue against a real local chain (anvil). Skipped unless
// ANVIL_URL is set, e.g.:  anvil --host 0.0.0.0  then
//   ANVIL_URL=http://127.0.0.1:8545 node --test --test-concurrency=1 src/lib/chain/*.anvil.test.ts
// (one file at a time: they share one chain, and some move its clock).
// Covers: idempotent jobs, servers racing for nonces, stuck transactions,
// lost broadcasts, jobs that fail before or after they're mined.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  http,
  parseEther,
  type Address,
  type PublicClient,
} from "viem";
import { foundry } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { enqueue, processQueue, type QueueDeps, type Signer } from "./queue.ts";
import { MemoryQueueStore } from "./queue-store.ts";

const URL = process.env.ANVIL_URL;
const REVERTS = "0x60006000fd"; // PUSH1 0 PUSH1 0 REVERT
const STOPS = "0x00"; // STOP: any call succeeds

describe("transaction queue on a local chain", { skip: !URL && "ANVIL_URL not set" }, () => {
  const transport = http(URL);
  const reader = createPublicClient({ chain: foundry, transport }) as PublicClient;
  const test = createTestClient({ chain: foundry, mode: "anvil", transport });

  async function freshDeps(extra: Partial<QueueDeps> = {}) {
    const account = privateKeyToAccount(generatePrivateKey());
    await test.setBalance({ address: account.address, value: parseEther("10") });
    const relayer = createWalletClient({ account, chain: foundry, transport }) as unknown as Signer;
    const store = new MemoryQueueStore();
    const deps: QueueDeps = { store, reader, signers: { relayer }, chainId: foundry.id, stuckAfterMs: 60_000, ...extra };
    return { deps, store, from: account.address };
  }

  const randomAddress = () => privateKeyToAccount(generatePrivateKey()).address;
  const transfer = (key: string, to: Address, wei = BigInt(1000)) =>
    ({ key, role: "relayer", kind: "test_send", to, data: "0x", value: wei }) as const;

  async function drain(deps: QueueDeps, rounds = 6) {
    for (let i = 0; i < rounds; i++) await processQueue(deps);
  }

  before(async () => {
    await test.setAutomine(true);
  });

  it("sends each job once, in nonce order, even when enqueued twice", async () => {
    const { deps, store, from } = await freshDeps();
    const to = [randomAddress(), randomAddress(), randomAddress()];
    for (let i = 0; i < 3; i++) await enqueue(deps, transfer(`a${i}`, to[i]));
    await enqueue(deps, transfer("a0", to[0])); // a retry of the same job
    await drain(deps);

    const rows = [...store.rows.values()];
    assert.equal(rows.length, 3, "one row per job");
    assert.deepEqual(rows.map((r) => r.status), ["confirmed", "confirmed", "confirmed"]);
    assert.deepEqual(rows.map((r) => r.nonce), [0, 1, 2]);
    for (const a of to) assert.equal(await reader.getBalance({ address: a }), BigInt(1000));
    assert.equal(await reader.getTransactionCount({ address: from }), 3);
  });

  it("three servers working the queue at once never reuse a nonce or pay twice", async () => {
    const { deps, store, from } = await freshDeps();
    const to = Array.from({ length: 6 }, randomAddress);
    for (let i = 0; i < 6; i++) await enqueue(deps, transfer(`r${i}`, to[i]));
    await Promise.all([processQueue(deps), processQueue(deps), processQueue(deps)]);
    await drain(deps);

    const rows = [...store.rows.values()];
    assert.ok(rows.every((r) => r.status === "confirmed"), rows.map((r) => `${r.status} ${r.last_error}`).join("; "));
    assert.deepEqual(rows.map((r) => r.nonce).sort(), [0, 1, 2, 3, 4, 5]);
    for (const a of to) assert.equal(await reader.getBalance({ address: a }), BigInt(1000), "paid exactly once");
    assert.equal(await reader.getTransactionCount({ address: from }), 6);
  });

  it("hands out nonces from the queue even when the node's pending count lags", async () => {
    // Two servers can read the node's pending count before either broadcasts
    // (or read different nodes). The queue's own lock must still give each job
    // its own nonce: here the node reports 0 pending every time.
    const { deps, store, from } = await freshDeps();
    const lagging = Object.create(reader) as PublicClient;
    lagging.getTransactionCount = (async (args: Parameters<PublicClient["getTransactionCount"]>[0]) =>
      args.blockTag === "pending" ? 0 : reader.getTransactionCount(args)) as PublicClient["getTransactionCount"];
    deps.reader = lagging;
    const to = Array.from({ length: 4 }, randomAddress);
    for (let i = 0; i < 4; i++) await enqueue(deps, transfer(`g${i}`, to[i]));
    await drain(deps);

    const rows = [...store.rows.values()];
    assert.deepEqual(rows.map((r) => r.nonce), [0, 1, 2, 3]);
    assert.ok(rows.every((r) => r.status === "confirmed"));
    for (const a of to) assert.equal(await reader.getBalance({ address: a }), BigInt(1000));
    assert.equal(await reader.getTransactionCount({ address: from }), 4);
  });

  it("re-sends a stuck transaction with the same nonce and higher fees", async () => {
    const { deps, store, from } = await freshDeps();
    const to = randomAddress();
    await test.setAutomine(false);
    try {
      await enqueue(deps, transfer("s1", to));
      await processQueue(deps);
      let row = (await store.byKey("s1"))!;
      assert.equal(row.status, "sent");
      const firstFee = BigInt(row.max_fee_per_gas!);

      deps.stuckAfterMs = 0;
      await processQueue(deps);
      row = (await store.byKey("s1"))!;
      assert.equal(row.replaced_hashes.length, 1, "old hash kept");
      assert.equal(row.nonce, 0, "same nonce");
      assert.ok(BigInt(row.max_fee_per_gas!) >= (firstFee * BigInt(125)) / BigInt(100), "fees raised");

      await test.mine({ blocks: 1 });
      await processQueue(deps);
      row = (await store.byKey("s1"))!;
      assert.equal(row.status, "confirmed");
      assert.equal(await reader.getBalance({ address: to }), BigInt(1000), "paid once, not twice");
      assert.equal(await reader.getTransactionCount({ address: from }), 1);
    } finally {
      await test.setAutomine(true);
    }
  });

  it("recovers when the broadcast is lost after the hash was saved", async () => {
    const { deps, store } = await freshDeps({ stuckAfterMs: 0 });
    let drop = true;
    const flaky = Object.create(reader) as PublicClient;
    flaky.sendRawTransaction = (async (args: Parameters<PublicClient["sendRawTransaction"]>[0]) => {
      if (drop) {
        drop = false;
        throw new Error("network down");
      }
      return reader.sendRawTransaction(args);
    }) as PublicClient["sendRawTransaction"];
    deps.reader = flaky;
    const to = randomAddress();

    await enqueue(deps, transfer("l1", to));
    await processQueue(deps);
    let row = (await store.byKey("l1"))!;
    assert.equal(row.status, "sent", "recorded before broadcast");
    assert.match(row.last_error ?? "", /network down/);

    await drain(deps);
    row = (await store.byKey("l1"))!;
    assert.equal(row.status, "confirmed");
    assert.equal(await reader.getBalance({ address: to }), BigInt(1000));
  });

  it("drops a job that fails its check before it has a nonce, without blocking the next", async () => {
    const { deps, store, from } = await freshDeps({ maxPreflightAttempts: 2 });
    const reverter = randomAddress();
    await test.setCode({ address: reverter, bytecode: REVERTS });
    await enqueue(deps, { key: "p1", role: "relayer", kind: "test_call", to: reverter, data: "0x1234" });
    await processQueue(deps);
    assert.equal((await store.byKey("p1"))!.status, "queued");
    await processQueue(deps);
    const dropped = (await store.byKey("p1"))!;
    assert.equal(dropped.status, "cancelled");
    assert.equal(dropped.nonce, null, "no nonce used");

    const to = randomAddress();
    await enqueue(deps, transfer("p2", to));
    await drain(deps);
    assert.equal((await store.byKey("p2"))!.nonce, 0, "the next job takes nonce 0");
    assert.equal(await reader.getTransactionCount({ address: from }), 1);
  });

  it("records a job that was mined but reverted", async () => {
    const { deps, store } = await freshDeps();
    const target = randomAddress();
    await test.setCode({ address: target, bytecode: STOPS });
    await test.setAutomine(false);
    try {
      await enqueue(deps, { key: "m1", role: "relayer", kind: "test_call", to: target, data: "0x1234" });
      await processQueue(deps);
      assert.equal((await store.byKey("m1"))!.status, "sent");
      await test.setCode({ address: target, bytecode: REVERTS }); // the world changed before it mined
      await test.mine({ blocks: 1 });
      await processQueue(deps);
      assert.equal((await store.byKey("m1"))!.status, "reverted");
    } finally {
      await test.setAutomine(true);
    }
  });

  it("turns a job that holds a nonce but can't run into a no-op, so the key never stalls", async () => {
    const { deps, store, from } = await freshDeps();
    const target = randomAddress();
    await test.setCode({ address: target, bytecode: REVERTS });
    const job = await enqueue(deps, { key: "n1", role: "relayer", kind: "test_call", to: target, data: "0x1234" });
    await store.assignNonce(job.id, 0); // a server crashed right after taking the nonce
    const to = randomAddress();
    await enqueue(deps, transfer("n2", to));
    await drain(deps);

    const cancelled = (await store.byKey("n1"))!;
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.nonce, 0);
    assert.equal(cancelled.to_address, from, "a no-op to itself");
    assert.equal((await store.byKey("n2"))!.status, "confirmed");
    assert.equal(await reader.getTransactionCount({ address: from }), 2, "nonce 0 used by the no-op, 1 by the next job");
  });
});
