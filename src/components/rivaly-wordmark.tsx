// The Rivaly logo, drawn from the brand geometry in lib/brand.ts: crisp at
// every size, and the lettering and centre spot follow the text colour, so
// light and dark mode need nothing special. The two halves keep the brand
// blue and green in both themes.

import {
  BRAND_BLUE,
  BRAND_GREEN,
  LOCKUP_VIEWBOX,
  LOCKUP_WORD_BOX,
  MARK_PATHS,
  MARK_VIEWBOX,
  WORD_BOWL,
  WORD_DOT,
  WORD_STROKES,
  WORD_STROKE_WIDTH,
  WORD_VIEWBOX,
  cutFor,
  type MarkCut,
} from "@/lib/brand";

function MarkShapes({ cut, mono }: { cut: MarkCut; mono: boolean }) {
  const m = MARK_PATHS[cut];
  return (
    <>
      <path fill={mono ? "currentColor" : BRAND_BLUE} d={m.left} />
      <path fill={mono ? "currentColor" : BRAND_GREEN} d={m.right} />
      <circle fill="currentColor" cx="60" cy="60" r={m.spot} />
    </>
  );
}

/** Mark and lettering. `height` is the logo's full height in px. */
export function RivalyWordmark({ height = 24 }: { height?: number }) {
  const L = LOCKUP_VIEWBOX;
  const b = LOCKUP_WORD_BOX;
  const v = WORD_VIEWBOX;
  return (
    <svg
      role="img"
      aria-label="Rivaly"
      viewBox={`${L.x} ${L.y} ${L.w} ${L.h}`}
      height={height}
      width={(height * L.w) / L.h}
      className="block shrink-0 text-foreground"
    >
      {/* The mark is as tall as the lockup, so small app sizes get the
          small cut. */}
      <MarkShapes cut={cutFor(height)} mono={false} />
      <svg x={b.x} y={b.y} width={b.w} height={b.h} viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`}>
        <g fill="none" stroke="currentColor" strokeWidth={WORD_STROKE_WIDTH} strokeLinecap="round" strokeLinejoin="round">
          {WORD_STROKES.map((d) => (
            <path key={d} d={d} />
          ))}
          <circle cx={WORD_BOWL.cx} cy={WORD_BOWL.cy} r={WORD_BOWL.r} />
        </g>
        <circle cx={WORD_DOT.cx} cy={WORD_DOT.cy} r={WORD_DOT.r} fill="currentColor" />
      </svg>
    </svg>
  );
}

/**
 * The mark alone. In brand colour by default; `muted` draws it in one colour
 * (the surrounding text colour) to sit with inactive line icons in the tab
 * bar and sidebar.
 */
export function RivalyMark({ height = 18, muted = false }: { height?: number; muted?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox={MARK_VIEWBOX}
      height={height}
      width={(height * 94) / 108}
      className={`block shrink-0 transition-colors duration-150 ${muted ? "" : "text-foreground"}`}
    >
      <MarkShapes cut={cutFor(height)} mono={muted} />
    </svg>
  );
}
