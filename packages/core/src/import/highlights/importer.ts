/**
 * Shared import flow for highlight exports, used by the desktop and mobile
 * apps. Platforms supply the file contents and a `locate` callback (which
 * opens the book and runs locateHighlightsInBook wherever a DOM is
 * available); everything else (parsing, matching books, skipping
 * duplicates, saving) happens here, the same way on every platform.
 *
 * Nothing existing is modified: highlights already in the book (same text or
 * same position) are skipped, and new ones are inserted through the regular
 * insertHighlight path, so sync picks them up like any other highlight.
 */

import { getHighlights, insertHighlight } from "../../db/database";
import type { Book, Highlight } from "../../types";
import { eventBus } from "../../utils/event-bus";
import { generateId } from "../../utils/generate-id";
import { findBestBookMatch } from "./book-match";
import { parseHighlightExport } from "./detect";
import type { HighlightToLocate, LocatedHighlight } from "./locate";
import { normalizeForMatch } from "./text-match";
import type { ExternalHighlight } from "./types";

export interface HighlightImportFile {
  name: string;
  content: string;
}

export interface HighlightImportSummary {
  imported: number;
  /** already in ReadAny (same text or same position) */
  duplicates: number;
  /** text could not be found in the matched book */
  notFound: number;
  /** library books that received at least one highlight */
  booksUpdated: number;
  /** files that aren't a supported export */
  unreadableFiles: string[];
  /** exported books with no matching library book */
  missingBooks: string[];
  /** matched books that aren't on this device, or are PDFs */
  unavailableBooks: string[];
}

/**
 * Open `book` and locate `highlights` in it, returning one result per
 * highlight in the same order. Return null when the book can't be opened on
 * this device.
 */
export type HighlightLocator = (
  book: Book,
  highlights: HighlightToLocate[],
) => Promise<LocatedHighlight[] | null>;

export async function importHighlightExports(
  files: HighlightImportFile[],
  library: Book[],
  locate: HighlightLocator,
): Promise<HighlightImportSummary> {
  const summary: HighlightImportSummary = {
    imported: 0,
    duplicates: 0,
    notFound: 0,
    booksUpdated: 0,
    unreadableFiles: [],
    missingBooks: [],
    unavailableBooks: [],
  };

  const candidates = library
    .filter((book) => !book.deletedAt)
    .map((book) => ({ id: book.id, title: book.meta.title, author: book.meta.author, book }));

  const perBook = new Map<string, { book: Book; highlights: ExternalHighlight[] }>();
  for (const file of files) {
    const parsed = parseHighlightExport(file.name, file.content);
    if (!parsed || parsed.books.length === 0) {
      summary.unreadableFiles.push(file.name);
      continue;
    }
    for (const exported of parsed.books) {
      const match = findBestBookMatch(exported, candidates);
      if (!match) {
        if (!summary.missingBooks.includes(exported.title))
          summary.missingBooks.push(exported.title);
        continue;
      }
      const entry = perBook.get(match.id) ?? { book: match.book, highlights: [] };
      entry.highlights.push(...exported.highlights);
      perBook.set(match.id, entry);
    }
  }

  for (const { book, highlights } of perBook.values()) {
    if (book.syncStatus !== "local" || book.format === "pdf") {
      summary.unavailableBooks.push(book.meta.title);
      continue;
    }
    try {
      const result = await importIntoBook(book, highlights, locate);
      if (!result) {
        summary.unavailableBooks.push(book.meta.title);
        continue;
      }
      summary.imported += result.imported;
      summary.duplicates += result.duplicates;
      summary.notFound += result.notFound;
      if (result.imported > 0) summary.booksUpdated++;
    } catch (err) {
      console.error(`[HighlightImport] Failed to import into "${book.meta.title}":`, err);
      summary.notFound += highlights.length;
    }
  }

  return summary;
}

async function importIntoBook(
  book: Book,
  highlights: ExternalHighlight[],
  locate: HighlightLocator,
): Promise<{ imported: number; duplicates: number; notFound: number } | null> {
  const result = { imported: 0, duplicates: 0, notFound: 0 };

  const existing = await getHighlights(book.id);
  const existingCfis = new Set(existing.map((h) => h.cfi));
  const seenTexts = new Set(existing.map((h) => normalizeForMatch(h.text)));
  const pending: ExternalHighlight[] = [];
  for (const highlight of highlights) {
    const key = normalizeForMatch(highlight.text);
    if (seenTexts.has(key)) {
      result.duplicates++;
      continue;
    }
    seenTexts.add(key);
    pending.push(highlight);
  }
  if (pending.length === 0) return result;

  const located = await locate(
    book,
    pending.map(({ text, sectionIndex, offsetHint }) => ({ text, sectionIndex, offsetHint })),
  );
  if (!located) return null;

  const toInsert: Highlight[] = [];
  pending.forEach((highlight, i) => {
    const match = located[i];
    if (!match?.cfi) {
      result.notFound++;
      return;
    }
    if (existingCfis.has(match.cfi)) {
      result.duplicates++;
      return;
    }
    existingCfis.add(match.cfi);
    const now = Date.now();
    toInsert.push({
      id: generateId(),
      bookId: book.id,
      cfi: match.cfi,
      text: highlight.text,
      color: highlight.color ?? "yellow",
      note: highlight.note || undefined,
      chapterTitle: match.chapterTitle || undefined,
      createdAt: highlight.createdAt ?? now,
      updatedAt: now,
    });
  });

  for (const highlight of toInsert) {
    try {
      await insertHighlight(highlight);
      result.imported++;
      eventBus.emit("annotation:added", {
        bookId: highlight.bookId,
        annotationId: highlight.id,
        type: "highlight",
      });
    } catch (err) {
      result.notFound++;
      console.error("[HighlightImport] Failed to save highlight:", err);
    }
  }
  return result;
}

export interface ImportMessage {
  key: string;
  params?: Record<string, unknown>;
}

/** i18n keys (library.*) describing a summary, for a toast or alert. */
export function describeHighlightImport(summary: HighlightImportSummary): {
  title: ImportMessage;
  details: ImportMessage[];
} {
  const details: ImportMessage[] = [];
  const list = (items: string[]) => items.slice(0, 3).join(", ") + (items.length > 3 ? "…" : "");
  if (summary.duplicates > 0) {
    details.push({
      key: "library.highlightImportDuplicates",
      params: { count: summary.duplicates },
    });
  }
  if (summary.notFound > 0) {
    details.push({ key: "library.highlightImportNotFound", params: { count: summary.notFound } });
  }
  if (summary.missingBooks.length > 0) {
    details.push({
      key: "library.highlightImportMissingBooks",
      params: { count: summary.missingBooks.length, titles: list(summary.missingBooks) },
    });
  }
  if (summary.unavailableBooks.length > 0) {
    details.push({
      key: "library.highlightImportUnavailable",
      params: { count: summary.unavailableBooks.length, titles: list(summary.unavailableBooks) },
    });
  }
  if (summary.unreadableFiles.length > 0) {
    details.push({
      key: "library.highlightImportUnreadable",
      params: { count: summary.unreadableFiles.length, names: list(summary.unreadableFiles) },
    });
  }
  return {
    title: {
      key: "library.highlightImportDone",
      params: { count: summary.imported, books: summary.booksUpdated },
    },
    details,
  };
}
