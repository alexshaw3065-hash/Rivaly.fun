// The Rivaly logo, drawn from the brand geometry in lib/brand.ts (the mark,
// and the wordmark in Cabinet Grotesk outlines): crisp at every size, and
// the lettering and centre spot follow the text colour, so
// light and dark mode need nothing special. The two halves keep the brand
// blue and green in both themes.

import { useId } from "react";
import {
  BRAND_BLUE,
  BRAND_GREEN,
  LOCKUP_VIEWBOX,
  MARK_PATHS,
  TILE_BOTTOM,
  TILE_TOP,
  MARK_VIEWBOX,
  WORDMARK_D,
  WORDMARK_TRANSFORM,
  cutFor,
  type MarkCut,
} from "@/lib/brand";

function MarkShapes({ cut }: { cut: MarkCut }) {
  const m = MARK_PATHS[cut];
  return (
    <>
      <path fill={BRAND_BLUE} d={m.left} />
      <path fill={BRAND_GREEN} d={m.right} />
      <circle fill="currentColor" cx="60" cy="60" r={m.spot} />
    </>
  );
}

/** Mark and lettering. `height` is the logo's full height in px. */
export function RivalyWordmark({ height = 24 }: { height?: number }) {
  const L = LOCKUP_VIEWBOX;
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
      <MarkShapes cut={cutFor(height)} />
      <path fill="currentColor" transform={WORDMARK_TRANSFORM} d={WORDMARK_D} />
    </svg>
  );
}

/**
 * The mark alone, always in brand colour, including as the Rooms icon in the
 * tab bar and sidebar (the founder's call: the brand never goes grey). The
 * tab's label shows whether it's selected.
 */
export function RivalyMark({ height = 18 }: { height?: number }) {
  return (
    <svg aria-hidden viewBox={MARK_VIEWBOX} height={height} width={(height * 94) / 108} className="block shrink-0 text-foreground">
      <MarkShapes cut={cutFor(height)} />
    </svg>
  );
}

/**
 * The app tile: the mark in white on deep blue, as on the X profile picture
 * and the browser icon. Square, `size` px. Edges stay crisp at any size: a
 * plain two-stop fill, no glow, no blur.
 */
export function RivalyTile({ size = 30 }: { size?: number }) {
  const id = `rt${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const m = MARK_PATHS.small;
  return (
    <svg aria-hidden viewBox="0 0 120 120" width={size} height={size} className="block shrink-0" shapeRendering="geometricPrecision">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={TILE_TOP} />
          <stop offset="1" stopColor={TILE_BOTTOM} />
        </linearGradient>
      </defs>
      <rect width="120" height="120" rx="28" fill={`url(#${id})`} />
      <g transform="translate(60 60) scale(.62) translate(-60 -60)" fill="white">
        <path d={m.left} />
        <path d={m.right} />
        <circle cx="60" cy="60" r={m.spot} />
      </g>
    </svg>
  );
}

/**
 * The header logo: the tile and "Rivaly". `height` is the tile's size; the
 * lettering's cap height is 60% of it, centred on the tile, with a gap of 30%
 * — about Polymarket's proportions (30px tall → ~113px wide).
 */
export function RivalyLogo({ height = 30 }: { height?: number }) {
  const cap = Math.round(height * 0.6);
  const k = cap / 670;
  return (
    <span role="img" aria-label="Rivaly" className="flex shrink-0 items-start text-foreground" style={{ gap: Math.round(height * 0.3) }}>
      <RivalyTile size={height} />
      <svg aria-hidden viewBox="54 -670 2771 850" height={850 * k} width={2771 * k} className="block shrink-0" style={{ marginTop: (height - cap) / 2 }} fill="currentColor">
        <path d={WORDMARK_D} />
      </svg>
    </span>
  );
}
