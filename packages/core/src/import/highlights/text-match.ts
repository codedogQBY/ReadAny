/**
 * Locate a highlight's text inside a section's raw text.
 *
 * Moon+ stores the highlighted text plus its own character offset, which is
 * computed from Moon+'s internal text model and does not line up with DOM text
 * offsets, and most other apps store no usable position at all. So we search
 * for the text itself, ignoring whitespace, soft hyphens, quote styles and
 * case, and use any stored offset only to choose between repeated occurrences.
 */

export interface NormalizedText {
  text: string;
  /** map[i] = index in the raw string of normalized char i */
  map: number[];
}

const QUOTES: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "″": '"',
  "«": '"',
  "»": '"',
  "–": "-",
  "—": "-",
  "‐": "-",
  "‑": "-",
};

// soft hyphen, zero-width space / joiners, BOM
const INVISIBLE = new Set(["\u00AD", "\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF"]);
const WHITESPACE = /\s/;

export function normalizeWithMap(raw: string): NormalizedText {
  let text = "";
  const map: number[] = [];

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (INVISIBLE.has(ch)) continue;
    // Whitespace is dropped entirely: exports often join lines without a
    // space ("scene,From") or add spaces the book doesn't have.
    if (WHITESPACE.test(ch)) continue;
    const lower = (QUOTES[ch] ?? ch).toLowerCase();
    // keep a 1:1 mapping; the rare chars whose lowercase form is longer keep their first code unit
    text += lower.length === 1 ? lower : lower[0];
    map.push(i);
  }

  return { text, map };
}

export function normalizeForMatch(value: string): string {
  return normalizeWithMap(value).text;
}

export interface TextSpan {
  /** raw start offset, inclusive */
  start: number;
  /** raw end offset, exclusive */
  end: number;
}

function allIndexesOf(haystack: string, needle: string): number[] {
  const result: number[] = [];
  if (!needle) return result;
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    result.push(idx);
    from = idx + 1;
  }
  return result;
}

/** Candidate (normalized index) whose raw position is closest to `target`. */
function closestTo(candidates: number[], target: number, map: number[]): number {
  let best = candidates[0];
  for (const c of candidates) {
    if (Math.abs(map[c] - target) < Math.abs(map[best] - target)) best = c;
  }
  return best;
}

function toRawSpan(index: NormalizedText, start: number, endExclusive: number): TextSpan {
  return { start: index.map[start], end: index.map[endExclusive - 1] + 1 };
}

/**
 * Find `needle` inside `raw`. Returns raw offsets, or null.
 *
 * `offsetHint` is a source-provided character offset (Moon+); when the text occurs more
 * than once we take the occurrence closest to it.
 *
 * If the exact text is not present (Moon+ sometimes trims or re-flows text),
 * we fall back to matching the first and last ~32 characters and spanning
 * between them, as long as the result has a plausible length.
 */
export function findHighlightSpan(
  raw: string,
  needle: string,
  offsetHint = 0,
  index: NormalizedText = normalizeWithMap(raw),
): TextSpan | null {
  const target = normalizeForMatch(needle);
  if (!target || !index.text) return null;

  const hint = Math.max(0, offsetHint);
  const exact = allIndexesOf(index.text, target);
  if (exact.length > 0) {
    const start = closestTo(exact, hint, index.map);
    return toRawSpan(index, start, start + target.length);
  }

  const anchorLength = 32;
  if (target.length < anchorLength * 2) return null;
  const head = target.slice(0, anchorLength);
  const tail = target.slice(-anchorLength);

  const heads = allIndexesOf(index.text, head);
  if (heads.length === 0) return null;
  const start = closestTo(heads, hint, index.map);
  const tailIdx = index.text.indexOf(tail, start + anchorLength);
  if (tailIdx < 0) return null;
  const end = tailIdx + anchorLength;
  const spanLength = end - start;
  if (spanLength > target.length * 1.5 + 20) return null;
  return toRawSpan(index, start, end);
}
