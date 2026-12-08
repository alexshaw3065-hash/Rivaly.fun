// Server-only. The Test USDC faucet (testnet only — remove before mainnet).
// A claim is reserved in the database (start_faucet_claim: admin switch,
// cooldown per account and per wallet, daily cap), then sent from the Elysium
// welcome wallet through the transaction queue like the sign-up grant, so it's
// written down before it's broadcast and never sent twice.
//
//   sendFaucetClaim()     balance check → row marked 'sent' → queue → confirmed / failed / still going
//   recoverFaucetClaims() finishes 'sent' claims from their queue rows (settle cron)

import { encodeFunctionData, type Address } from "viem";
import type { createAdminClient } from "@/lib/supabase/admin";
import { testUsdcAbi } from "../chain/abi.ts";
import { centsToUnits, chainConfig } from "../chain/config.ts";
import { settleJob, type TxRow } from "../chain/queue.ts";
import { evmAddress, queueDeps } from "../chain/stake-flow.ts";
import { elysiumGrantsReady, elysiumWelcomeStatus } from "./signup-elysium.ts";

type Admin = ReturnType<typeof createAdminClient>;

const MIN_HYPE = 0.001;
const STALE_MS = 5 * 60_000;

export type FaucetResult = "sent" | "low_balance" | "failed" | "pending";

export const faucetKey = (claimId: string) => `faucet:${claimId}`;

async function setRow(admin: Admin, id: string, patch: Record<string, unknown>) {
  await admin.from("faucet_claims").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
}

async function finish(admin: Admin, id: string, row: TxRow): Promise<FaucetResult> {
  if (row.status === "confirmed" && row.tx_hash) {
    await setRow(admin, id, { status: "confirmed", tx_hash: row.tx_hash, confirmed_at: new Date().toISOString() });
    return "sent";
  }
  if (row.status === "reverted" || row.status === "cancelled") {
    await setRow(admin, id, { status: "failed", tx_hash: row.tx_hash, error: row.last_error?.slice(0, 200) ?? `${row.status} on-chain` });
    return "failed";
  }
  if (row.tx_hash) await setRow(admin, id, { tx_hash: row.tx_hash });
  return "pending";
}

/**
 * Sends a reserved claim (faucet_claims row 'pending').
 * "low_balance": nothing was sent and the reservation is removed, so it
 * doesn't count against the user's cooldown or today's cap.
 */
export async function sendFaucetClaim(admin: Admin, claim: { id: string; userId: string; wallet: string; cents: number }): Promise<FaucetResult> {
  const cfg = chainConfig();
  const to = evmAddress(claim.wallet);
  if (!cfg || !to || !elysiumGrantsReady()) {
    await setRow(admin, claim.id, { status: "failed", error: "faucet not configured" });
    return "failed";
  }

  const welcome = await elysiumWelcomeStatus();
  if (!welcome || welcome.usdcCents < claim.cents || welcome.hype < MIN_HYPE) {
    await admin.from("faucet_claims").delete().eq("id", claim.id).eq("status", "pending");
    console.warn("[faucet] Elysium welcome wallet is low — faucet paused until it's topped up");
    return "low_balance";
  }

  // Written down before anything is queued: if this request dies, recovery
  // finds the job by its key instead of sending again.
  await setRow(admin, claim.id, { status: "sent" });
  try {
    const row = await settleJob(queueDeps(admin), {
      key: faucetKey(claim.id),
      role: "welcome",
      kind: "faucet",
      to: cfg.usdc,
      data: encodeFunctionData({ abi: testUsdcAbi, functionName: "transfer", args: [to as Address, centsToUnits(claim.cents)] }),
      userId: claim.userId,
      ref: { faucet_cents: claim.cents, to },
    });
    return finish(admin, claim.id, row);
  } catch {
    // Queued or not, recovery settles it from the queue (or fails it if nothing was queued).
    return "pending";
  }
}

/** Claims left 'pending' or 'sent' (a request died, or the chain was slow): finish each. */
export async function recoverFaucetClaims(admin: Admin): Promise<number> {
  if (!elysiumGrantsReady()) return 0;
  const { data } = await admin.from("faucet_claims").select("id, status, updated_at").in("status", ["pending", "sent"]).limit(50);
  const deps = queueDeps(admin);
  let resolved = 0;
  for (const c of (data ?? []) as { id: string; status: string; updated_at: string }[]) {
    const stale = Date.now() - new Date(c.updated_at).getTime() > STALE_MS;
    const row = c.status === "sent" ? await deps.store.byKey(faucetKey(c.id)) : null;
    if (!row) {
      // Never queued (the request died first): nothing was sent. Only after a
      // wait, so a live request that's about to queue it is left alone.
      if (!stale) continue;
      await setRow(admin, c.id, { status: "failed", error: "interrupted before sending" });
      resolved++;
      continue;
    }
    if ((await finish(admin, c.id, row)) !== "pending") resolved++;
  }
  return resolved;
}
