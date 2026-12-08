// Server-only. What the faucet page shows: the amount, whether it's open, and
// (for one wallet) when it can top up next.

import { createAdminClient } from "@/lib/supabase/admin";

if (typeof window !== "undefined") throw new Error("app/faucet/state.ts must never be bundled for the browser.");

export interface FaucetState {
  open: boolean;
  cents: number;
  cooldownHours: number;
  /** ISO time this wallet can top up again; null = now (or no wallet given). */
  nextAt: string | null;
  /** Today's total is used up. */
  dry: boolean;
}

export async function faucetState(wallet: string | null): Promise<FaucetState> {
  const admin = createAdminClient();
  const { data: s } = await admin.from("platform_settings").select("faucet_enabled, faucet_cents, faucet_cooldown_hours, faucet_daily_cap_cents").eq("id", true).maybeSingle();
  const cents = Number(s?.faucet_cents ?? 0);
  const cooldownHours = Number(s?.faucet_cooldown_hours ?? 24);
  const since = new Date(Date.now() - cooldownHours * 3_600_000).toISOString();
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);

  const [{ data: last }, { data: today }] = await Promise.all([
    wallet
      ? admin.from("faucet_claims").select("created_at").neq("status", "failed").gt("created_at", since).ilike("wallet", wallet).order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [] }),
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
