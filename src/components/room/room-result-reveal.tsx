"use client";

import { withRef } from "@/lib/referral";
import { useEffect, useState, useSyncExternalStore } from "react";
import { formatMoney } from "@/lib/mock-data";
import { explorerTxUrl, txNetwork } from "@/lib/wallet/constants";
import type { MyEntry } from "@/lib/supabase/entries";
import { useCountUp } from "@/components/room-result";
import { pct } from "@/lib/fees";
import { siteUrl } from "@/lib/site";
import { haptic } from "@/lib/haptics";
import { Button, ButtonLink } from "@/components/ui/button";
import { SharePositionSheet } from "./share-position";

// The first time you open a room after it's decided, the result comes to
// you instead of waiting below the stadium: what you won, the close call
// you lost, your refund — or, if you sat it out, what the winners made.
// Once per room per device; the inline RoomResult card stays on the page.
//
// Engagement mechanisms (rivaly-engagement-psychology): #3 rare moments —
// a win is the loudest beat in the product, so it gets the one reveal;
// #6 loss aversion framed kindly — a loss shows the real result and a
// rematch, never a taunt; #9 FOMO — the "you missed this" line is a real
// number from this room's pool, never an invented one.

const SIDE_COLOR = { yes: "var(--yes-ink)", no: "var(--no-ink)" } as const;
const EVENT = "rivaly-result-seen";
const key = (roomId: string) => `rivaly-result-seen:${roomId}`;

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

function useSeen(roomId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key(roomId)) === "1";
      } catch {
        return true; // no storage: never nag on every visit
      }
    },
    () => true,
  );
}

function markSeen(roomId: string) {
  try {
    localStorage.setItem(key(roomId), "1");
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

export function RoomResultReveal({
  roomId,
  outcome,
  settled,
  refunded,
  entry,
  claim,
  score,
  yesCents,
  noCents,
  recent,
  sharePath,
  shareAs,
  feeBps = 0,
}: {
  roomId: string;
  outcome: "yes" | "no" | "void";
  settled: boolean;
  refunded: boolean;
  entry: MyEntry | null;
  claim: string;
  /** "Full time · Arsenal 2–1 Spurs", or null before any score. */
  score: string | null;
  yesCents: number;
  noCents: number;
  /** Decided in the last week — old rooms don't pop "you missed this". */
  recent: boolean;
  sharePath: string;
  /** Public rooms: "Share the win" sends your position card, as this username. */
  shareAs?: string;
  /** The room's total fee on winnings (Rivaly + host), in basis points. */
  feeBps?: number;
}) {
  const seen = useSeen(roomId);
  const won = entry?.isWinner === true;
  const winningCents = outcome === "yes" ? yesCents : outcome === "no" ? noCents : 0;
  const pool = yesCents + noCents;
  // A spectator only gets a reveal when there's a real story to tell: a
  // decided room, both sides backed, and it happened recently.
  const missed = !entry && !refunded && outcome !== "void" && winningCents > 0 && winningCents < pool && recent;
  const show = !seen && (entry !== null || missed);

  // The reveal's one physical beat: a satisfying pulse for a win, a gentle one for a loss.
  useEffect(() => {
    if (!show || !entry || refunded || outcome === "void") return;
    haptic(won ? "success" : "soft");
  }, [show, entry, refunded, outcome, won]);

  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && markSeen(roomId);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [show, roomId]);

  if (!show) return null;
  const close = () => markSeen(roomId);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center md:items-center" role="dialog" aria-modal="true" aria-label="Room result">
      <div className="sheet-overlay absolute inset-0 bg-scrim" onClick={close} aria-hidden />
      <div className="sheet-panel relative w-full max-w-md rounded-t-sheet bg-surface p-6 pb-[max(env(safe-area-inset-bottom),32px)] shadow-sheet md:rounded-sheet md:pb-6">
        <p className="text-label text-secondary">{claim}</p>
        {score && <p className="mt-1 text-caption tabular-nums text-secondary">{score}</p>}

        {refunded || outcome === "void" ? (
          <Refund
            entry={entry}
            settled={settled}
            why={yesCents === 0 || noCents === 0 ? "unopposed" : outcome !== "void" ? "unbacked" : "undecided"}
            onClose={close}
          />
        ) : entry && won ? (
          <Win entry={entry} settled={settled} sharePath={sharePath} feeBps={feeBps} onClose={close} card={shareAs ? { roomId, username: shareAs } : undefined} />
        ) : entry ? (
          <Loss entry={entry} outcome={outcome} onClose={close} />
        ) : (
          <Missed outcome={outcome} pool={pool} winningCents={winningCents} onClose={close} />
        )}
      </div>
    </div>
  );
}

