"use server";

// Test USDC faucet (testnet only — remove before mainnet). Who's asking, then
// the database decides (start_faucet_claim) and lib/grants/faucet.ts sends.

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { elysiumCoversUser } from "@/lib/chain/switch";
import { chainConfig } from "@/lib/chain/config";
import { elysiumGrantsReady } from "@/lib/grants/signup-elysium";
import { sendFaucetClaim } from "@/lib/grants/faucet";
import { faucetState, type FaucetState } from "./state";

export type ClaimResult = { ok: true; cents: number; state: FaucetState } | { ok: false; error: string; state: FaucetState | null };

const REASONS: Record<string, string> = {
  faucet_off: "The faucet is closed right now.",
  no_wallet: "Your wallet isn't ready yet — reopen the app and try again.",
  restricted: "This account can't use the faucet.",
  cooldown: "You've already topped up. Come back when the timer's done.",
  daily_cap: "The faucet's dry for today. Back tomorrow.",
};

export async function claimFaucet(): Promise<ClaimResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in to top up.", state: null };
  const admin = createAdminClient();
  if (!chainConfig() || !elysiumGrantsReady() || !(await elysiumCoversUser(admin, user.id).catch(() => false))) {
    return { ok: false, error: "The faucet isn't open for your account yet.", state: null };
  }

  const { data, error } = await admin.rpc("start_faucet_claim", { p_user: user.id });
  const row = (data as { id: string; wallet: string; cents: number }[] | null)?.[0];
  if (error || !row) {
    const reason = Object.keys(REASONS).find((k) => error?.message.includes(k));
    return { ok: false, error: reason ? REASONS[reason] : "Couldn't top up — try again.", state: await faucetState(user.id) };
  }

  const cents = Number(row.cents);
  const result = await sendFaucetClaim(admin, { id: row.id, userId: user.id, wallet: row.wallet, cents });
  const state = await faucetState(user.id);
  if (result === "low_balance") return { ok: false, error: "The faucet's being refilled. Try again in a bit.", state };
  if (result === "failed") return { ok: false, error: "That top-up didn't go through — nothing was sent. Try again.", state };
  // "pending": queued and on its way; the cron finishes it.
  return { ok: true, cents, state };
}
