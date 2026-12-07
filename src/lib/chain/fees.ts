// Server-only. Fees from Elysium rooms: they sit in the RivalyRooms contract
// (each host's balance, and Rivaly's accrued 3%) and are paid from it. The
// ledger is the same as Solana's (room_fees / fee_claims, chain 'elysium'):
//
//   host claim       start_host_claim(chain 'elysium') → claimHostFees(host)
//   Rivaly collect   start_rivaly_withdrawal(chain 'elysium') → collectTreasury()
//
// The claim is recorded before anything is sent and the send is a keyed
// queue job, so a double tap or a retry never sends twice; anything left
// unfinished is settled from the queue by the settlement cron.
// The contract pays a host their WHOLE on-chain balance, so a claim only
// goes ahead when the ledger and the chain agree on the amount.

import type { Address, Hex } from "viem";
import { encodeFunctionData } from "viem";
import type { createAdminClient } from "@/lib/supabase/admin";
import { rivalyRoomsAbi, testUsdcAbi } from "./abi.ts";
import { chainConfig, UNITS_PER_CENT, type ChainConfig } from "./config.ts";
import { settleJob, type TxRow } from "./queue.ts";
import { chainReader } from "./server.ts";
import { elysiumReady, queueDeps } from "./stake-flow.ts";

if (typeof window !== "undefined") {
  throw new Error("src/lib/chain/fees.ts must never be bundled for the browser.");
}

type Admin = ReturnType<typeof createAdminClient>;

const HOST_MIN_CENTS = 100;
const hostKey = (claimId: string) => `host_claim:${claimId}`;
const collectKey = (claimId: string) => `rivaly_collect:${claimId}`;

function cfg(): ChainConfig {
  const c = chainConfig();
  if (!c) throw new Error("Elysium isn't configured.");
  return c;
}

const read = <T>(functionName: string, args: unknown[] = []) =>
  chainReader().readContract({ address: cfg().rooms, abi: rivalyRoomsAbi, functionName, args } as never) as Promise<T>;

export async function hostBalanceCents(host: Address): Promise<number> {
  return Number(await read<bigint>("hostBalanceCents", [host]));
}

/** What the contract holds against what it owes, and the fee balances in it (cents). */
export async function contractBooks() {
  const c = cfg();
  const [heldUnits, owed, treasuryAccrued, treasury] = await Promise.all([
    chainReader().readContract({ address: c.usdc, abi: testUsdcAbi, functionName: "balanceOf", args: [c.rooms] }),
    read<bigint>("liabilitiesCents"),
    read<bigint>("treasuryAccruedCents"),
    read<Address>("treasury"),
  ]);
  const heldCents = Number(heldUnits / UNITS_PER_CENT);
  return { heldCents, owedCents: Number(owed), treasuryAccruedCents: Number(treasuryAccrued), treasury, solvent: heldCents >= Number(owed) };
}

export type FeeClaimResult = { ok: true; cents: number; txHash: Hex | null; landed: boolean } | { ok: false; error: string; quiet?: boolean };

/** Applies a finished (or still running) queue job to its fee_claims row. */
async function applyJob(admin: Admin, claimId: string, row: TxRow): Promise<"confirmed" | "failed" | "sent"> {
  if (row.status === "confirmed") {
    await admin
      .from("fee_claims")
      .update({ status: "confirmed", payout_tx_signature: row.tx_hash, confirmed_at: new Date().toISOString() })
      .eq("id", claimId);
    return "confirmed";
  }
  if (row.status === "reverted" || row.status === "cancelled") {
    // Nothing moved: the fees go back to claimable.
    await admin.from("fee_claims").update({ status: "failed" }).eq("id", claimId).in("status", ["pending", "sent"]);
    return "failed";
  }
  await admin.from("fee_claims").update({ status: "sent", payout_tx_signature: row.tx_hash }).eq("id", claimId).eq("status", "pending");
  return "sent";
}

/**
 * A host's Elysium earnings, all at once, from the contract to their wallet.
 * `quiet` errors mean "nothing to claim here" (no Elysium fees, or under $1),
 * so the caller can show the Solana result instead.
 */
