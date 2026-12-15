/**
 * DOM helpers for importing highlights: flatten a section's text nodes,
 * map a text span back to nodes, and turn it into an EPUB CFI exactly like
 * foliate's view.getCFI() does for a live selection.
 */
import {
  type ExternalHighlight,
  type NormalizedText,
  findHighlightSpan,
  normalizeWithMap,
} from "@readany/core/import/highlights";
import * as CFI from "foliate-js/epubcfi.js";

const SKIPPED_PARENTS = new Set(["script", "style", "noscript", "template"]);

export interface SectionText {
  index: number;
  doc: Document;
  raw: string;
  normalized: NormalizedText;
  /** start offset in `raw` of each text node, same order as `nodes` */
  starts: number[];
  nodes: Text[];
  baseCfi: string;
}

export function indexSection(doc: Document, index: number, baseCfi: string): SectionText | null {
  const body = doc.body;
  if (!body) return null;
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  const starts: number[] = [];
  let raw = "";
  while (true) {
    const node = walker.nextNode() as Text | null;
    if (!node) break;
    const value = node.data;
    if (!value || SKIPPED_PARENTS.has(node.parentElement?.localName ?? "")) continue;
    nodes.push(node);
    starts.push(raw.length);
    raw += value;
  }
  if (!raw.trim()) return null;
  return { index, doc, raw, normalized: normalizeWithMap(raw), starts, nodes, baseCfi };
}

/** Map a raw offset to the text node that holds it. `atEnd` keeps a boundary offset in the previous node. */
function locate(
  section: SectionText,
  offset: number,
  atEnd: boolean,
): { node: Text; offset: number } {
  let lo = 0;
  let hi = section.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const start = section.starts[mid];
    if (start < offset || (!atEnd && start === offset)) lo = mid;
    else hi = mid - 1;
  }
  const node = section.nodes[lo];
  return { node, offset: Math.min(offset - section.starts[lo], node.data.length) };
}

export function cfiForSpan(section: SectionText, start: number, end: number): string | null {
  try {
    const from = locate(section, start, false);
    const to = locate(section, end, true);
    const range = section.doc.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return CFI.joinIndir(section.baseCfi, CFI.fromRange(range));
  } catch (err) {
    console.warn("[HighlightImport] Failed to build CFI:", err);
    return null;
  }
}

export interface LocatableSection {
  cfi?: string;
  createDocument?: () => Promise<Document>;
}

export interface LocatedHighlight {
  highlight: ExternalHighlight;
  /** null when the text was not found anywhere in the book */
  cfi: string | null;
  sectionIndex: number;
}

/** Section search order: near `start` first, then onwards, then the rest of the book. */
function searchOrder(start: number, count: number): number[] {
  const order: number[] = [];
  const seen = new Set<number>();
  const push = (i: number) => {
    if (i >= 0 && i < count && !seen.has(i)) {
      seen.add(i);
      order.push(i);
    }
  };
  for (const delta of [0, -1, 1, -2, 2]) push(start + delta);
  for (let i = start + 3; i < count; i++) push(i);
  for (let i = 0; i < count; i++) push(i);
  return order;
}

/**
 * Find each highlight's text in the book and build its CFI. Sections are
 * loaded lazily and cached. Exports are usually in reading order, so each
 * search starts where the previous match was (or at the section the source
 * recorded, for Moon+ Reader).
 */
export async function locateHighlights(
  sections: LocatableSection[],
  highlights: ExternalHighlight[],
): Promise<LocatedHighlight[]> {
  const cache = new Map<number, SectionText | null>();
  const getSection = async (index: number): Promise<SectionText | null> => {
    if (cache.has(index)) return cache.get(index) ?? null;
    let section: SectionText | null = null;
    const item = sections[index];
    if (item?.createDocument) {
      try {
        section = indexSection(
          await item.createDocument(),
          index,
          item.cfi || CFI.fake.fromIndex(index),
        );
      } catch (err) {
        console.warn(`[HighlightImport] Failed to load section ${index}:`, err);
      }
    }
    cache.set(index, section);
    return section;
  };

  const located: LocatedHighlight[] = [];
  let lastFound = 0;
  for (const highlight of highlights) {
    let cfi: string | null = null;
    let sectionIndex = -1;
    for (const index of searchOrder(highlight.sectionIndex ?? lastFound, sections.length)) {
      const section = await getSection(index);
      if (!section) continue;
      const hint = index === highlight.sectionIndex ? (highlight.offsetHint ?? 0) : 0;
      const span = findHighlightSpan(section.raw, highlight.text, hint, section.normalized);
      if (!span) continue;
      cfi = cfiForSpan(section, span.start, span.end);
      if (cfi) {
        sectionIndex = index;
        lastFound = index;
        break;
      }
    }
    located.push({ highlight, cfi, sectionIndex });
  }
  return located;
}
