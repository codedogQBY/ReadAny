/**
 * Import highlights exported from other reading apps (Moon+ Reader, Kindle,
 * Boox NeoReader, Readwise) into books that are already in the library.
 *
 * Exports carry the highlighted text but no EPUB CFI (Moon+ adds a section
 * index and an offset). For each highlight we open the matching library book
 * with foliate-js, look for the text in its sections, build a DOM Range over
 * the match and turn it into a CFI the same way the reader does for a live
 * selection. Nothing is changed in the book file or in existing highlights:
 * highlights that are already present are skipped.
 */
import { DocumentLoader, type SectionItem } from "@/lib/reader/document-loader";
import { resolveDesktopDataPath } from "@/lib/storage/desktop-library-root";
import { useAnnotationStore } from "@/stores/annotation-store";
import { useLibraryStore } from "@/stores/library-store";
import { getHighlights, insertHighlight } from "@readany/core/db";
import {
  type ExternalBook,
  type ExternalHighlight,
  HIGHLIGHT_EXPORT_EXTENSIONS,
  findBestBookMatch,
  normalizeForMatch,
  parseHighlightExport,
} from "@readany/core/import/highlights";
import { buildChapterSectionGroups } from "@readany/core/rag";
import type { Book, Highlight } from "@readany/core/types";
import { eventBus } from "@readany/core/utils/event-bus";
import type { TFunction } from "i18next";
import { locateHighlights } from "./highlight-dom";

export interface BookImportResult {
  imported: number;
  duplicates: number;
  notFound: number;
}

export interface HighlightImportSummary extends BookImportResult {
  /** books in the library that received at least one highlight */
  booksUpdated: number;
  /** files that are not a supported export */
  unreadableFiles: string[];
  /** exported books with no matching book in the library */
  missingBooks: string[];
  /** matched books whose file is not on this device, or is a PDF */
  unavailableBooks: string[];
}

