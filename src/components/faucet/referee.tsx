"use client";

// Rivaly's mascot: a referee. Rivaly is the referee, never the house, so
// that's who hands out the test money. The head is the brand ball (the two
// halves of the mark, blue and green, with the gap between them); the rest is
// flat, clean shapes. Drawn artwork, so its colours are the picture.
//
// Three versions while we pick one (shown on /kit):
//   "kit"     — classic black referee kit, whistle on a lanyard, coin pouch
//   "stripes" — the striped shirt (the NFL is live too)
//   "buddy"   — head only, little gloved hands and a referee's cap
//
// Moods:
//   idle   — breathes, blinks
//   giving — reaches into the pouch and tosses a coin up (about a second)
//   asleep — cooldown: eyes shut, head tipped, a slow "z"
//   empty  — faucet closed or dry: pouch turned inside out, a shrug
//
// Everything is visible by default; with reduced motion the poses just switch.

import { BRAND_BLUE, BRAND_GREEN } from "@/lib/brand";

export type RefereeLook = "kit" | "stripes" | "buddy";
export type RefereeMood = "idle" | "giving" | "asleep" | "empty";

const INK = "#15171c";
const GLOVE = "#ffffff";
const KIT = "#3a3f4b";
const KIT_EDGE = "#565d6c";
const POUCH = "#c9a24a";
const POUCH_DARK = "#a8862f";
const LINING = "#e8e2d2";
const COIN = "#f3c84b";
const COIN_EDGE = "#d9a92c";

/** The head: two halves of the ball with the mark's gap, and a face across them. */
function Head({ cx, cy, r, mood }: { cx: number; cy: number; r: number; mood: RefereeMood }) {
  const g = r * 0.05; // half the gap
  const eyeDx = r * 0.36;
  const eyeY = cy - r * 0.04;
  const shut = mood === "asleep";
  const sad = mood === "empty";
  return (
    <g className="ref-head" style={{ transformOrigin: `${cx}px ${cy + r}px` }}>
      <path fill={BRAND_BLUE} d={`M${cx - g} ${cy - r} A${r} ${r} 0 0 0 ${cx - g} ${cy + r} Z`} />
      <path fill={BRAND_GREEN} d={`M${cx + g} ${cy - r} A${r} ${r} 0 0 1 ${cx + g} ${cy + r} Z`} />
      {[-1, 1].map((side) => {
        const x = cx + side * eyeDx;
        return shut ? (
          <path key={side} d={`M${x - r * 0.16} ${eyeY} q${r * 0.16} ${r * 0.12} ${r * 0.32} 0`} fill="none" stroke={INK} strokeWidth={r * 0.07} strokeLinecap="round" />
        ) : (
          <g key={side} className="ref-eye" style={{ transformOrigin: `${x}px ${eyeY}px` }}>
            <ellipse cx={x} cy={eyeY} rx={r * 0.17} ry={r * 0.21} fill="#ffffff" />
            <circle cx={x + side * r * 0.02} cy={eyeY + (sad ? r * 0.07 : r * 0.02)} r={r * 0.095} fill={INK} />
            <circle cx={x + side * r * 0.02 + r * 0.035} cy={eyeY - r * 0.03 + (sad ? r * 0.07 : 0)} r={r * 0.03} fill="#ffffff" />
          </g>
        );
      })}
      {/* Mouth: a grin across the gap; flat when the pouch is empty. */}
      {sad ? (
        <path d={`M${cx - r * 0.16} ${cy + r * 0.42} h${r * 0.32}`} stroke={INK} strokeWidth={r * 0.07} strokeLinecap="round" />
      ) : (
        <path d={`M${cx - r * 0.2} ${cy + r * 0.34} q${r * 0.2} ${r * 0.2} ${r * 0.4} 0`} fill="none" stroke={INK} strokeWidth={r * 0.07} strokeLinecap="round" />
      )}
    </g>
  );
}

