/**
 * Find imported highlights inside a book and build their EPUB CFIs.
 *
 * Runs wherever a DOM and a foliate-js book are available: the desktop app
 * calls it directly, and the mobile app runs it inside the reader WebView
 * (see installHighlightLocator). The foliate CFI module is passed in so this
 * file has no dependency on foliate-js itself.
 */

import { buildChapterSectionGroups } from "../../rag/chapter-structure";
import type { TocTreeItemLike } from "../../rag/chapter-structure";
import { type NormalizedText, findHighlightSpan, normalizeWithMap } from "./text-match";
import type { ExternalHighlight } from "./types";

/** The parts of foliate-js's epubcfi.js module that are used here. */
export interface CfiModule {
  fromRange(range: Range): string;
  joinIndir(...cfis: string[]): string;
  fake: { fromIndex(index: number): string };
}

export interface LocatableSection {
  cfi?: string;
  href?: string;
  /** foliate-js EPUB sections carry their path here rather than in `href` */
  id?: string;
  createDocument?: () => Promise<Document>;
}

export interface LocatableBook {
  sections?: LocatableSection[];
  toc?: TocTreeItemLike[];
}

/** Just what locating needs, so callers can send less across a WebView bridge. */
export type HighlightToLocate = Pick<ExternalHighlight, "text" | "sectionIndex" | "offsetHint">;

export interface LocatedHighlight {
  /** null when the text was not found anywhere in the book */
  cfi: string | null;
  sectionIndex: number;
  chapterTitle?: string;
}

const SKIPPED_PARENTS = new Set(["script", "style", "noscript", "template"]);

interface SectionText {
  doc: Document;
  raw: string;
  normalized: NormalizedText;
  /** start offset in `raw` of each text node, same order as `nodes` */
  starts: number[];
  nodes: Text[];
  baseCfi: string;
}

function indexSection(doc: Document, baseCfi: string): SectionText | null {
  const body = doc.body;
  if (!body) return null;
  const walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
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
  return { doc, raw, normalized: normalizeWithMap(raw), starts, nodes, baseCfi };
}

/** Map a raw offset to the text node that holds it. `atEnd` keeps a boundary offset in the previous node. */
function locateOffset(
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

function cfiForSpan(
  section: SectionText,
  start: number,
  end: number,
  cfi: CfiModule,
): string | null {
  try {
    const from = locateOffset(section, start, false);
    const to = locateOffset(section, end, true);
    const range = section.doc.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return cfi.joinIndir(section.baseCfi, cfi.fromRange(range));
  } catch (err) {
    console.warn("[HighlightImport] Failed to build CFI:", err);
    return null;
  }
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
 * Find each highlight's text in the book and build its CFI. Results are in
 * the same order as `highlights`. Sections are loaded lazily and cached.
 * Exports are usually in reading order, so each search starts where the
 * previous match was (or at the section the source recorded, for Moon+).
 */
export async function locateHighlights(
  sections: LocatableSection[],
  highlights: HighlightToLocate[],
  cfi: CfiModule,
): Promise<LocatedHighlight[]> {
  const cache = new Map<number, SectionText | null>();
  const getSection = async (index: number): Promise<SectionText | null> => {
    if (cache.has(index)) return cache.get(index) ?? null;
    let section: SectionText | null = null;
    const item = sections[index];
    if (item?.createDocument) {
      try {
        section = indexSection(await item.createDocument(), item.cfi || cfi.fake.fromIndex(index));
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
    let found: string | null = null;
    let sectionIndex = -1;
    for (const index of searchOrder(highlight.sectionIndex ?? lastFound, sections.length)) {
      const section = await getSection(index);
      if (!section) continue;
      const hint = index === highlight.sectionIndex ? (highlight.offsetHint ?? 0) : 0;
      const span = findHighlightSpan(section.raw, highlight.text, hint, section.normalized);
      if (!span) continue;
      found = cfiForSpan(section, span.start, span.end, cfi);
      if (found) {
        sectionIndex = index;
        lastFound = index;
        break;
      }
    }
    located.push({ cfi: found, sectionIndex });
  }
  return located;
}

/** locateHighlights plus the chapter title of each match, from the book's TOC. */
export async function locateHighlightsInBook(
  book: LocatableBook,
  highlights: HighlightToLocate[],
  cfi: CfiModule,
): Promise<LocatedHighlight[]> {
  const sections = book.sections ?? [];
  if (sections.length === 0) return highlights.map(() => ({ cfi: null, sectionIndex: -1 }));

  const chapterTitleBySection = new Map<number, string>();
  const refs = sections.map((section) => ({
    href: section.href ?? (typeof section.id === "string" ? section.id : undefined),
  }));
  for (const group of buildChapterSectionGroups(refs, book.toc ?? [])) {
    if (/^Section\s+\d+$/i.test(group.title)) continue;
    for (const i of group.sectionIndices) chapterTitleBySection.set(i, group.title);
  }

  const located = await locateHighlights(sections, highlights, cfi);
  return located.map((item) => ({
    ...item,
    chapterTitle: chapterTitleBySection.get(item.sectionIndex),
  }));
}

/** Expose the locator on a global, for the mobile reader WebView bundle. */
export function installHighlightLocator(target: Record<string, unknown>): void {
  target.ReadAnyHighlightLocator = { locateHighlightsInBook };
}
