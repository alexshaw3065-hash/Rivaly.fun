"use client";

// When the wallet (Dynamic's embedded Elysium wallet) fails to sign or to be
// created, the real reason only exists in the browser. This keeps it: a short,
// plain description for the screen, a report to /api/wallet/report so it lands
// in the server logs (step, error name/code/message, how long it took — no
// keys, no signatures, no personal data), and a time limit so a wallet that
// never answers can't leave a button spinning forever.

export class WalletTimeoutError extends Error {
  constructor(ms: number) {
    super(`The wallet didn't answer within ${Math.round(ms / 1000)}s`);
    this.name = "WalletTimeoutError";
  }
}

/** Resolves or rejects with `p`, or rejects with WalletTimeoutError after `ms`. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let id: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    id = setTimeout(() => reject(new WalletTimeoutError(ms)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(id));
}

export interface WalletErrorInfo {
  name: string;
  code: string;
  message: string;
}

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export function describeWalletError(e: unknown): WalletErrorInfo {
  const err = (e ?? {}) as { name?: unknown; code?: unknown; message?: unknown; shortMessage?: unknown; cause?: { message?: unknown } };
  const base = clip(err.shortMessage || err.message || (typeof e === "string" ? e : ""), 300);
  const cause = clip(err.cause?.message, 200);
  return {
    name: clip(err.name || "Error", 60),
    code: clip(err.code, 60),
    message: cause && !base.includes(cause) ? `${base} (cause: ${cause})` : base,
  };
}

/** The wallet said no on purpose (the person closed or rejected a prompt). */
export function isUserRejection(info: WalletErrorInfo): boolean {
  return info.name === "UserRejectedRequestError" || info.code === "4001" || /user (rejected|denied|cancel)/i.test(info.message);
}

/**
 * How long each part of a wallet job took, in milliseconds (a stake: prepare,
 * each signature, submit; a page: until the wallet was ready to sign). Lands
 * in the server log next to the failures, so slowness is measured on real
 * people's phones and connections, not guessed. Fire-and-forget.
 */
export function reportWalletTiming(step: "stake-timing" | "wallet-ready" | "sign-in", timings: Record<string, number>, ok = true): void {
  try {
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(timings)) if (Number.isFinite(v)) clean[k] = Math.round(v);
    void fetch("/api/wallet/report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ step, ok, timings: clean, path: location.pathname }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // reporting must never be the thing that breaks
  }
}

/** Fire-and-forget: never throws, never blocks the screen. */
export function reportWalletError(step: string, e: unknown, ms: number): void {
  try {
    const info = describeWalletError(e);
    void fetch("/api/wallet/report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ step, ...info, ms: Math.round(ms), path: location.pathname }),
      keepalive: true,
    }).catch(() => {});
    console.warn(`[wallet] ${step} failed after ${Math.round(ms)}ms:`, info, e);
  } catch {
    // reporting must never be the thing that breaks
  }
}
