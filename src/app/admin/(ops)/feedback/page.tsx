import Link from "next/link";
import { requireAdmin } from "@/lib/admin/guard";
import { displayName, rpc } from "@/lib/admin/data";
import { PageHeader, Section, Empty, when, num } from "@/components/admin/ui";
import { CopyButton } from "@/components/admin/admin-forms";
import { QUESTIONS } from "@/lib/tester-feedback";
import { siteUrl } from "@/lib/site";

// Testers' feedback (founder, 2026-12-13). Every tester gets a private link,
// made here the first time the page opens after they sign up; send each one
// by hand on Telegram. Answers sit next to what the tester actually did on
// Rivaly, from the database: The Mom Test says trust behaviour over opinions.

const CSV = "tester-feedback"; // a file download (admin/export/[name]), not a page

interface Row {
  telegram: string;
  code: string | null;
  joined_at: string;
  answered_at: string | null;
  profile_id: string | null;
  username: string | null;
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
  await rpc<number>("make_tester_invites");
  const rows = await rpc<Row[]>("admin_tester_feedback");
  const answered = rows.filter((r) => r.answered_at);
  const waiting = rows.filter((r) => !r.answered_at);

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Tester feedback"
        subtitle={`${answered.length} of ${rows.length} testers have answered`}
        actions={
          <a href={`/admin/export/${CSV}`} download className="rounded-control px-3 py-1.5 text-label font-semibold text-foreground edge-strong">
            Download CSV
          </a>
        }
      />

      <Section title="Waiting for answers" hint="Send each tester their own link in a Telegram DM. A link works once, for that tester only.">
        {waiting.length === 0 ? (
          <Empty>Everyone has answered.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {waiting.map((r) => {
              const link = r.code ? siteUrl(`/feedback/${r.code}`) : null;
              return (
                <li key={r.telegram} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <a href={`https://t.me/${r.telegram}`} target="_blank" rel="noreferrer" className="text-body font-semibold text-foreground">
                    @{r.telegram}
                  </a>
                  {link && (
                    <span className="flex items-center gap-2">
                      <span className="hidden font-mono text-caption text-secondary sm:inline">{link.replace(/^https:\/\/(www\.)?/, "")}</span>
                      <CopyButton value={link} label="Copy link" />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Answers">
        {answered.length === 0 ? (
          <Empty>No answers yet.</Empty>
        ) : (
          <div className="flex flex-col gap-6">
            {answered.map((r) => (
              <article key={r.telegram} className="rounded-card bg-surface p-4 edge">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-body-lg font-semibold text-foreground">
                    @{r.telegram}
                    {r.profile_id && r.username && (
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
