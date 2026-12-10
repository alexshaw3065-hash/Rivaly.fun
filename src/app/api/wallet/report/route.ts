// Wallet failures reported by the browser (see src/lib/wallet/wallet-error.ts):
// which step failed (signing a stake, creating the Elysium wallet), the
// wallet's own error name, code and message, and how long it took. Written to
// the server log only, as one line, so a stuck wallet can be diagnosed without
// the person opening developer tools. No keys, signatures, addresses or
// personal data are accepted. Rate-limited per visitor.

const PER_MINUTE = 20;
const hits = new Map<string, { count: number; resetAt: number }>();

function limited(ip: string): boolean {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now > h.resetAt) {
    hits.set(ip, { count: 1, resetAt: now + 60_000 });
    if (hits.size > 5000) for (const [k, v] of hits) if (now > v.resetAt) hits.delete(k);
    return false;
  }
  h.count++;
  return h.count > PER_MINUTE;
}

const STEPS = new Set(["stake-sign", "wallet-create"]);
// How long a stake's parts took, how long a page waited for the wallet, and signing in.
const TIMING_STEPS = new Set(["stake-timing", "wallet-ready", "sign-in"]);
// Anything that looks like a key, signature or address is cut out before logging.
const scrub = (s: unknown, n: number) =>
  String(s ?? "")
    .replace(/0x[0-9a-fA-F]{40,}/g, "0x…")
    .replace(/[1-9A-HJ-NP-Za-km-z]{32,}/g, "…")
    .replace(/\s+/g, " ")
    .slice(0, n);

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (limited(ip)) return new Response(null, { status: 429 });
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  const step = String(body.step ?? "");
  const ua = scrub(request.headers.get("user-agent"), 120);
  if (TIMING_STEPS.has(step)) {
    // Durations only: short known-looking keys, whole milliseconds.
    const raw = body.timings && typeof body.timings === "object" ? (body.timings as Record<string, unknown>) : {};
    const parts = Object.entries(raw)
      .filter(([k, v]) => /^[a-zA-Z0-9]{1,24}$/.test(k) && typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 3_600_000)
      .slice(0, 12)
      .map(([k, v]) => `${k}=${Math.round(v as number)}`);
    console.log(`[wallet-timing] step=${step} ok=${body.ok === false ? "no" : "yes"} ${parts.join(" ")} path=${scrub(body.path, 80)} ua=${ua}`);
    return new Response(null, { status: 204 });
  }
  if (!STEPS.has(step)) return new Response(null, { status: 400 });
  console.warn(
    `[wallet-report] step=${step} name=${scrub(body.name, 60)} code=${scrub(body.code, 60)} ms=${Number(body.ms) || 0} path=${scrub(body.path, 80)} ua=${ua} message=${scrub(body.message, 500)}`,
  );
  return new Response(null, { status: 204 });
}
