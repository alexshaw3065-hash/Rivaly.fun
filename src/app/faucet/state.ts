// Server-only. What the faucet page shows for one account: the amount, whether it's open,
// and when this account (or its wallet) can top up next.

import { createAdminClient } from "@/lib/supabase/admin";

if (typeof window !== "undefined") throw new Error("app/faucet/state.ts must never be bundled for the browser.");

export interface FaucetState {
  open: boolean;
  cents: number;
  cooldownHours: number;
  /** ISO time this account can claim again; null = now. */
  nextAt: string | null;
  /** Today's total is used up. */
  dry: boolean;
}

export async function faucetState(userId: string): Promise<FaucetState> {
  const admin = createAdminClient();
  const [{ data: s }, { data: p }] = await Promise.all([
    admin.from("platform_settings").select("faucet_enabled, faucet_cents, faucet_cooldown_hours, faucet_daily_cap_cents").eq("id", true).maybeSingle(),
    admin.from("profiles").select("evm_wallet_address").eq("id", userId).maybeSingle(),
  ]);
  const cents = Number(s?.faucet_cents ?? 0);
  const cooldownHours = Number(s?.faucet_cooldown_hours ?? 24);
  const since = new Date(Date.now() - cooldownHours * 3_600_000).toISOString();
  const wallet = (p?.evm_wallet_address as string | null) ?? null;

  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const owner = wallet ? `user_id.eq.${userId},wallet.ilike.${wallet}` : `user_id.eq.${userId}`;
  const [{ data: last }, { data: today }] = await Promise.all([
    admin.from("faucet_claims").select("created_at").neq("status", "failed").gt("created_at", since).or(owner).order("created_at", { ascending: false }).limit(1),
    admin.from("faucet_claims").select("cents").neq("status", "failed").gte("created_at", midnight.toISOString()),
  ]);
  const lastAt = (last as { created_at: string }[] | null)?.[0]?.created_at;
  const used = ((today ?? []) as { cents: number }[]).reduce((n, r) => n + Number(r.cents), 0);
  return {
    open: Boolean(s?.faucet_enabled) && cents > 0,
    cents,
    cooldownHours,
    nextAt: lastAt ? new Date(new Date(lastAt).getTime() + cooldownHours * 3_600_000).toISOString() : null,
    dry: used + cents > Number(s?.faucet_daily_cap_cents ?? 0),
  };
}
