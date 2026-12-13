"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanAnswers } from "@/lib/tester-feedback";

// Saves a tester's answers. The private link's code says which tester this is;
// signing in says which Rivaly account and wallet the reward goes to. Each link
// answers once, and each account answers for one tester only (both enforced by
// unique keys on tester_answers).

export type SubmitResult = { ok: true } | { ok: false; error: string };

export async function submitTesterFeedback(code: string, input: unknown): Promise<SubmitResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in first, then send your answers." };

  const answers = cleanAnswers(input);
  if (!answers) return { ok: false, error: "Answer the tap questions first." };

  const admin = createAdminClient();
  const { data: invite } = await admin.from("tester_invites").select("id").eq("code", String(code).slice(0, 64)).maybeSingle();
  if (!invite) return { ok: false, error: "This link doesn't work. Ask us on Telegram for yours." };

  const { data: profile } = await admin.from("profiles").select("evm_wallet_address").eq("id", user.id).maybeSingle();
  const { error } = await admin
    .from("tester_answers")
    .insert({ invite_id: invite.id, profile_id: user.id, wallet: profile?.evm_wallet_address ?? null, answers });
  if (error) {
    if (error.code === "23505") {
      return error.message.includes("profile_id")
        ? { ok: false, error: "This Rivaly account has already sent answers for another tester." }
        : { ok: false, error: "We already have answers from this link. Thank you!" };
    }
    return { ok: false, error: "Couldn't save your answers. Try again in a moment." };
  }
  return { ok: true };
}
