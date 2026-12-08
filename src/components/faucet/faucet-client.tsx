"use client";

// The faucet: the referee, one address box, one button. Paste a Rivaly wallet
// address (signed in, yours is already there) and the referee tosses you a
// coin, only once the send has really gone through. Then he naps until the
// cooldown ends. No streaks, no "claim or lose it": this is test money for
// trying Rivaly, not a reason to come back.

import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { notifyWalletTransactionsChanged } from "@/lib/wallet/use-wallet-transactions";
import { useWallet } from "@/lib/wallet/wallet-context";
import { claimFaucet } from "@/app/faucet/actions";
import type { FaucetState } from "@/app/faucet/state";
import { Referee, type RefereeMood } from "./referee";

const GIVE_MS = 1000;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function waitText(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function FaucetClient({ initial, myWallet }: { initial: FaucetState; myWallet: string | null }) {
  const wallet = useWallet();
  const [state, setState] = useState(initial);
  const [address, setAddress] = useState(myWallet ?? "");
  // Whose cooldown `state.nextAt` describes; a different address starts fresh.
  const [stateFor, setStateFor] = useState(myWallet ?? "");
  const [now, setNow] = useState(() => Date.now());
  const [giving, setGiving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const trimmed = address.trim();
  const valid = ADDRESS.test(trimmed);
  const sameWallet = trimmed.toLowerCase() === stateFor.toLowerCase();
  const waitMs = sameWallet && state.nextAt ? new Date(state.nextAt).getTime() - now : 0;
  const cooling = waitMs > 0;
  const closed = !state.open;
  const dry = state.dry && !cooling;
  const mood: RefereeMood = giving ? "giving" : closed || dry ? "empty" : cooling ? "asleep" : "idle";
  const dollars = `$${(state.cents / 100).toFixed(state.cents % 100 ? 2 : 0)}`;

  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) setAddress(text);
    } catch {
      // Clipboard blocked: the box still takes a normal paste.
    }
  }

  function send() {
    setMessage(null);
    const to = trimmed;
    start(async () => {
      const r = await claimFaucet(to);
      if (r.state) {
        setState(r.state);
        setStateFor(to);
      }
      setNow(Date.now());
      if (!r.ok) {
        setMessage({ tone: "error", text: r.error });
        return;
      }
      haptic("success");
      setGiving(true);
      setTimeout(() => setGiving(false), GIVE_MS + 80);
      setMessage({ tone: "ok", text: `${dollars} is on its way to ${short(to)}.` });
      if (myWallet && to.toLowerCase() === myWallet.toLowerCase()) {
        for (const ms of [2000, 6000]) setTimeout(() => wallet.refresh(), ms);
        setTimeout(() => notifyWalletTransactionsChanged(), 4000);
      }
    });
  }

  const status = closed
    ? "The faucet opens when testnet opens for everyone."
    : cooling
      ? `This wallet can top up again in ${waitText(waitMs)}.`
      : dry
        ? "The faucet's dry for today. Back tomorrow."
        : `${dollars} of test USDC, every ${state.cooldownHours} hours.`;

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex justify-center pb-6">
        <Referee look="kit" mood={mood} size={164} />
      </div>

      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-title-1 font-display text-foreground">Test USDC faucet</h1>
        <p className="text-body text-secondary" aria-live="polite">
          {status}
        </p>
      </div>

      <form
        className="mt-8 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !pending && !closed) send();
        }}
      >
        <label className="flex flex-col gap-2">
          <span className="text-label text-secondary">{myWallet && sameWallet ? "Your Rivaly wallet" : "Rivaly wallet address"}</span>
          <span className="flex h-14 items-center gap-2 rounded-control bg-surface pl-4 pr-2 edge focus-within:edge-strong">
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="0x…"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              inputMode="text"
              className="min-w-0 flex-1 bg-transparent font-mono text-body text-foreground outline-none placeholder:text-tertiary"
            />
            {!address && (
              <Button size="sm" variant="secondary" onClick={() => void paste()}>
                Paste
              </Button>
            )}
          </span>
        </label>

        <Button type="submit" variant="primary" size="cta" pending={pending} disabled={!valid || pending || closed || dry || cooling}>
          {pending ? "Sending…" : `Send ${dollars}`}
        </Button>

        {message && (
          <p role={message.tone === "error" ? "alert" : "status"} className={`text-center text-caption ${message.tone === "error" ? "text-no" : "text-money-ink"}`}>
            {message.text}
          </p>
        )}
        {!myWallet && <p className="text-center text-caption text-tertiary">Find your address on your Wallet page in Rivaly.</p>}
      </form>

      <p className="mt-auto pt-10 text-center text-caption text-tertiary">Test USDC on the Elysium testnet. It has no value and can&apos;t be cashed out.</p>
    </div>
  );
}
