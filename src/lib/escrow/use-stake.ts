"use client";

import { useCallback, useRef, useState } from "react";
import { prepareStake, submitElysiumStake, type PrepareResult, type StakeRequest, type SubmitResult } from "@/app/rooms/actions";
import { useWallet } from "@/lib/wallet/wallet-context";
import { signStakeDraft } from "@/lib/chain/sign-stake";
import { isSigningPageFailure, signWithRetry } from "./sign-retry";
import { WalletTimeoutError, describeWalletError, isUserRejection, reportWalletError, reportWalletTiming, withTimeout } from "@/lib/wallet/wallet-error";

// The browser half of a gasless stake. The server builds the stake's terms;
// the user's embedded Elysium wallet signs them (no gas); the server checks
// the signatures and places the stake through the relayer. `phase` is real
// progress, not a timer, so the button can say exactly what's happening.

export type StakePhase = "idle" | "preparing" | "confirm" | "locking" | "done";

// Still signing after this: say so on screen. A healthy wallet is done by
// then; a busy computer may still be opening its signing page (sign-retry.ts).
const SLOW_SIGN_MS = 8_000;

function signFailure(e: unknown): string {
  if (e instanceof WalletTimeoutError) return "Your wallet took too long to answer. Nothing was sent. Reload the page and try again.";
  const info = describeWalletError(e);
  if (isSigningPageFailure(info.message)) {
    return "Your browser is taking too long to open the secure signing page. Nothing was sent. Close some tabs and try again, or use your phone.";
  }
  if (isUserRejection(info)) return "Stake cancelled — nothing was sent.";
  if (/doesn't match what was picked/.test(info.message)) return "The stake changed while it was being prepared — nothing was sent. Try again.";
  return `Your wallet couldn't sign this stake${info.message ? ` (${info.message.slice(0, 120)})` : ""} — nothing was sent.`;
}

// A prepare started when the slide began is used only for the exact same
// stake and only while it's young (the server's intent lives 2 minutes, and
// signing may take up to a minute after this).
const WARM_MAX_AGE_MS = 30_000;

const short = (addr: string | null) => (addr ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : "another wallet");

/**
 * What the stake button shows while the wallet can't sign yet. Signed in to
 * Rivaly always means signed in to the wallet, so this is only ever a brief
 * "getting ready" beat, or one of two rare cases worth a clear sentence.
 */
export function walletBlocker(
  status: string,
  address: string | null,
  connectedAddress: string | null,
): { label?: string; hint: string; busy?: boolean } | null {
  switch (status) {
    case "loading":
      return { label: "Getting your wallet ready…", hint: "", busy: true };
    case "unavailable":
      return { label: "Wallet didn't load — retry", hint: "Check your connection. Your pick is kept." };
    case "expired":
      // Keep the normal "Throw down…" label — the tap is just a quick
      // sign-in that returns to this exact stake.
      return { hint: "Your login timed out — tap to sign back in. Your pick is kept." };
    case "no_wallet":
      return { label: "Sign in again to finish your wallet", hint: "Your wallet didn't finish setting up. One sign-in completes it — your pick stays put." };
    case "mismatch":
      return {
        label: "Sign in with this wallet",
        hint: `Your wallet app is on ${short(connectedAddress)}, but this account uses ${short(address)}. Switch accounts in the wallet app, or sign in with the one that's open.`,
      };
    default:
      return null;
  }
}

export function useStake() {
  const { status, address, connectedAddress, reconnect, signingWallet } = useWallet();
  // This account's Elysium wallet signs every stake ("ready" means it's here).
  const evmWallet = signingWallet;
  const [phase, setPhase] = useState<StakePhase>("idle");
  // Signing is taking longer than it should (the button explains the wait).
  const [slow, setSlow] = useState(false);
  const busy = useRef(false);
  // A prepare already on its way for a stake the user has started sliding.
  const warmRef = useRef<{ key: string; at: number; result: Promise<PrepareResult | null> } | null>(null);

  /**
   * Starts preparing `req` before it's confirmed (the finger is on the slide),
   * so the confirm doesn't wait for it. Preparing only reserves the terms on
   * the server for 2 minutes; nothing is signed or sent until the slide ends,
   * and an unused one simply expires.
   */
  const warm = useCallback(
    (req: StakeRequest) => {
      if (busy.current || status !== "ready") return;
      const key = JSON.stringify(req);
      const w = warmRef.current;
      if (w && w.key === key && performance.now() - w.at < WARM_MAX_AGE_MS) return;
      warmRef.current = { key, at: performance.now(), result: prepareStake(req).catch(() => null) };
    },
    [status],
  );

  const stake = useCallback(
    async (req: StakeRequest): Promise<SubmitResult> => {
      if (busy.current) return { ok: false, error: "A stake is already on its way." };
      if (status !== "ready") {
        return { ok: false, error: walletBlocker(status, address, connectedAddress)?.hint || "Reconnect your wallet to stake." };
      }
      busy.current = true;
      // How long each part took (ms), reported once the stake ends either way.
      const t: Record<string, number> = {};
      const started = performance.now();
      let reported = false;
      const report = (ok: boolean) => {
        if (reported) return;
        reported = true;
        t.total = performance.now() - started;
        reportWalletTiming("stake-timing", t, ok);
      };
      try {
        setPhase("preparing");
        // Use the prepare from the slide's start if it's for this exact stake;
        // if it failed for any reason, prepare again exactly as before.
        const w = warmRef.current;
        warmRef.current = null;
        let prep: PrepareResult | null = null;
        if (w && w.key === JSON.stringify(req) && performance.now() - w.at < WARM_MAX_AGE_MS) {
          prep = await w.result;
          if (prep?.ok) t.warm = 1;
          else prep = null;
        }
        if (!prep) prep = await prepareStake(req);
        t.prepare = performance.now() - started;
        if (!prep.ok) {
          setPhase("idle");
          return prep;
        }
        // The wallet signs the prepared stake (no gas), the
        // server checks it and places it through the relayer.
        if (!evmWallet?.signTypedData) {
          setPhase("idle");
          return { ok: false, error: "Your wallet is still being set up — try again in a moment." };
        }
        const expected =
          req.kind === "create"
            ? { side: req.room.side, amountCents: req.room.stakeCents, signer: evmWallet.address }
            : { side: req.side, amountCents: req.amountCents, signer: evmWallet.address };
        setPhase("confirm");
        let signed;
        const signStarted = Date.now();
        const slowTimer = setTimeout(() => setSlow(true), SLOW_SIGN_MS);
        // Each signature timed on its own (sign1 = the stake, sign2 = the
        // one-time spending approval on a wallet's first stake).
        const signTypedData = evmWallet.signTypedData;
        let n = 0;
        const timedSign: typeof signTypedData = async (data) => {
          const key = `sign${++n}`;
          const s = performance.now();
          try {
            return await signTypedData(data);
          } finally {
            t[key] = performance.now() - s;
          }
        };
        try {
          signed = await signWithRetry<PrepareResult, Awaited<ReturnType<typeof signStakeDraft>>>({
            prep,
            wallet: timedSign,
            sign: (p, wallet, limitMs) =>
              withTimeout(signStakeDraft(p.draft, expected as Parameters<typeof signStakeDraft>[1], wallet), limitMs),
            prepareAgain: () => prepareStake(req),
            isPageFailure: (e) => isSigningPageFailure(describeWalletError(e).message),
            onRetry: (e) => {
              reportWalletError("stake-sign", e, Date.now() - signStarted);
              t.retry = 1;
              n = 0;
              setSlow(true);
            },
          });
        } catch (e) {
          // Keep the wallet's real reason (server log + console) and say it plainly.
          reportWalletError("stake-sign", e, Date.now() - signStarted);
          setPhase("idle");
          report(false);
          return { ok: false, error: signFailure(e) };
        } finally {
          clearTimeout(slowTimer);
          setSlow(false);
        }
        if (!signed.ok) {
          setPhase("idle");
          report(false);
          return signed;
        }
        setPhase("locking");
        const submitStarted = performance.now();
        const res = await submitElysiumStake(signed.prep.intentId, signed.sigs);
        t.submit = performance.now() - submitStarted;
        setPhase(res.ok ? "done" : "idle");
        report(res.ok);
        return res;
      } catch {
        report(false);
        setPhase("idle");
        return { ok: false, error: "Couldn't reach Rivaly — check your connection and try again." };
      } finally {
        busy.current = false;
      }
    },
    [evmWallet, status, address, connectedAddress],
  );

  const walletReady = status === "ready";
  const blocker = status === "signed_out" ? null : walletBlocker(status, address, connectedAddress);
  return { stake, warm, phase, slow, walletReady, blocker, reconnect };
}
