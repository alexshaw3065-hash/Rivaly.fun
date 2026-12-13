"use client";

import { useState } from "react";
import { Button, Card, Chip, EmptyState } from "@/components/ui";
import { openAuthModal } from "@/lib/auth-modal-store";
import { haptic } from "@/lib/haptics";
import { QUESTIONS, TELEGRAM_USERNAME, TEXT_MAX, telegramHandle, visible, type Answers } from "@/lib/tester-feedback";
import { submitTesterFeedback } from "@/app/feedback/actions";

// The testers' feedback form (page: app/feedback, one link for everyone). Their
// Telegram username first (rewards only go to people in the testers' group),
// then tap questions and optional typed answers. Signed out, it asks them to
// sign in with the account they tested with, which is where a reward goes.
export function TesterFeedback({ done, account }: { done: boolean; account: { username: string; hasWallet: boolean } | null }) {
  const [telegram, setTelegram] = useState("");
  const [answers, setAnswers] = useState<Answers>({});
  const [phase, setPhase] = useState<"form" | "sending" | "sent">(done ? "sent" : "form");
  const [error, setError] = useState<string | null>(null);

  if (phase === "sent") {
    return (
      <EmptyState
        className="py-20"
        title="Thanks, we have your answers"
        body="We read every one. If you’re in our testers’ group, we’ll be in touch on Telegram about rewards."
      />
    );
  }

  const missing = QUESTIONS.filter((q) => q.kind !== "text" && !(Array.isArray(answers[q.id]) ? answers[q.id].length : answers[q.id]));

  const pick = (id: string, option: string, many: boolean) => {
    haptic("tick");
    setError(null);
    setAnswers((a) => {
      if (!many) return { ...a, [id]: option };
      const now = Array.isArray(a[id]) ? (a[id] as string[]) : [];
      return { ...a, [id]: now.includes(option) ? now.filter((o) => o !== option) : [...now, option] };
    });
  };

  const send = async () => {
    if (!TELEGRAM_USERNAME.test(telegramHandle(telegram))) {
      setError(telegram.trim() ? "That doesn’t look like a Telegram username. It’s 5 to 32 letters, numbers or underscores." : "Add your Telegram username first.");
      document.getElementById("q-telegram")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (missing.length) {
      setError("Answer the tap questions first.");
      document.getElementById(`q-${missing[0].id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setPhase("sending");
    const r = await submitTesterFeedback(telegram, answers).catch(() => ({ ok: false as const, error: "Couldn’t save your answers. Try again in a moment." }));
    if (r.ok) {
      haptic("success");
      setPhase("sent");
      window.scrollTo({ top: 0 });
    } else {
      setError(r.error);
      setPhase("form");
    }
  };

  const shown = QUESTIONS.filter((q) => visible(q, answers));

  return (
    <div>
      <h1 className="text-title-1 font-bold text-foreground">Tester feedback</h1>
      <p className="mt-3 text-body-lg text-secondary">
        About five minutes. Tell us what actually happened, including what went wrong. Rewards are for testers in our Telegram group, and they’re the same whatever you say.
      </p>

      {!account ? (
        <Card className="mt-6">
          <p className="text-body font-semibold text-foreground">Sign in with the account you tested with</p>
          <p className="mt-1 text-body text-secondary">That’s the wallet your reward goes to.</p>
          <Button className="mt-4" variant="primary" size="lg" full onClick={() => openAuthModal({ next: "/feedback" })}>
            Sign in
          </Button>
        </Card>
      ) : (
        <>
          <p className="mt-4 text-caption text-tertiary">
            Answering as @{account.username}
            {account.hasWallet ? "" : ". Your wallet is still being set up; that’s fine, it’s saved with your account."}
          </p>

          <div id="q-telegram" className="mt-8 scroll-mt-24">
            <label htmlFor="telegram" className="text-body-lg font-semibold text-foreground">
              Your Telegram username
            </label>
            <p className="mt-1 text-caption text-secondary">The one you use in the testers’ group. We check it before sending rewards.</p>
            <input
              id="telegram"
              value={telegram}
              onChange={(e) => {
                setTelegram(e.target.value);
                setError(null);
              }}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={80}
              placeholder="@username"
              className="mt-3 h-12 w-full rounded-control border border-line-strong bg-background px-3 text-body-lg text-foreground transition-colors duration-150 placeholder:text-tertiary focus:border-yes focus:outline-none"
            />
          </div>

          <ol className="mt-8 flex flex-col gap-8">
            {shown.map((q, i) => (
              <li key={q.id} id={`q-${q.id}`} className="scroll-mt-24">
                <p className="text-body-lg font-semibold text-foreground">
                  <span className="text-tertiary">{i + 1}. </span>
                  {q.label}
                </p>
                {q.kind === "text" ? (
                  <>
                    {q.hint && <p className="mt-1 text-caption text-secondary">{q.hint}</p>}
                    <textarea
                      value={(answers[q.id] as string) ?? ""}
                      onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                      maxLength={TEXT_MAX}
                      rows={4}
                      placeholder="Type as much or as little as you like"
                      className="mt-3 w-full resize-y rounded-control border border-line-strong bg-background px-3 py-2 text-body-lg text-foreground transition-colors duration-150 placeholder:text-tertiary focus:border-yes focus:outline-none"
                    />
                  </>
                ) : (
                  <>
                    {q.kind === "many" && <p className="mt-1 text-caption text-secondary">Tap all that apply.</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {q.options.map((o) => {
                        const v = answers[q.id];
                        const on = Array.isArray(v) ? v.includes(o) : v === o;
                        return (
                          <Chip key={o} selected={on} onClick={() => pick(q.id, o, q.kind === "many")} className="h-10 px-4">
                            {o}
                          </Chip>
                        );
                      })}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ol>

          {error && <p className="mt-8 text-body font-semibold text-no-ink">{error}</p>}
          <Button className="mt-8" variant="primary" size="lg" full pending={phase === "sending"} onClick={() => void send()}>
            Send my answers
          </Button>
        </>
      )}
    </div>
  );
}
