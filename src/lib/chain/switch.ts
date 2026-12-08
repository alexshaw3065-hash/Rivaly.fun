// Server-only. Whether the Elysium switch covers a user: on for everyone
// (`elysium_escrow`), or in test mode for admins only (`elysium_escrow_admins`).
// The same rule the stake actions use for new rooms (app/rooms/actions.ts).

import type { createAdminClient } from "@/lib/supabase/admin";

if (typeof window !== "undefined") {
  throw new Error("src/lib/chain/switch.ts must never be bundled for the browser.");
}

type Admin = ReturnType<typeof createAdminClient>;

export async function elysiumCoversUser(admin: Admin, userId: string): Promise<boolean> {
  const { data: flags } = await admin.from("feature_flags").select("key, enabled").in("key", ["elysium_escrow", "elysium_escrow_admins"]);
  const on = (k: string) => ((flags ?? []) as { key: string; enabled: boolean }[]).some((f) => f.key === k && f.enabled);
  if (on("elysium_escrow")) return true;
  if (!on("elysium_escrow_admins")) return false;
  const { data } = await admin.from("admins").select("user_id").eq("user_id", userId).maybeSingle();
  return Boolean(data);
}
