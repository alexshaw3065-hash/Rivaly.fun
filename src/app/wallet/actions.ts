"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { escrowConfigured, sendSignedBatch, signPayoutBatch } from "@/lib/escrow/escrow";
import { claimElysiumHostFees } from "@/lib/chain/fees";
import { elysiumReady, evmAddress } from "@/lib/chain/stake-flow";

// Claiming host earnings: the whole claimable balance in one transfer to your
// wallet ($1 minimum). The same safety as winnings: the claim is recorded
// (start_host_claim) before anything is signed, its transaction is stored
// before it's sent, and anything that doesn't finish here is settled by the
// settlement cron — landed → confirmed, failed/expired → released back to
// claimable. One claim in flight per host per chain, enforced in the database.
//
// Each fee is paid from the chain that holds it: Solana rooms' from the
// escrow wallet, Elysium rooms' from the RivalyRooms contract (chain/fees.ts).
// While both exist, one tap claims each that has $1 or more.

const MIN_CLAIM_CENTS = 100;

export type ClaimResult =
  | { ok: true; cents: number; signature: string; landed: boolean }
  | { ok: false; error: string };

/** `quiet`: nothing to claim on this chain (so the other chain's result is what counts). */
type ChainClaim = ClaimResult | { ok: false; error: string; quiet: true };

export async function claimHostEarnings(): Promise<ClaimResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in to claim." };

  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("dynamic_wallet_address, evm_wallet_address").eq("id", user.id).maybeSingle();
  const solWallet = (profile?.dynamic_wallet_address as string | null | undefined) ?? null;
  const evmWallet = evmAddress(profile?.evm_wallet_address);

  let elysium: ChainClaim = { ok: false, error: "", quiet: true };
  if (evmWallet && elysiumReady()) {
    const r = await claimElysiumHostFees(admin, user.id, evmWallet).catch(() => ({ ok: false as const, error: "Couldn't start the claim — try again." }));
    elysium = r.ok ? { ok: true, cents: r.cents, signature: r.txHash ?? "", landed: r.landed } : "quiet" in r && r.quiet ? { ok: false, error: r.error, quiet: true } : { ok: false, error: r.error };
  }
  const solana = await claimSolanaHostFees(admin, user.id, solWallet);

  if (elysium.ok && solana.ok) {
    return { ok: true, cents: elysium.cents + solana.cents, signature: solana.signature || elysium.signature, landed: elysium.landed && solana.landed };
  }
  if (elysium.ok) return elysium;
  if (solana.ok) return solana;
  // Neither paid: the error that matters is one that isn't just "nothing here".
  if (!("quiet" in elysium)) return { ok: false, error: elysium.error };
  return { ok: false, error: solana.error };
}

/** Solana rooms' host fees, from the escrow wallet (unchanged from before Elysium). */
async function claimSolanaHostFees(admin: ReturnType<typeof createAdminClient>, userId: string, wallet: string | null): Promise<ChainClaim> {
  if (!escrowConfigured()) return { ok: false, error: "Claims are paused right now — try again soon.", quiet: true };
  if (!wallet) return { ok: false, error: "Your wallet is still being set up — try again in a moment.", quiet: true };

  const { data: started, error: startError } = await admin.rpc("start_host_claim", { p_user: userId, p_wallet: wallet, p_min_cents: MIN_CLAIM_CENTS });
  if (startError) {
    if (startError.message.includes("claim_in_progress")) return { ok: false, error: "Your last claim is still on its way." };
    if (startError.message.includes("below_minimum")) return { ok: false, error: "You can claim once you've earned $1.", quiet: true };
    return { ok: false, error: "Couldn't start the claim — try again." };
  }
  const claim = (Array.isArray(started) ? started[0] : started) as { claim_id: string; cents: number } | null;
  if (!claim) return { ok: false, error: "Couldn't start the claim — try again." };
  const cents = Number(claim.cents);

  let signed;
  try {
    signed = await signPayoutBatch([{ to: wallet, cents }]);
  } catch {
    // Nothing was signed, so nothing can land: release the balance now.
    await admin.from("fee_claims").update({ status: "failed" }).eq("id", claim.claim_id).eq("status", "pending");
    return { ok: false, error: "Couldn't reach Solana — try again in a moment." };
  }
  await admin
    .from("fee_claims")
    .update({ status: "sent", payout_tx_signature: signed.signature, payout_valid_until_height: signed.lastValidBlockHeight })
    .eq("id", claim.claim_id);

  try {
    await sendSignedBatch(signed);
  } catch {
    // It may still land; the settlement cron checks the chain and either
    // confirms it or releases the balance. Never resend from here.
    return { ok: true, cents, signature: signed.signature, landed: false };
  }
  await admin.from("fee_claims").update({ status: "confirmed", confirmed_at: new Date().toISOString() }).eq("id", claim.claim_id);
  return { ok: true, cents, signature: signed.signature, landed: true };
}
