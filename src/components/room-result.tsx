"use client";

import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/mock-data";
import { explorerTxUrl, txNetwork } from "@/lib/wallet/constants";
import { pct } from "@/lib/fees";
import type { MyEntry } from "@/lib/supabase/entries";
import { ButtonLink } from "./ui/button";
import { SharePositionButton } from "./room/share-position";

// The room's resolution, from the viewer's side. Per the emotion design: a
// win is the one loud moment (green, the payout counting up) but premium,
// never confetti; a loss never makes you feel stupid (the real result and a
// one-tap rematch); a refund is calm and neutral. Every money line links to
// its on-chain receipt — trust you can see.

export function useCountUp(target: number, ms = 900): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    // Reduced motion: land on the final number in one frame, no count.
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
    let frame = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = duration === 0 ? 1 : Math.min(1, (t - start) / duration);
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return value;
}

const SIDE_COLOR = { yes: "var(--yes-ink)", no: "var(--no-ink)" } as const;

function Receipt({ signature, label }: { signature: string | null; label: string }) {
  if (!signature) return null;
  return (
    <a href={explorerTxUrl(signature)} target="_blank" rel="noopener noreferrer" className="hover-link text-caption text-secondary underline underline-offset-2">
      {label.replace("{network}", txNetwork(signature))} ↗
    </a>
  );
}

export function RoomResult({
  outcome,
  settled,
  refunded,
  matchStillLive,
  entry,
  feeBps = 0,
  shareAs,
}: {
  /** Public rooms: a Share link for your position card, as this username. */
  shareAs?: { roomId: string; username: string };
  outcome: "yes" | "no" | "void";
  /** Payouts confirmed (room settled/refunded) vs. still being sent. */
  settled: boolean;
  /** Every stake returned: void match, or nobody backed the winning side. */
  refunded: boolean;
  matchStillLive: boolean;
  entry: MyEntry | null;
  /** The room's total fee on winnings (Rivaly + host), in basis points. */
  feeBps?: number;
}) {
  const won = entry?.isWinner === true;
  const payout = useCountUp(won ? (entry?.payoutCents ?? 0) : 0);

  if (refunded || outcome === "void") {
    return (
      <div className="enter-pop rounded-card bg-surface p-4 edge">
        <p className="text-body font-semibold text-foreground">Refunded</p>
        <p className="mt-1 text-body text-secondary">
          {entry ? `Your ${formatMoney(entry.amountCents)} ${settled ? "is back in your wallet" : "is on its way back"}.` : "Every stake was returned."}
        </p>
        {entry && <Receipt signature={entry.payoutTxSignature} label="Verify the refund on {network}" />}
      </div>
    );
  }

  const winColor = SIDE_COLOR[outcome];
  return (
    <div className="flex flex-col gap-3">
      {matchStillLive && (
        <div className={`enter-row flex items-center gap-2 rounded-control px-4 py-3 text-label font-semibold text-white ${outcome === "yes" ? "bg-yes" : "bg-no"}`}>
          <span aria-hidden>⚡</span> Decided early — {outcome === "yes" ? "YES" : "NO"} wins, paid while the match is still on
        </div>
      )}

      {entry && won ? (
        <div className="enter-pop rounded-card bg-money-tint p-5 outline outline-1 -outline-offset-1 outline-money">
          <p className="text-label font-semibold text-money-ink">You called it</p>
          <p className="mt-1 text-display font-display tabular-nums text-foreground">{formatMoney(payout)}</p>
          <p className="mt-2 text-body text-secondary">
            {settled ? "Paid to your wallet." : "On its way to your wallet…"} You staked {formatMoney(entry.amountCents)} on{" "}
            <span className="font-semibold" style={{ color: SIDE_COLOR[entry.side] }}>
              {entry.side.toUpperCase()}
            </span>
            .{feeBps > 0 && <> After the {pct(feeBps)} fee on winnings.</>}
          </p>
          <div className="mt-2 flex flex-wrap gap-3">
            <Receipt signature={entry.payoutTxSignature} label="Verify payout on {network}" />
            <Receipt signature={entry.stakeTxSignature} label="Your stake" />
            {shareAs && (
              <span className="ml-auto text-label">
                <SharePositionButton roomId={shareAs.roomId} username={shareAs.username} variant="link" />
              </span>
            )}
          </div>
        </div>
      ) : entry ? (
        <div className="enter-pop rounded-card bg-surface p-4 edge">
          <p className="text-body font-semibold text-foreground">
            <span style={{ color: winColor }}>{outcome.toUpperCase()}</span> took this one.
          </p>
          <p className="mt-1 text-body text-secondary">
            You backed {entry.side.toUpperCase()} with {formatMoney(entry.amountCents)}. Next match is yours.
          </p>
          <div className="mt-3 flex items-center gap-3">
            <ButtonLink href="/rooms/create" variant="primary" size="md">
              Rematch →
            </ButtonLink>
            <Receipt signature={entry.stakeTxSignature} label="Your stake" />
            {shareAs && (
              <span className="ml-auto text-label">
                <SharePositionButton roomId={shareAs.roomId} username={shareAs.username} variant="link" />
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="enter-pop rounded-card bg-surface p-4 edge">
          <p className="text-body font-semibold text-foreground">
            <span style={{ color: winColor }}>{outcome.toUpperCase()}</span> wins
          </p>
          <p className="mt-1 text-body text-secondary">{settled ? "Winners have been paid." : "Paying the winners…"}</p>
        </div>
      )}
    </div>
  );
}
