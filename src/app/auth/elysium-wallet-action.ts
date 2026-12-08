"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { chainConfig } from "@/lib/chain/config";
import { elysiumCoversUser } from "@/lib/chain/switch";

/**
 * Should the signed-in user's Elysium wallet be created now? Only when this
 * deployment has Elysium's chain settings and the Elysium switch covers them
 * (admins only while testing, everyone once it's on). Everyone else is left
 * exactly as they are.
 */
export async function elysiumWalletWanted(): Promise<boolean> {
  if (!chainConfig()) return false;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  return elysiumCoversUser(createAdminClient(), user.id).catch(() => false);
}
