// What the withdrawal PIN's server half (gate.ts) tells the withdraw sheet.
// Safe in the browser: no secrets, no PIN, no hash.

export const PIN_LENGTH = 4;

/**
 * The permission Dynamic puts in the short-lived pass it issues after a fresh
 * email code, wallet signature or Google check. An ordinary sign-in token
 * never carries it, which is how the server tells the two apart (proof.ts).
 */
export const IDENTITY_SCOPE = "credential:link";

/** What has to happen before this withdrawal can go. `until` is an ISO time. */
export type PinStep =
  | { step: "create" }
  | { step: "enter"; left?: number }
  | { step: "locked"; until: string }
  | { step: "waiting"; until: string };

export type SavePinResult =
  /** waitUntil: set when an existing PIN was changed, so withdrawals wait. */
  | { ok: true; waitUntil: string | null }
  /** checkAgain: the identity check ran out or was already used; do a new one. */
  /** hasPin: this account already has a PIN (asked for a first one twice); enter that one. */
  | { ok: false; error: string; checkAgain?: boolean; hasPin?: boolean };

export function isPin(v: unknown): v is string {
  return typeof v === "string" && /^[0-9]{4}$/.test(v);
}

export function pinStepMessage(s: PinStep): string {
  if (s.step === "create") return "Create a withdrawal PIN first.";
  if (s.step === "locked") return "Too many wrong PINs. Withdrawals are locked for now.";
  if (s.step === "waiting") return "You changed your PIN, so withdrawals are paused for now.";
  if (s.left === undefined) return "Enter your withdrawal PIN.";
  return s.left === 1 ? "Wrong PIN. One more wrong try locks withdrawals for an hour." : `Wrong PIN. ${s.left} tries left.`;
}
