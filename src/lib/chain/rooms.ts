// Settling an Elysium room on chain: post the result, wait out the correction
// window, then pay every position the contract holds. No database here — the
// settlement engine (settlement/settle-elysium.ts) mirrors what this returns —
// so it's tested end to end on a local chain.
//
//   result   resolve(yes|no|void) by the resolver, once; or voidExpired by the
//            relayer if the room passed its expiry with no result
//   window   payable 30 minutes after the result (the owner's one correction)
//   pay      settle in steps, then claimMany over EVERY staker on chain, so a
//            stake the database never recorded (an orphan) is paid too
//
// Every send goes through the queue with a fixed key, so a re-run or a racing
// run never sends twice: the contract pays each position at most once anyway.

import { encodeFunctionData, keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import { rivalyRoomsAbi } from "./abi.ts";
import type { ChainConfig } from "./config.ts";
import { settleJob, type QueueDeps, type TxRow } from "./queue.ts";
import { chainRoomId } from "./stakes.ts";

export type ChainOutcome = "yes" | "no" | "void";
const OUTCOMES = [null, "yes", "no", "void"] as const;
const OUTCOME_CODE: Record<ChainOutcome, number> = { yes: 1, no: 2, void: 3 };

/** Positions per settle step and per claimMany: well inside a block's gas. */
export const SETTLE_STEPS = BigInt(300);
export const CLAIMS_PER_TX = 60;

export interface ChainRoom {
  exists: boolean;
  outcome: ChainOutcome | null;
  settled: boolean;
  expiryVoid: boolean;
  lockAt: number;
  expiresAt: number;
  resolvedAt: number;
  yesCents: number;
  noCents: number;
  stakerSlots: number;
  rivalyFeeCents: number;
  hostFeeCents: number;
  rivalyBps: number;
  hostBps: number;
}

export async function readRoom(reader: PublicClient, cfg: ChainConfig, roomUuid: string): Promise<ChainRoom> {
  const v = await reader.readContract({ address: cfg.rooms, abi: rivalyRoomsAbi, functionName: "room", args: [chainRoomId(roomUuid)] });
  return {
    exists: v.lockAt !== 0,
    outcome: OUTCOMES[v.outcome] ?? null,
    settled: v.settled,
    expiryVoid: v.expiryVoid,
    lockAt: Number(v.lockAt),
    expiresAt: Number(v.expiresAt),
    resolvedAt: Number(v.resolvedAt),
    yesCents: Number(v.yesCents),
    noCents: Number(v.noCents),
    stakerSlots: Number(v.stakerSlots),
    rivalyFeeCents: Number(v.rivalyFeeCents),
    hostFeeCents: Number(v.hostFeeCents),
    rivalyBps: Number(v.rivalyBps),
    hostBps: Number(v.hostBps),
  };
}

/** Every address that ever staked in the room, in staking order (repeats removed). */
export async function allStakers(reader: PublicClient, cfg: ChainConfig, roomUuid: string, slots: number): Promise<Address[]> {
  const id = chainRoomId(roomUuid);
  const out: Address[] = [];
  for (let from = 0; from < slots; from += 200) {
    const page = await reader.readContract({
      address: cfg.rooms,
      abi: rivalyRoomsAbi,
      functionName: "stakers",
      args: [id, BigInt(from), BigInt(200)],
    });
    out.push(...page);
  }
  return [...new Set(out)];
}

async function owedTo(reader: PublicClient, cfg: ChainConfig, roomUuid: string, who: Address[]): Promise<Map<Address, number>> {
  const id = chainRoomId(roomUuid);
  const owed = await Promise.all(
    who.map((w) => reader.readContract({ address: cfg.rooms, abi: rivalyRoomsAbi, functionName: "owed", args: [id, w] })),
  );
  return new Map(who.map((w, i) => [w, Number(owed[i])]));
}

export type PayState =
  | { state: "no_room" } // nothing on chain (no stake ever landed)
  | { state: "waiting"; outcome: ChainOutcome | null; payableAt: number | null; detail?: string }
  | { state: "paid"; outcome: ChainOutcome; room: ChainRoom; paid: Map<Address, { cents: number; tx: Hex }> };

const done = (row: TxRow) => row.status === "confirmed";

/**
 * One pass at settling a room on chain. Safe to call every minute until it
 * says "paid": each step is skipped once the chain shows it happened.
 * `decided` is the database's result; the chain's own outcome wins if they
 * differ (a room voided at expiry, or the owner's correction).
 */
export async function payRoomOnChain(
  deps: QueueDeps,
  cfg: ChainConfig,
  roomUuid: string,
  decided: ChainOutcome,
  nowSeconds: number,
  jobTimeoutMs = 8_000,
): Promise<PayState> {
  const reader = deps.reader;
  const id = chainRoomId(roomUuid);
  let room = await readRoom(reader, cfg, roomUuid);
  if (!room.exists) return { state: "no_room" };

  // 1. The result, once.
  if (room.outcome === null) {
    const job =
      nowSeconds >= room.expiresAt
        ? {
            key: `void_expired:${roomUuid}`,
            role: "relayer" as const,
            kind: "void_expired",
            data: encodeFunctionData({ abi: rivalyRoomsAbi, functionName: "voidExpired", args: [id] }),
          }
        : {
            key: `resolve:${roomUuid}`,
            role: "resolver" as const,
            kind: "resolve",
            data: encodeFunctionData({ abi: rivalyRoomsAbi, functionName: "resolve", args: [id, OUTCOME_CODE[decided]] }),
          };
    const row = await settleJob(deps, { ...job, to: cfg.rooms, ref: { room: roomUuid } }, jobTimeoutMs);
    if (!done(row)) return { state: "waiting", outcome: null, payableAt: null, detail: `${job.kind} ${row.status}` };
    room = await readRoom(reader, cfg, roomUuid);
    if (room.outcome === null) return { state: "waiting", outcome: null, payableAt: null, detail: "result not visible yet" };
  }
  const outcome = room.outcome;

  // 2. The correction window (none after an expiry void).
  const payableAt = room.expiryVoid ? room.resolvedAt : room.resolvedAt + 30 * 60;
  if (!room.expiryVoid && nowSeconds < payableAt) return { state: "waiting", outcome, payableAt };

  // 3. Settle in steps (large rooms), then pay everyone the chain still owes.
  for (let step = 0; !room.settled && step < 20; step++) {
    const row = await settleJob(
      deps,
      {
        key: `settle:${roomUuid}:${step}`,
        role: "relayer",
        kind: "settle",
        to: cfg.rooms,
        data: encodeFunctionData({ abi: rivalyRoomsAbi, functionName: "settle", args: [id, SETTLE_STEPS] }),
        ref: { room: roomUuid },
      },
      jobTimeoutMs,
    );
    room = await readRoom(reader, cfg, roomUuid);
    // A reverted step is fine if another run settled the room meanwhile.
    if (!room.settled && !done(row)) return { state: "waiting", outcome, payableAt, detail: `settle ${row.status}` };
  }
  if (!room.settled) return { state: "waiting", outcome, payableAt, detail: "settling" };

  const stakers = await allStakers(reader, cfg, roomUuid, room.stakerSlots);
  const before = await owedTo(reader, cfg, roomUuid, stakers);
  const toPay = stakers.filter((s) => (before.get(s) ?? 0) > 0);
  const paid = new Map<Address, { cents: number; tx: Hex }>();
  for (let i = 0; i < toPay.length; i += CLAIMS_PER_TX) {
    const chunk = toPay.slice(i, i + CLAIMS_PER_TX);
    // The key names who's in the batch, so a later run with fewer left to pay
    // makes a new job instead of finding an old one.
    const row = await settleJob(
      deps,
      {
        key: `claim:${roomUuid}:${keccak256(toHex(chunk.join(","))).slice(2, 18)}`,
        role: "relayer",
        kind: "claim_many",
        to: cfg.rooms,
        data: encodeFunctionData({ abi: rivalyRoomsAbi, functionName: "claimMany", args: [id, chunk] }),
        ref: { room: roomUuid, count: chunk.length },
      },
      jobTimeoutMs,
    );
    if (done(row) && row.tx_hash) {
      for (const a of chunk) paid.set(a, { cents: before.get(a) ?? 0, tx: row.tx_hash as Hex });
      continue;
    }
    if (row.status !== "reverted" && row.status !== "cancelled") continue; // still landing: next run
    // The batch failed: one at a time, so one payout that can't land doesn't hold up the rest.
    for (const a of chunk) {
      const one = await settleJob(
        deps,
        {
          key: `claim1:${roomUuid}:${a.toLowerCase()}`,
          role: "relayer",
          kind: "claim",
          to: cfg.rooms,
          data: encodeFunctionData({ abi: rivalyRoomsAbi, functionName: "claim", args: [id, a] }),
          ref: { room: roomUuid, staker: a },
        },
        jobTimeoutMs,
      );
      if (done(one) && one.tx_hash) paid.set(a, { cents: before.get(a) ?? 0, tx: one.tx_hash as Hex });
    }
  }

  // Everyone paid? (Losers are owed 0 and stay as they are.)
  const after = await owedTo(reader, cfg, roomUuid, stakers);
  const unpaid = stakers.filter((s) => (after.get(s) ?? 0) > 0);
  if (unpaid.length > 0) return { state: "waiting", outcome, payableAt, detail: `${unpaid.length} payout(s) still landing` };
  return { state: "paid", outcome, room, paid };
}
