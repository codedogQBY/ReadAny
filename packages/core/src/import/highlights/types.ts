import type { HighlightColor } from "../../types";

/** Apps whose highlight exports we can read. */
export type HighlightSource =
  | "moonreader"
  | "kindle-clippings"
  | "kindle-notebook"
  | "boox"
  | "readwise";

export interface ExternalHighlight {
  text: string;
  note?: string;
  color?: HighlightColor;
  /** ms since epoch */
  createdAt?: number;
  /** Spine index when the source records it (Moon+ Reader). */
  sectionIndex?: number;
  /** Source-specific character offset inside the section; only used to break ties. */
  offsetHint?: number;
}

export interface ExternalBook {
  title: string;
  author?: string;
  highlights: ExternalHighlight[];
}

export interface ParsedHighlightExport {
  source: HighlightSource;
  books: ExternalBook[];
}

/** Collect highlights into one ExternalBook per title + author, keeping file order. */
export class BookCollector {
  private readonly books = new Map<string, ExternalBook>();

  add(title: string, author: string | undefined, highlight: ExternalHighlight): void {
    const cleanTitle = title.trim();
    if (!cleanTitle || !highlight.text.trim()) return;
    const cleanAuthor = author?.trim() || undefined;
    const key = `${cleanTitle}\u0000${cleanAuthor ?? ""}`;
    let book = this.books.get(key);
    if (!book) {
      book = { title: cleanTitle, author: cleanAuthor, highlights: [] };
      this.books.set(key, book);
    }
    book.highlights.push(highlight);
  }

  result(): ExternalBook[] {
    return [...this.books.values()].filter((book) => book.highlights.length > 0);
  }
}

const EARLIEST = Date.UTC(2000, 0, 1);

function plausible(ms: number): number | undefined {
  return Number.isFinite(ms) && ms >= EARLIEST && ms <= Date.now() + 86_400_000 ? ms : undefined;
}

/** Parse a date string leniently; undefined when it can't be read or is implausible. */
export function parseLooseDate(value: string | undefined): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const direct = plausible(Date.parse(trimmed));
  if (direct !== undefined) return direct;
  // "Added on Tuesday, November 10, 2020 9:38:42 PM" -> text after the weekday
  const comma = trimmed.indexOf(",");
  return comma > 0 ? plausible(Date.parse(trimmed.slice(comma + 1).trim())) : undefined;
}
