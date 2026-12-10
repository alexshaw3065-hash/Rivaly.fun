"use client";

import { useRef, type KeyboardEvent, type PointerEvent } from "react";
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
  onStart,
  track,
  knob,
  ink,
}: {
  label: string;
  onConfirm: () => void;
  /** Called when a press or drag on the knob begins (it may still be let go). */
  onStart?: () => void;
  /** Track colour (a CSS colour or var). */
  track: string;
  /** Knob colour. */
  knob: string;
  /** Text and chevron colour on the track, and the chevrons on the knob. */
  ink: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLButtonElement>(null);
  const groundRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ start: number; max: number; x: number } | null>(null);
  const frame = useRef(0);
  const armed = useRef(false);
  const done = useRef(false);

  const KNOB = 48;
  const INSET = 4;
  const max = () => (trackRef.current ? trackRef.current.clientWidth - KNOB - INSET * 2 : 0);

  // The drag never goes through React: the knob follows the finger by writing
  // transforms straight to the page, once per frame, so nothing re-renders and
  // nothing re-lays out. The covered ground moves with a transform too (not a
  // width), so the whole drag stays on the compositor.
  function paint(x: number, travel: number, animate: boolean) {
    const t = animate ? "transform 320ms var(--ease-out), opacity 320ms var(--ease-out)" : "none";
    const k = knobRef.current;
    const g = groundRef.current;
    const l = labelRef.current;
    if (k) {
      k.style.transition = t;
      k.style.transform = `translate3d(${x}px,0,0)`;
    }
    if (g) {
      g.style.transition = t;
      g.style.transform = `translate3d(calc(-100% + ${x + KNOB + INSET * 2}px),0,0)`;
    }
    if (l) {
      l.style.transition = t;
      l.style.opacity = String(Math.max(0, 1 - (travel > 0 ? x / travel : 0) * 1.6));
    }
  }

  function confirm() {
    if (done.current) return;
    done.current = true;
    const m = Math.max(0, max());
    paint(m, m, true);
    haptic("medium");
    onConfirm();
  }

  function onDown(e: PointerEvent<HTMLButtonElement>) {
    if (done.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { start: e.clientX, max: Math.max(0, max()), x: 0 };
    armed.current = false;
    onStart?.();
  }

  function onMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    d.x = Math.max(0, Math.min(d.max, e.clientX - d.start));
    const pastEnd = d.x >= d.max * 0.9;
    if (pastEnd !== armed.current) {
      armed.current = pastEnd;
      if (pastEnd) haptic("tick");
    }
    if (!frame.current) {
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        if (drag.current) paint(drag.current.x, drag.current.max, false);
      });
    }
  }

  function onUp() {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (armed.current) confirm();
    else paint(0, d.max, true);
  }

  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      confirm();
    }
  }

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
        {/* The ground the knob has covered: full width, slid in from the left. */}
        <div
          ref={groundRef}
          aria-hidden
          className="absolute inset-0 bg-overlay-2 will-change-transform"
          style={{ transform: `translate3d(calc(-100% + ${KNOB + INSET * 2}px),0,0)` }}
        />
        <span
          ref={labelRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 pl-14 pr-4 text-body-lg font-semibold"
        >
          <span className="truncate">{label}</span>
          <Chevrons className="shrink-0 opacity-50" />
        </span>
        <button
          ref={knobRef}
          type="button"
          aria-label={`${label}. Slide to confirm, or press Enter.`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKey}
          className="absolute top-1 left-1 flex h-12 w-12 cursor-grab touch-none items-center justify-center rounded-tag will-change-transform focus-visible:outline-2 focus-visible:outline-offset-2 active:cursor-grabbing motion-reduce:transition-none"
          // touch-action inline, not the touch-none class: globals.css gives
          // every button touch-action: manipulation (instant taps), and that
          // unlayered rule beats the utility. With it the phone took the drag
          // as a scroll, cancelled the pointer and the knob sprang back.
          style={{ background: knob, color: track, touchAction: "none" }}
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
