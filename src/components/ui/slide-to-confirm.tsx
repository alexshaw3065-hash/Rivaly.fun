"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { haptic } from "@/lib/haptics";

/**
 * Money moves on a deliberate action, not a stray tap. On touch screens you
 * drag the knob to the end of the track; let go early and it springs back,
 * nothing sent. With a mouse or trackpad it's a plain click, which is
 * already deliberate there. From the keyboard, Enter or Space confirms.
 *
 * The parent swaps this out once it confirms (a stake narrates its progress,
 * a withdrawal says "Sending…") and mounts a fresh one if it fails, so the
 * knob never has to find its own way home.
 */
export function SlideToConfirm({
  label,
  onConfirm,
  track,
  knob,
  ink,
}: {
  label: string;
  onConfirm: () => void;
  /** Track colour (a CSS colour or var). */
  track: string;
  /** Knob colour. */
  knob: string;
  /** Text and chevron colour on the track, and the chevrons on the knob. */
  ink: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; max: number } | null>(null);
  const armed = useRef(false);
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [done, setDone] = useState(false);
  // How far the knob can travel, measured when a drag starts (never during render).
  const [travel, setTravel] = useState(0);

  const KNOB = 48;
  const INSET = 4;
  const max = () =>
    trackRef.current ? trackRef.current.clientWidth - KNOB - INSET * 2 : 0;
  const progress = travel > 0 ? Math.min(1, x / travel) : 0;

  function confirm() {
    if (done) return;
    setDone(true);
    const m = Math.max(0, max());
    setTravel(m);
    setX(m);
    haptic("medium");
    onConfirm();
  }

  function onDown(e: PointerEvent<HTMLButtonElement>) {
    if (done) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const m = Math.max(0, max());
    drag.current = { start: e.clientX - x, max: m };
    setTravel(m);
    armed.current = false;
    setDragging(true);
  }

  function onMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const next = Math.max(0, Math.min(d.max, e.clientX - d.start));
    const pastEnd = next >= d.max * 0.9;
    if (pastEnd !== armed.current) {
      armed.current = pastEnd;
      if (pastEnd) haptic("tick");
    }
    setX(next);
  }

  function onUp() {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(false);
    if (armed.current) confirm();
    else setX(0);
  }

  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      confirm();
    }
  }

  const ease = dragging
    ? "none"
    : "transform 320ms var(--ease-out), width 320ms var(--ease-out)";

  return (
    <>
      {/* Mouse and trackpad: a plain click. Dragging with a mouse is clumsy,
          and a click is already deliberate there. */}
      <button
        type="button"
        onClick={confirm}
        className="press hidden h-14 w-full items-center justify-center rounded-control px-5 text-body-lg font-semibold pointer-fine:flex"
        style={{ background: track, color: ink }}
      >
        {label}
      </button>
      {/* Touch: slide to confirm, so a stray tap never moves money. */}
      <div
        ref={trackRef}
        className="relative h-14 w-full select-none overflow-hidden rounded-control pointer-fine:hidden"
        style={{ background: track, color: ink }}
      >
        {/* The ground the knob has covered. */}
        <div
          aria-hidden
          className="absolute inset-y-0 left-0 bg-overlay-2"
          style={{ width: x + KNOB + INSET * 2, transition: ease }}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 pl-14 pr-4 text-body-lg font-semibold"
          style={{ opacity: Math.max(0, 1 - progress * 1.6) }}
        >
          <span className="truncate">{label}</span>
          <Chevrons className="shrink-0 opacity-50" />
        </span>
        <button
          type="button"
          aria-label={`${label}. Slide to confirm, or press Enter.`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKey}
          className="absolute top-1 left-1 flex h-12 w-12 cursor-grab touch-none items-center justify-center rounded-tag focus-visible:outline-2 focus-visible:outline-offset-2 active:cursor-grabbing motion-reduce:transition-none"
          style={{
            background: knob,
            color: track,
            transform: `translateX(${x}px)`,
            transition: ease,
          }}
        >
          <Chevrons />
        </button>
      </div>
    </>
  );
}

function Chevrons({ className }: { className?: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      aria-hidden
      className={className}
    >
      <path
        d="m4 4.5 4.5 4.5L4 13.5M9.5 4.5 14 9l-4.5 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
