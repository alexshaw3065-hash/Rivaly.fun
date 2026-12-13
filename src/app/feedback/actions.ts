"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { TELEGRAM_USERNAME, cleanAnswers, telegramHandle } from "@/lib/tester-feedback";

// Saves someone's feedback answers. Signing in says which Rivaly account and
// wallet a reward would go to; the Telegram username they give is checked
// against the testers' group by hand before anyone is rewarded. One answer per
// account (a unique key on tester_responses).

export type SubmitResult = { ok: true } | { ok: false; error: string };

export async function submitTesterFeedback(telegramRaw: string, input: unknown): Promise<SubmitResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in first, then send your answers." };

  const telegram = telegramHandle(String(telegramRaw ?? "").slice(0, 80));
  if (!TELEGRAM_USERNAME.test(telegram)) return { ok: false, error: "Add your Telegram username. It’s 5 to 32 letters, numbers or underscores." };

  const answers = cleanAnswers(input);
  if (!answers) return { ok: false, error: "Answer the tap questions first." };

  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("evm_wallet_address").eq("id", user.id).maybeSingle();
  const { error } = await admin
    .from("tester_responses")
    .insert({ profile_id: user.id, telegram, wallet: profile?.evm_wallet_address ?? null, answers });
  if (error) {
    return error.code === "23505"
      ? { ok: false, error: "We already have answers from this account. Thank you!" }
      : { ok: false, error: "Couldn’t save your answers. Try again in a moment." };
  }
  return { ok: true };
}
