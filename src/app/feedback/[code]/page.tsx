import { notFound } from "next/navigation";
import { pageMeta } from "@/lib/seo";
import { getCurrentProfile } from "@/lib/supabase/current-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { TesterFeedback } from "@/components/tester-feedback";

// A tester's private feedback page (rivaly.fun/feedback/<code>). The code comes
// from the link we send each tester on Telegram (tester_invites); a wrong code
// is a 404. Never indexed.
export const metadata = pageMeta({
  title: "Tester feedback",
  description: "Your answers as a Rivaly tester.",
  path: "/feedback",
  noindex: true,
});
export const dynamic = "force-dynamic";

export default async function FeedbackPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[0-9a-f]{24}$/.test(code)) notFound();

  const admin = createAdminClient();
  const { data: invite } = await admin.from("tester_invites").select("id, telegram").eq("code", code).maybeSingle();
  if (!invite) notFound();

  const [{ count }, profile] = await Promise.all([
    admin.from("tester_answers").select("id", { count: "exact", head: true }).eq("invite_id", invite.id),
    getCurrentProfile(),
  ]);

  return (
    <main className="mx-auto min-w-0 max-w-xl px-4 pb-32 pt-6 md:py-12">
      <TesterFeedback
        code={code}
        telegram={invite.telegram}
        done={(count ?? 0) > 0}
        account={profile ? { username: profile.username, hasWallet: Boolean(profile.evmWalletAddress) } : null}
      />
    </main>
  );
}