function Whistle({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect x={x - 7} y={y - 4} width={14} height={9} rx={4.5} fill="#d9dce3" />
      <rect x={x + 4} y={y - 3} width={7} height={4} rx={1.5} fill="#d9dce3" />
      <circle cx={x - 2} cy={y + 0.5} r={1.6} fill={INK} />
    </g>
  );
}

function Pouch({ x, y, empty }: { x: number; y: number; empty: boolean }) {
  return empty ? (
    // Turned inside out: the pale lining, hanging open.
    <g>
      <path d={`M${x - 11} ${y - 6} h22 l-3 18 q-8 6 -16 0 Z`} fill={LINING} />
      <path d={`M${x - 11} ${y - 6} h22`} stroke={POUCH_DARK} strokeWidth={2.4} strokeLinecap="round" />
    </g>
  ) : (
    <g>
      <rect x={x - 12} y={y - 9} width={24} height={20} rx={6} fill={POUCH} />
      <path d={`M${x - 12} ${y - 3} q12 8 24 0 v-0.5 q0 -5.5 -6 -5.5 h-12 q-6 0 -6 5.5 Z`} fill={POUCH_DARK} />
      <circle cx={x} cy={y + 1} r={2} fill={COIN} />
    </g>
  );
}

function Coin({ x, y }: { x: number; y: number }) {
  return (
    <g className="ref-coin" style={{ transformOrigin: `${x}px ${y}px` }}>
      <circle cx={x} cy={y} r={9} fill={COIN} />
      <circle cx={x} cy={y} r={6.4} fill="none" stroke={COIN_EDGE} strokeWidth={1.4} />
      <text x={x} y={y + 0.5} textAnchor="middle" dominantBaseline="central" fontSize={9} fontWeight={800} fill={COIN_EDGE}>
        $
      </text>
    </g>
  );
}

/** An arm hanging from the shoulder, as a rounded stroke, with a glove at the end. */
function Arm({ sx, sy, hx, hy, color, className }: { sx: number; sy: number; hx: number; hy: number; color: string; className: string }) {
  return (
    <g className={className} style={{ transformOrigin: `${sx}px ${sy}px` }}>
      <path d={`M${sx} ${sy} Q${(sx + hx) / 2 + (hx < sx ? -4 : 4)} ${(sy + hy) / 2} ${hx} ${hy}`} fill="none" stroke={color} strokeWidth={13} strokeLinecap="round" />
      <circle cx={hx} cy={hy} r={8.5} fill={GLOVE} />
    </g>
  );
}

function Zs() {
  return (
    <g className="ref-zs" fill="currentColor" fontWeight={800}>
      <text x={146} y={40} fontSize={14} opacity={0.55}>
        z
      </text>
      <text x={158} y={26} fontSize={10} opacity={0.35}>
        z
      </text>
    </g>
  );
}

