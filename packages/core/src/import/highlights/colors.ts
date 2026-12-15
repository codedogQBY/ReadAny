import type { HighlightColor } from "../../types";
import { HIGHLIGHT_COLORS, HIGHLIGHT_COLOR_HEX } from "../../types";

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * Closest highlight color the picker offers (so imported highlights stay
 * editable). Greys and near-blacks fall back to yellow.
 */
export function rgbToHighlightColor(r: number, g: number, b: number): HighlightColor {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === 0 || (max - min) / max < 0.2) return "yellow";

  let best: HighlightColor = "yellow";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const name of HIGHLIGHT_COLORS) {
    const [cr, cg, cb] = hexToRgb(HIGHLIGHT_COLOR_HEX[name]);
    const distance = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = name;
    }
  }
  return best;
}

/** Signed 32-bit ARGB, as stored by Moon+ Reader. */
export function argbToHighlightColor(argb: number): HighlightColor {
  return rgbToHighlightColor((argb >> 16) & 0xff, (argb >> 8) & 0xff, argb & 0xff);
}

const NAMED: Record<string, HighlightColor> = {
  yellow: "yellow",
  orange: "yellow",
  green: "green",
  blue: "blue",
  pink: "pink",
  red: "pink",
  purple: "purple",
  violet: "purple",
};

/** Color names used by Kindle ("highlight_pink") and Readwise ("blue"). */
export function namedColorToHighlightColor(name: string | undefined): HighlightColor | undefined {
  if (!name) return undefined;
  return NAMED[name.trim().toLowerCase()];
}