export async function importHighlightsIntoBook(
  book: Book,
  highlights: ExternalHighlight[],
): Promise<BookImportResult> {
  const result: BookImportResult = { imported: 0, duplicates: 0, notFound: 0 };

  const existing = await getHighlights(book.id);
  const existingCfis = new Set(existing.map((h) => h.cfi));
  const existingTexts = new Set(existing.map((h) => normalizeForMatch(h.text)));
  const pending = highlights.filter((h) => {
    const duplicate = existingTexts.has(normalizeForMatch(h.text));
    if (duplicate) result.duplicates++;
    return !duplicate;
  });
  if (pending.length === 0) return result;

  const { readFile } = await import("@tauri-apps/plugin-fs");
  const resolvedPath = await resolveDesktopDataPath(book.filePath);
  const bytes = await readFile(resolvedPath);
  const fileName = resolvedPath.split(/[\\/]/).pop() || "book";
  const { book: doc } = await new DocumentLoader(new File([new Blob([bytes])], fileName)).open();
  const sections: SectionItem[] = doc.sections ?? [];
  if (sections.length === 0) {
    result.notFound += pending.length;
    return result;
  }

  const chapterTitleBySection = new Map<number, string>();
  for (const group of buildChapterSectionGroups(sections, doc.toc ?? [])) {
    if (/^Section\s+\d+$/i.test(group.title)) continue;
    for (const i of group.sectionIndices) chapterTitleBySection.set(i, group.title);
  }

  const toInsert: Highlight[] = [];
  for (const { highlight, cfi, sectionIndex } of await locateHighlights(sections, pending)) {
    if (!cfi) {
      result.notFound++;
      continue;
    }
    if (existingCfis.has(cfi)) {
      result.duplicates++;
      continue;
    }
    existingCfis.add(cfi);
    const now = Date.now();
    toInsert.push({
      id: crypto.randomUUID(),
      bookId: book.id,
      cfi,
      text: highlight.text,
      color: highlight.color ?? "yellow",
      note: highlight.note || undefined,
      chapterTitle: chapterTitleBySection.get(sectionIndex),
      createdAt: highlight.createdAt ?? now,
      updatedAt: now,
    });
  }

  // Written straight to the database: the annotation store's `highlights`
  // belongs to whichever book is open in the reader, which may be another one.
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

/** Parse export files, match their books to the library and import into each. */
export async function importHighlightFiles(paths: string[]): Promise<HighlightImportSummary> {
  const summary: HighlightImportSummary = {
    imported: 0,
    duplicates: 0,
    notFound: 0,
    booksUpdated: 0,
    unreadableFiles: [],
    missingBooks: [],
    unavailableBooks: [],
  };

  const { readTextFile } = await import("@tauri-apps/plugin-fs");
  const exported: ExternalBook[] = [];
  for (const path of paths) {
    const name = path.split(/[\\/]/).pop() || path;
    try {
      const parsed = parseHighlightExport(name, await readTextFile(path));
      if (parsed && parsed.books.length > 0) exported.push(...parsed.books);
      else summary.unreadableFiles.push(name);
    } catch (err) {
      console.error(`[HighlightImport] Failed to read ${name}:`, err);
      summary.unreadableFiles.push(name);
    }
  }

  const library = useLibraryStore.getState().books.filter((book) => !book.deletedAt);
  const candidates = library.map((book) => ({
    id: book.id,
    title: book.meta.title,
    author: book.meta.author,
    book,
  }));

  const perBook = new Map<string, { book: Book; highlights: ExternalHighlight[] }>();
  for (const external of exported) {
    const match = findBestBookMatch(external, candidates);
    if (!match) {
      summary.missingBooks.push(external.title);
      continue;
    }
    const entry = perBook.get(match.id) ?? { book: match.book, highlights: [] };
    entry.highlights.push(...external.highlights);
    perBook.set(match.id, entry);
  }

  for (const { book, highlights } of perBook.values()) {
    if (book.syncStatus !== "local" || book.format === "pdf") {
      summary.unavailableBooks.push(book.meta.title);
      continue;
    }
    try {
      const result = await importHighlightsIntoBook(book, highlights);
      summary.imported += result.imported;
      summary.duplicates += result.duplicates;
      summary.notFound += result.notFound;
      if (result.imported > 0) summary.booksUpdated++;
    } catch (err) {
      console.error(`[HighlightImport] Failed to import into "${book.meta.title}":`, err);
      summary.notFound += highlights.length;
    }
  }

  if (summary.imported > 0) {
    const store = useAnnotationStore.getState();
    await Promise.all([store.loadAllHighlightsWithBooks(), store.loadStats()]);
  }
  return summary;
}

/** File picker + import + result toast, for the library's Import menu. */
export async function pickAndImportHighlights(t: TFunction): Promise<void> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { toast } = await import("sonner");
  const picked = await open({
    multiple: true,
    filters: [{ name: "Highlights", extensions: HIGHLIGHT_EXPORT_EXTENSIONS }],
  });
  const paths = picked ? (Array.isArray(picked) ? picked : [picked]) : [];
  if (paths.length === 0) return;

  const toastId = toast.loading(t("library.highlightImportRunning", "正在导入高亮…"));
  try {
    const summary = await importHighlightFiles(paths);
    const details: string[] = [];
    if (summary.duplicates > 0) {
      details.push(t("library.highlightImportDuplicates", { count: summary.duplicates }));
    }
    if (summary.notFound > 0) {
      details.push(t("library.highlightImportNotFound", { count: summary.notFound }));
    }
    if (summary.missingBooks.length > 0) {
      details.push(
        t("library.highlightImportMissingBooks", {
          count: summary.missingBooks.length,
          titles: summary.missingBooks.slice(0, 3).join(", "),
        }),
      );
    }
    if (summary.unavailableBooks.length > 0) {
      details.push(
        t("library.highlightImportUnavailable", {
          count: summary.unavailableBooks.length,
          titles: summary.unavailableBooks.slice(0, 3).join(", "),
        }),
      );
    }
    if (summary.unreadableFiles.length > 0) {
      details.push(
        t("library.highlightImportUnreadable", {
          count: summary.unreadableFiles.length,
          names: summary.unreadableFiles.slice(0, 3).join(", "),
        }),
      );
    }
    const title = t("library.highlightImportDone", {
      count: summary.imported,
      books: summary.booksUpdated,
    });
    const show = summary.imported > 0 ? toast.success : toast.warning;
    show(title, { id: toastId, description: details.join("\n") || undefined, duration: 8000 });
  } catch (err) {
    console.error("[HighlightImport] Import failed:", err);
    toast.error(t("library.highlightImportFailed", "导入高亮失败"), { id: toastId });
  }
}