export async function claimElysiumHostFees(admin: Admin, userId: string, wallet: Address): Promise<FeeClaimResult> {
  if (!elysiumReady()) return { ok: false, error: "Claims are paused right now — try again soon.", quiet: true };

  const { data: started, error } = await admin.rpc("start_host_claim", { p_user: userId, p_wallet: wallet, p_min_cents: HOST_MIN_CENTS, p_chain: "elysium" });
  if (error) {
    if (error.message.includes("claim_in_progress")) return { ok: false, error: "Your last claim is still on its way." };
    if (error.message.includes("below_minimum")) return { ok: false, error: "You can claim once you've earned $1.", quiet: true };
    return { ok: false, error: "Couldn't start the claim — try again." };
  }
  const claim = (Array.isArray(started) ? started[0] : started) as { claim_id: string; cents: number } | null;
  if (!claim) return { ok: false, error: "Couldn't start the claim — try again." };
  const cents = Number(claim.cents);

  // The contract pays the whole on-chain balance: the ledger must match it.
  const onChain = await hostBalanceCents(wallet).catch(() => null);
  if (onChain !== cents) {
    await admin.from("fee_claims").update({ status: "failed" }).eq("id", claim.claim_id).eq("status", "pending");
    if (onChain !== null && onChain > cents) return { ok: false, error: "Your latest earnings are still being recorded — try again in a minute." };
    console.error(`[fees] host claim ${claim.claim_id}: ledger ${cents}c, contract ${onChain ?? "unreadable"}c for ${wallet}`);
    return { ok: false, error: "Couldn't start the claim — try again in a moment." };
  }

  const row = await settleJob(queueDeps(admin), {
    key: hostKey(claim.claim_id),
    role: "relayer",
    kind: "host_claim",
    to: cfg().rooms,
    data: encodeFunctionData({ abi: rivalyRoomsAbi, functionName: "claimHostFees", args: [wallet] }),
    userId,
    ref: { claim: claim.claim_id, cents },
  });
  const state = await applyJob(admin, claim.claim_id, row);
  if (state === "failed") return { ok: false, error: "Couldn't send your earnings — nothing moved. Try again." };
  return { ok: true, cents, txHash: (row.tx_hash as Hex | null) ?? null, landed: state === "confirmed" };
}

/** Rivaly's Elysium fees, collected from the contract to the treasury it names. */
export async function collectElysiumTreasury(admin: Admin, adminId: string | null): Promise<FeeClaimResult> {
  if (!elysiumReady()) return { ok: false, error: "Elysium isn't configured on this deployment." };
  const books = await contractBooks();
  const { data: started, error } = await admin.rpc("start_rivaly_withdrawal", { p_admin: adminId, p_wallet: books.treasury, p_chain: "elysium" });
  if (error) {
    if (error.message.includes("withdrawal_in_progress")) return { ok: false, error: "A collection is already on its way." };
    if (error.message.includes("nothing_to_withdraw")) return { ok: false, error: "Nothing to collect yet." };
    return { ok: false, error: error.message };
  }
  const claim = (Array.isArray(started) ? started[0] : started) as { claim_id: string; cents: number };
  const cents = Number(claim.cents);
  if (books.treasuryAccruedCents !== cents) {
    await admin.from("fee_claims").update({ status: "failed" }).eq("id", claim.claim_id).eq("status", "pending");
    return { ok: false, error: `The ledger says ${cents}¢ but the contract holds ${books.treasuryAccruedCents}¢ for Rivaly — wait for settlement to finish, then try again.` };
  }
  const row = await settleJob(queueDeps(admin), {
    key: collectKey(claim.claim_id),
    role: "relayer",
    kind: "rivaly_collect",
    to: cfg().rooms,
    data: encodeFunctionData({ abi: rivalyRoomsAbi, functionName: "collectTreasury", args: [] }),
    ref: { claim: claim.claim_id, cents, treasury: books.treasury },
  });
  const state = await applyJob(admin, claim.claim_id, row);
  if (state === "failed") return { ok: false, error: "The collection failed — nothing moved." };
  return { ok: true, cents, txHash: (row.tx_hash as Hex | null) ?? null, landed: state === "confirmed" };
}

/** Elysium claims left pending/sent: finished from their queue rows (settlement cron). */
export async function recoverElysiumClaims(admin: Admin): Promise<void> {
  if (!elysiumReady()) return;
  const cutoff = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data } = await admin
    .from("fee_claims")
    .select("id, kind")
    .eq("chain", "elysium")
    .in("status", ["pending", "sent"])
    .lt("created_at", cutoff)
    .limit(50);
  if (!data?.length) return;
  const store = queueDeps(admin).store;
  for (const c of data as { id: string; kind: string }[]) {
    const row = await store.byKey(c.kind === "host" ? hostKey(c.id) : collectKey(c.id));
    if (!row) {
      // Never queued (the request died first): nothing was sent.
      await admin.from("fee_claims").update({ status: "failed" }).eq("id", c.id).in("status", ["pending", "sent"]);
      continue;
    }
    await applyJob(admin, c.id, row);
  }
}
