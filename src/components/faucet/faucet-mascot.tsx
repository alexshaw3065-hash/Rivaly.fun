"use client";

// The faucet's character: the Rivaly mark with eyes. Its centre spot is the
// token. Giving one, the halves part, the spot swells into a coin and is
// flicked up into the balance above, then a new spot grows back.
//
//   idle   — blinks now and then, eyes follow the pointer a little
//   giving — the hand-over (about a second)
//   asleep — cooldown: eyes shut, halves settled together
//   empty  — faucet closed or dry: eyes down, no spot, just its outline
//
// Built from the brand geometry (lib/brand.ts), so it is the logo, not a
// drawing of it. Everything is visible by default; with reduced motion the
// states simply switch.

import { useEffect, useRef, useState } from "react";
import { BRAND_BLUE, BRAND_GREEN, MARK_PATHS } from "@/lib/brand";

export type MascotMood = "idle" | "giving" | "asleep" | "empty";

const M = MARK_PATHS.main;
// Eye centres, one per half (the halves are offset vertically, so are the eyes).
const LEFT_EYE = { x: 34, y: 46 };
const RIGHT_EYE = { x: 86, y: 70 };

function Eye({ x, y, gaze, mood }: { x: number; y: number; gaze: { x: number; y: number }; mood: MascotMood }) {
  if (mood === "asleep") {
    return <path d={`M${x - 6} ${y}q6 5 12 0`} fill="none" stroke="white" strokeWidth={2.6} strokeLinecap="round" />;
  }
  const look = mood === "empty" ? { x: 0, y: 2.4 } : gaze;
  return (
    <g className="faucet-eye" style={{ transformOrigin: `${x}px ${y}px` }}>
      <circle cx={x} cy={y} r={7.2} fill="white" />
      <circle
        cx={x + look.x}
        cy={y + look.y}
        r={3.4}
        fill="black"
        style={{ transition: "cx 240ms var(--ease-out), cy 240ms var(--ease-out)" }}
      />
    </g>
  );
}

export function FaucetMascot({ mood, size = 168 }: { mood: MascotMood; size?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });

  // Eyes follow the pointer, a couple of units at most.
  useEffect(() => {
    if (mood !== "idle") return;
    const onMove = (e: PointerEvent) => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / 240) * 2.4;
      setGaze({ x: (dx / d) * k, y: (dy / d) * k });
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [mood]);

  const giving = mood === "giving";
  const apart = giving ? 7 : mood === "asleep" ? -1.5 : 0;

  return (
    <svg
      ref={ref}
      role="img"
      aria-label={
        mood === "giving" ? "Rivaly hands you a token" : mood === "asleep" ? "Rivaly is resting until your next top-up" : mood === "empty" ? "The faucet is empty" : "Rivaly, holding a token for you"
      }
      viewBox="3 0 114 120"
      width={size}
      height={(size * 120) / 114}
      className={`faucet-mascot block overflow-visible ${giving ? "is-giving" : ""} ${mood === "asleep" ? "is-asleep" : ""}`}
    >
      <g style={{ transform: `translateX(${-apart}px)`, transition: "transform 360ms var(--ease-out)" }}>
        <path fill={BRAND_BLUE} d={M.left} />
        <Eye x={LEFT_EYE.x} y={LEFT_EYE.y} gaze={gaze} mood={mood} />
      </g>
      <g style={{ transform: `translateX(${apart}px)`, transition: "transform 360ms var(--ease-out)" }}>
        <path fill={BRAND_GREEN} d={M.right} />
        <Eye x={RIGHT_EYE.x} y={RIGHT_EYE.y} gaze={gaze} mood={mood} />
      </g>

      {/* The token. In "giving" it swells into a coin and flies up; a new spot grows back after. */}
      {mood === "empty" ? (
        <circle cx={60} cy={60} r={M.spot + 1} fill="none" stroke="currentColor" strokeOpacity={0.35} strokeWidth={1.2} strokeDasharray="2 2.4" />
      ) : (
        <g className="faucet-token" style={{ transformOrigin: "60px 60px" }}>
          <circle cx={60} cy={60} r={M.spot} className="faucet-token-body" fill="currentColor" />
          <text x={60} y={60} className="faucet-token-mark" textAnchor="middle" dominantBaseline="central" fontSize={9} fontWeight={700} fill="var(--background)">
            $
          </text>
        </g>
      )}
      {giving && <circle cx={60} cy={60} r={M.spot} fill="currentColor" className="faucet-token-regrow" style={{ transformOrigin: "60px 60px" }} />}
    </svg>
  );
}
