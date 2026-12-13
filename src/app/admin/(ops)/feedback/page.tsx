import Link from "next/link";
import { requireAdmin } from "@/lib/admin/guard";
import { db, displayName, rpc } from "@/lib/admin/data";
import { PageHeader, Section, Empty, when, num } from "@/components/admin/ui";
import { CopyButton } from "@/components/admin/admin-forms";
import { QUESTIONS } from "@/lib/tester-feedback";
import { siteUrl } from "@/lib/site";

// Testers' feedback (founder, 2026-12-13): one link for everyone,
// rivaly.fun/feedback. Anyone signed in can answer once and gives a Telegram
// username; reward only usernames in the testers' group. Each answer says
// whether its username is on the testers list and whether another account
// gave the same one. Answers sit next to what the person actually did on
// Rivaly, from the database: The Mom Test says trust behaviour over opinions.

const CSV = "tester-feedback"; // a file download (admin/export/[name]), not a page

interface Row {
  telegram: string;
  on_list: boolean;
  same_name: number;
  answered_at: string;
  profile_id: string;
  username: string;
  display_name: string | null;
  wallet: string | null;
  answers: Record<string, string | string[]> | null;
  rooms_made: number | null;
  rooms_joined: number | null;
  sides_picked: number | null;
  referred_signups: number | null;
  last_seen: string | null;
}

export default async function FeedbackPage() {
  await requireAdmin();
  const [answered, testers] = await Promise.all([
    rpc<Row[]>("admin_tester_responses"),
    db().from("testers").select("telegram").order("created_at").then((r) => ((r.data ?? []) as { telegram: string }[]).map((t) => t.telegram)),
  ]);
  const heard = new Set(answered.map((r) => r.telegram));
  const waiting = testers.filter((t) => !heard.has(t));
  const link = siteUrl("/feedback");

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Tester feedback"
        subtitle={`${answered.length} answer${answered.length === 1 ? "" : "s"} · ${testers.length - waiting.length} of ${testers.length} testers`}
        actions={
          <span className="flex items-center gap-2">
            <CopyButton value={link} label="Copy form link" />
            <a href={`/admin/export/${CSV}`} download className="rounded-control px-3 py-1.5 text-label font-semibold text-foreground edge-strong">
              Download CSV
            </a>
          </span>
        }
      />

      <Section title="Testers yet to answer" hint={`The form: ${link.replace(/^https:\/\/(www\.)?/, "")}`}>
        {waiting.length === 0 ? (
          <Empty>Every tester has answered.</Empty>
        ) : (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-body">
            {waiting.map((t) => (
              <a key={t} href={`https://t.me/${t}`} target="_blank" rel="noreferrer" className="text-foreground">
                @{t}
              </a>
            ))}
          </p>
        )}
      </Section>

      <Section title="Answers">
        {answered.length === 0 ? (
          <Empty>No answers yet.</Empty>
        ) : (
          <div className="flex flex-col gap-6">
            {answered.map((r) => (
              <article key={r.profile_id} className="rounded-card bg-surface p-4 edge">
                <p className={`mb-2 text-caption font-semibold ${r.on_list && r.same_name === 1 ? "text-yes-ink" : "text-no-ink"}`}>
                  {r.on_list ? "On the testers list" : "Not on the testers list, so no reward"}
                  {r.same_name > 1 ? ` · ${r.same_name} accounts gave this username, check which is really them` : ""}
                </p>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-body-lg font-semibold text-foreground">
                    @{r.telegram}
                    {r.username && (
                      <>
                        {" · "}
                        <Link href={`/admin/users/${r.profile_id}`} className="text-secondary underline">
                          {displayName({ username: r.username, display_name: r.display_name ?? "" })} on Rivaly
                        </Link>
                      </>
                    )}
                  </p>
                  <p className="text-caption text-secondary">Answered {when(r.answered_at)}</p>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-caption text-secondary">
                  <span>Wallet</span>
                  {r.wallet ? (
                    <>
                      <span className="break-all font-mono text-foreground">{r.wallet}</span>
                      <CopyButton value={r.wallet} />
                    </>
                  ) : (
                    <span className="text-no-ink">not set up yet</span>
                  )}
                </div>

                <p className="mt-3 text-caption text-secondary">
                  What they actually did: {num(r.rooms_made)} rooms made · {num(r.rooms_joined)} rooms joined · {num(r.sides_picked)} sides picked ·{" "}
                  {num(r.referred_signups)} people signed up through their links · last seen {r.last_seen ? when(r.last_seen) : "never"}
                </p>

                <dl className="mt-4 flex flex-col gap-3">
                  {QUESTIONS.map((q) => {
                    const a = r.answers?.[q.id];
                    if (!a || (Array.isArray(a) && !a.length)) return null;
                    return (
                      <div key={q.id}>
                        <dt className="text-caption text-secondary">{q.label}</dt>
                        <dd className="mt-0.5 whitespace-pre-wrap text-body text-foreground">{Array.isArray(a) ? a.join(", ") : a}</dd>
                      </div>
                    );
                  })}
                </dl>
              </article>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
