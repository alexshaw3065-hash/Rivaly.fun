"use client";

// The faucet screen: balance on top, the mascot holding a token, one action.
// A top-up plays the hand-over (the token flicked up into the balance, which
// then counts up) only once the send has really gone through. After that the
// mascot sleeps until the cooldown ends. No streaks, no "claim or lose it":
// this is test money for trying Rivaly, not a reason to come back.

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { Amount, Button, SlideToConfirm } from "@/components/ui";
import { useWallet } from "@/lib/wallet/wallet-context";
import { notifyWalletTransactionsChanged } from "@/lib/wallet/use-wallet-transactions";
import { haptic } from "@/lib/haptics";
import { claimFaucet } from "@/app/faucet/actions";
import type { FaucetState } from "@/app/faucet/state";
import { FaucetMascot, type MascotMood } from "./faucet-mascot";

const GIVE_MS = 1000;

function waitText(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function FaucetClient({ state: initial }: { state: FaucetState | null }) {
  const wallet = useWallet();
  const [state, setState] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  const [giving, setGiving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Shown balance while the chain catches up: what it was plus the top-up.
  const [owed, setOwed] = useState<{ base: number; cents: number } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const walletCents = Math.round(wallet.usdcBalance * 100);
  const shownCents = owed && walletCents < owed.base + owed.cents ? owed.base + owed.cents : walletCents;

  const waitMs = state?.nextAt ? new Date(state.nextAt).getTime() - now : 0;
  const cooling = waitMs > 0;
  const closed = !state || !state.open;
  const dry = Boolean(state?.dry) && !cooling;

  const mood: MascotMood = giving ? "giving" : closed || dry ? "empty" : cooling ? "asleep" : "idle";

  function topUp() {
    setError(null);
    start(async () => {
      const base = walletCents;
      const r = await claimFaucet();
      if (r.state) setState(r.state);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      haptic("success");
      setGiving(true);
      // The coin reaches the balance about two-thirds of the way through.
      setTimeout(() => setOwed({ base, cents: r.cents }), GIVE_MS * 0.6);
      setTimeout(() => setGiving(false), GIVE_MS + 80);
      for (const ms of [1500, 4000, 9000]) setTimeout(() => wallet.refresh(), ms);
      setTimeout(() => notifyWalletTransactionsChanged(), 4000);
      setTimeout(() => setOwed(null), 60_000);
      setNow(Date.now());
    });
  }

  const dollars = state ? `$${(state.cents / 100).toFixed(state.cents % 100 ? 2 : 0)}` : "";

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-col items-center gap-1 text-center">
        <p className="text-label text-secondary">Test USDC</p>
        <p className="text-display font-display text-foreground">
          {wallet.hasLoaded ? <Amount cents={shownCents} countUp /> : <span className="text-tertiary">—</span>}
        </p>
      </div>

      <div className="flex flex-1 items-center justify-center py-10 text-foreground">
        <FaucetMascot mood={mood} />
      </div>

      <div className="flex flex-col gap-3">
        <p className="text-center text-body text-secondary" aria-live="polite">
          {closed
            ? "The faucet opens when testnet opens for everyone."
            : giving
              ? `${dollars} on its way to your wallet.`
              : cooling
                ? `Next top-up in ${waitText(waitMs)}.`
                : dry
                  ? "The faucet's dry for today. Back tomorrow."
                  : `${dollars} of test money, every ${state!.cooldownHours} hours.`}
        </p>

        {!closed && !cooling && !dry && !giving ? (
          pending ? (
            <Button variant="primary" size="cta" pending disabled>
              Sending…
            </Button>
          ) : (
            <SlideToConfirm label={`Top up ${dollars}`} onConfirm={topUp} track="var(--yes)" knob="white" ink="white" />
          )
        ) : (
          <Link href="/" className="press flex h-14 items-center justify-center rounded-control bg-surface-elevated text-body-lg font-semibold text-foreground edge">
            Find a room
          </Link>
        )}

        {error && (
          <p role="alert" className="text-center text-caption text-no">
            {error}
          </p>
        )}
        <p className="text-center text-caption text-tertiary">Test USDC on the Elysium testnet. It has no value and can&apos;t be cashed out.</p>
      </div>
    </div>
  );
}
