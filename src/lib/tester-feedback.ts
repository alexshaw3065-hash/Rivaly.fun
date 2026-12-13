// The testers' feedback questions (founder, 2026-12-13). One link for everyone,
// rivaly.fun/feedback: anyone signed in can answer once and gives their Telegram
// username. Only usernames in the testers' Telegram group get a reward, checked
// by hand in Admin → Tester feedback (supabase tester_responses).
//
// Written to The Mom Test: ask what people did, never whether they like it or
// what they would do. No "would you use it?", no "rate us", no question that
// hints at the answer we hope for. Whether they brought anyone in, and what
// they did on Rivaly, comes from the database (Admin → Feedback), not from
// these answers. Their reward doesn't depend on what they say, and the page
// tells them so, so nobody has a reason to be nice to us.

export type Question =
  | { id: string; kind: "many" | "one"; label: string; options: string[]; required: true }
  | { id: string; kind: "text"; label: string; hint?: string; showIf?: { id: string; not?: string; is?: string } };

export const QUESTIONS: Question[] = [
  {
    id: "did",
    kind: "many",
    label: "What did you do on Rivaly?",
    options: ["Made a room", "Joined someone's room", "Picked a side", "Chatted in a room", "Posted in the Arena", "Only looked around"],
    required: true,
  },
  {
    id: "stuck",
    kind: "one",
    label: "Did you get stuck anywhere?",
    options: ["No", "Yes, but I worked it out", "Yes, and I gave up"],
    required: true,
  },
  {
    id: "stuck_where",
    kind: "text",
    label: "Where did you get stuck, and what did you do next?",
    showIf: { id: "stuck", not: "No" },
  },
  {
    id: "last_room",
    kind: "text",
    label: "Tell us about the last room you made or joined. What happened, step by step?",
    hint: "If you didn't make or join one, tell us what stopped you.",
  },
  {
    id: "nearly_left",
    kind: "text",
    label: "Was there a moment you nearly closed the app? What was happening?",
  },
  {
    id: "shown",
    kind: "one",
    label: "Did you show Rivaly to anyone?",
    options: ["Yes", "No"],
    required: true,
  },
  {
    id: "shown_who",
    kind: "text",
    label: "Who did you show it to, and what did they say or do?",
    showIf: { id: "shown", is: "Yes" },
  },
  {
    id: "last_disagreement",
    kind: "one",
    label: "The last time you and a friend disagreed about a match, what did you do?",
    options: ["We argued about it", "We bet something between us", "One of us used a betting app", "Nothing"],
    required: true,
  },
  {
    id: "anything_else",
    kind: "text",
    label: "Anything else you want to tell us about Rivaly?",
  },
];

export const TEXT_MAX = 2000;

/** A Telegram username as typed, a t.me link or with an @, made plain and lower case. */
export function telegramHandle(raw: string): string {
  return raw.trim().replace(/^(https?:\/\/)?(www\.)?(t|telegram)\.me\//i, "").replace(/^@/, "").replace(/\/.*$/, "").toLowerCase();
}
export const TELEGRAM_USERNAME = /^[a-z][a-z0-9_]{4,31}$/;

export type Answers = Record<string, string | string[]>;

export function visible(q: Question, a: Answers): boolean {
  if (q.kind !== "text" || !q.showIf) return true;
  const v = a[q.showIf.id];
  if (typeof v !== "string" || !v) return false;
  if (q.showIf.is !== undefined) return v === q.showIf.is;
  if (q.showIf.not !== undefined) return v !== q.showIf.not;
  return true;
}

/** Keeps only known questions and allowed answers; null if a required one is missing. */
export function cleanAnswers(input: unknown): Answers | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const out: Answers = {};
  for (const q of QUESTIONS) {
    const v = raw[q.id];
    if (q.kind === "many") {
      const picked = Array.isArray(v) ? q.options.filter((o) => v.includes(o)) : [];
      if (!picked.length) return null;
      out[q.id] = picked;
    } else if (q.kind === "one") {
      if (typeof v !== "string" || !q.options.includes(v)) return null;
      out[q.id] = v;
    }
  }
  for (const q of QUESTIONS) {
    if (q.kind !== "text" || !visible(q, out)) continue;
    const v = raw[q.id];
    const t = typeof v === "string" ? v.trim().slice(0, TEXT_MAX) : "";
    if (t) out[q.id] = t;
  }
  return out;
}