function Win({ entry, settled, sharePath, feeBps, onClose, card }: { entry: MyEntry; settled: boolean; sharePath: string; feeBps: number; onClose: () => void; card?: { roomId: string; username: string } }) {
  const payout = useCountUp(entry.payoutCents ?? 0, 1100);
  const profit = (entry.payoutCents ?? 0) - entry.amountCents;
  const [copied, setCopied] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);

  async function share() {
    if (card) return setCardOpen(true);
    const url = withRef(siteUrl(sharePath));
    try {
      if (navigator.share) await navigator.share({ title: "Called it on Rivaly", url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch {}
  }

  return (
    <>
      <p className="mt-5 text-label font-semibold text-money-ink">You called it</p>
      <p className="mt-1 font-display text-6xl font-extrabold tabular-nums tracking-tight text-foreground">{formatMoney(payout)}</p>
      <p className="mt-2 text-body text-secondary">
        <span className="font-semibold tabular-nums text-money-ink">+{formatMoney(profit)}</span> on your {formatMoney(entry.amountCents)}{" "}
        <span className="font-semibold" style={{ color: SIDE_COLOR[entry.side] }}>
          {entry.side.toUpperCase()}
        </span>
        . {settled ? "It's in your wallet." : "On its way to your wallet."}
        {feeBps > 0 && <> After the {pct(feeBps)} fee on winnings.</>}
      </p>
      {entry.payoutTxSignature && (
        <a href={explorerTxUrl(entry.payoutTxSignature)} target="_blank" rel="noopener noreferrer" className="hover-link mt-1 inline-block text-caption text-secondary underline underline-offset-2">
          Verify the payout on {txNetwork(entry.payoutTxSignature)} ↗
        </a>
      )}
      <div className="mt-6 flex gap-2">
        <Button variant="money" size="lg" className="flex-1" onClick={share}>
          {copied ? "Link copied" : "Share the win"}
        </Button>
        <Button variant="secondary" size="lg" onClick={onClose}>
          Done
        </Button>
      </div>
      {card && <SharePositionSheet open={cardOpen} onOpenChange={setCardOpen} roomId={card.roomId} username={card.username} />}
    </>
  );
}

function Loss({ entry, outcome, onClose }: { entry: MyEntry; outcome: "yes" | "no"; onClose: () => void }) {
  return (
    <>
      <p className="mt-5 text-title-1 font-display text-foreground">
        <span style={{ color: SIDE_COLOR[outcome] }}>{outcome.toUpperCase()}</span> took this one.
      </p>
      <p className="mt-2 text-body text-secondary">
        You backed {entry.side.toUpperCase()} with {formatMoney(entry.amountCents)}. Next match is yours.
      </p>
      <div className="mt-6 flex gap-2">
        <ButtonLink href="/rooms/create" onClick={onClose} variant="primary" size="lg" className="flex-1">
          Rematch
        </ButtonLink>
        <Button variant="secondary" size="lg" onClick={onClose}>
          Close
        </Button>
      </div>
    </>
  );
}

const REFUND_WHY = {
  unopposed: "Nobody took the other side, so every stake went back.",
  unbacked: "Nobody backed the winning side, so every stake went back.",
  undecided: "This room couldn’t be decided, so nobody won or lost.",
} as const;

function Refund({ entry, settled, why, onClose }: { entry: MyEntry | null; settled: boolean; why: keyof typeof REFUND_WHY; onClose: () => void }) {
  return (
    <>
      <p className="mt-5 text-title-1 font-display text-foreground">Refunded</p>
      <p className="mt-2 text-body text-secondary">
        {entry ? `Your ${formatMoney(entry.amountCents)} ${settled ? "is back in your wallet" : "is on its way back to your wallet"}.` : "Every stake was returned."} {REFUND_WHY[why]}
      </p>
      {entry?.payoutTxSignature && (
        <a href={explorerTxUrl(entry.payoutTxSignature)} target="_blank" rel="noopener noreferrer" className="hover-link mt-1 inline-block text-caption text-secondary underline underline-offset-2">
          Verify the refund on {txNetwork(entry.payoutTxSignature)} ↗
        </a>
      )}
      <Button variant="secondary" size="lg" full className="mt-6" onClick={onClose}>
        Got it
      </Button>
    </>
  );
}

function Missed({ outcome, pool, winningCents, onClose }: { outcome: "yes" | "no"; pool: number; winningCents: number; onClose: () => void }) {
  // What $10 on the winning side turned into — straight from this pool.
  const tenBecame = Math.floor((1000 * pool) / winningCents);
  return (
    <>
      <p className="mt-5 text-label font-semibold text-secondary">You missed this one</p>
      <p className="mt-1 text-title-1 font-display text-foreground">
        <span style={{ color: SIDE_COLOR[outcome] }}>{outcome.toUpperCase()}</span> backers split {formatMoney(pool)}.
      </p>
      <p className="mt-2 text-body text-secondary">
        Every $10 on {outcome.toUpperCase()} came back as <span className="font-semibold tabular-nums text-foreground">{formatMoney(tenBecame)}</span>.
      </p>
      <div className="mt-6 flex gap-2">
        <ButtonLink href="/home" onClick={onClose} variant="primary" size="lg" className="flex-1">
          Find the next room
        </ButtonLink>
        <Button variant="secondary" size="lg" onClick={onClose}>
          Close
        </Button>
      </div>
    </>
  );
}
