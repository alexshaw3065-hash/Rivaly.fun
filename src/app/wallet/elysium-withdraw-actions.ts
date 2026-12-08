"use server";

// Gasless Elysium withdrawals (Phase 5, step 5f): who's asking and which
// wallet is theirs; the rest is lib/chain/send-flow.ts.
//
// Any account with an Elysium wallet can withdraw from it, even if the Elysium
// switch is later turned off for them: it's their money.

import type { Address } from "viem";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { elysiumReady, evmAddress } from "@/lib/chain/stake-flow";
import { prepareSend, SEND_UNAVAILABLE, submitSend, type PrepareSendResult, type SendResult } from "@/lib/chain/send-flow";
import type { SendSignatures } from "@/lib/chain/sends";

async function ownWallet(): Promise<{ userId: string; wallet: Address } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to withdraw." };
  const { data: profile } = await createAdminClient().from("profiles").select("evm_wallet_address").eq("id", user.id).maybeSingle();
  const wallet = evmAddress(profile?.evm_wallet_address);
  if (!wallet) return { error: "Your wallet isn't ready yet — reopen the app and try again." };
  return { userId: user.id, wallet };
}

export async function prepareElysiumWithdraw(to: string, amountCents: number): Promise<PrepareSendResult> {
  if (!elysiumReady()) return { ok: false, error: SEND_UNAVAILABLE };
  const me = await ownWallet();
  if ("error" in me) return { ok: false, error: me.error };
  return prepareSend(me.wallet, String(to), Number(amountCents));
}

export async function submitElysiumWithdraw(draftJson: unknown, sigs: SendSignatures): Promise<SendResult> {
  if (!elysiumReady()) return { ok: false, error: SEND_UNAVAILABLE };
  const me = await ownWallet();
  if ("error" in me) return { ok: false, error: me.error };
  return submitSend(createAdminClient(), me.userId, me.wallet, draftJson, sigs);
}