export function Referee({ look, mood, size = 180 }: { look: RefereeLook; mood: RefereeMood; size?: number }) {
  const empty = mood === "empty";
  const label =
    mood === "giving" ? "The Rivaly referee tosses you a coin" : mood === "asleep" ? "The Rivaly referee is resting until your next top-up" : empty ? "The Rivaly referee's pouch is empty" : "The Rivaly referee, ready with test money";
  const cls = `referee block overflow-visible text-foreground mood-${mood}`;

  if (look === "buddy") {
    return (
      <svg role="img" aria-label={label} viewBox="0 0 200 210" width={size} height={(size * 210) / 200} className={cls}>
        <ellipse cx={100} cy={200} rx={44} ry={5} fill="currentColor" opacity={0.1} />
        <g className="ref-body" style={{ transformOrigin: "100px 196px" }}>
          <Head cx={100} cy={112} r={62} mood={mood} />
          {/* Referee's cap: crown and brim, sat on top of the ball. */}
          <g className="ref-cap" style={{ transformOrigin: "100px 60px" }}>
            <path d="M58 64 Q60 30 100 28 Q140 30 142 64 Z" fill={INK} />
            <path d="M54 64 h92 q6 0 6 5 v1 q0 4 -6 4 h-92 q-6 0 -6 -4 v-1 q0 -5 6 -5 Z" fill={KIT_EDGE} />
            <rect x={96} y={30} width={8} height={4} rx={2} fill={KIT_EDGE} />
          </g>
          <g>
            <path d="M88 172 Q100 182 112 172" fill="none" stroke={KIT_EDGE} strokeWidth={2} />
            <Whistle x={100} y={184} />
          </g>
        </g>
        {/* Floating gloves; the right one holds the pouch. */}
        <g className="ref-hand-l">
          <circle cx={30} cy={150} r={11} fill={GLOVE} />
        </g>
        <g className="ref-hand-r">
          <Pouch x={172} y={164} empty={empty} />
          <circle cx={168} cy={150} r={11} fill={GLOVE} />
        </g>
        {!empty && <Coin x={172} y={160} />}
        {mood === "asleep" && <Zs />}
      </svg>
    );
  }

  const striped = look === "stripes";
  return (
    <svg role="img" aria-label={label} viewBox="0 0 200 230" width={size} height={(size * 230) / 200} className={cls}>
      {striped && (
        <defs>
          <pattern id="ref-stripes" width={14} height={10} patternUnits="userSpaceOnUse">
            <rect width={14} height={10} fill="#f4f4f2" />
            <rect width={7} height={10} fill={INK} />
          </pattern>
        </defs>
      )}
      <ellipse cx={100} cy={220} rx={46} ry={5} fill="currentColor" opacity={0.1} />
      <g className="ref-body" style={{ transformOrigin: "100px 216px" }}>
        {/* Legs and boots. */}
        <rect x={80} y={186} width={13} height={26} rx={6.5} fill={KIT} />
        <rect x={107} y={186} width={13} height={26} rx={6.5} fill={KIT} />
        <path d="M76 216 q0 -7 10 -7 h6 v8 h-14 q-2 0 -2 -1 Z" fill={KIT_EDGE} />
        <path d="M124 216 q0 -7 -10 -7 h-6 v8 h14 q2 0 2 -1 Z" fill={KIT_EDGE} />
        {/* Shirt. */}
        <path
          d="M64 128 Q64 114 78 112 L122 112 Q136 114 136 128 L140 184 Q140 194 130 194 L70 194 Q60 194 60 184 Z"
          fill={striped ? "url(#ref-stripes)" : KIT}
          stroke={striped ? INK : KIT_EDGE}
          strokeWidth={striped ? 0 : 1.5}
        />
        {/* Collar. */}
        <path d="M86 112 L100 126 L114 112 Z" fill={striped ? INK : "#ffffff"} />
        {!striped && <path d="M86 112 L100 126 L114 112" fill="none" stroke={KIT} strokeWidth={2} strokeLinejoin="round" />}
        {/* Lanyard and whistle. */}
        <path d="M90 114 Q100 146 110 114" fill="none" stroke={striped ? "#e84a4a" : "#d9dce3"} strokeWidth={2} />
        <Whistle x={100} y={146} />
        {/* Badge on the chest: the mark's two halves, small. */}
        {!striped && (
          <g>
            <path d="M80 136 A6 6 0 0 0 80 148 Z" fill={BRAND_BLUE} />
            <path d="M82 138 A6 6 0 0 1 82 150 Z" fill={BRAND_GREEN} />
          </g>
        )}
        <Pouch x={126} y={174} empty={empty} />
        <Head cx={100} cy={66} r={46} mood={mood} />
      </g>
      <Arm sx={66} sy={124} hx={52} hy={170} color={striped ? "url(#ref-stripes)" : KIT} className="ref-arm-l" />
      <Arm sx={134} sy={124} hx={146} hy={168} color={striped ? "url(#ref-stripes)" : KIT} className="ref-arm-r" />
      {!empty && <Coin x={146} y={160} />}
      {mood === "asleep" && <Zs />}
    </svg>
  );
}
