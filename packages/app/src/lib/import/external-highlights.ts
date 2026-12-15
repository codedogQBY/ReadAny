/**
 * Desktop entry point for importing highlights from other reading apps
 * (Moon+ Reader, Kindle, Boox NeoReader, Readwise). Parsing, book matching,
 * duplicate checks and saving are shared with mobile in
 * @readany/core/import/highlights; this file only reads the files, opens
 * books with foliate-js and reports the result.
 */
import { DocumentLoader } from "@/lib/reader/document-loader";
import { resolveDesktopDataPath } from "@/lib/storage/desktop-library-root";
import { useAnnotationStore } from "@/stores/annotation-store";
import { useLibraryStore } from "@/stores/library-store";
import {
  HIGHLIGHT_EXPORT_EXTENSIONS,
  type HighlightImportFile,
  type HighlightLocator,
  describeHighlightImport,
  importHighlightExports,
  locateHighlightsInBook,
} from "@readany/core/import/highlights";
import * as CFI from "foliate-js/epubcfi.js";
import type { TFunction } from "i18next";

const locateOnDesktop: HighlightLocator = async (book, highlights) => {
  const { readFile } = await import("@tauri-apps/plugin-fs");
  const path = await resolveDesktopDataPath(book.filePath);
  const bytes = await readFile(path);
  const fileName = path.split(/[\\/]/).pop() || "book";
  const { book: doc, format } = await new DocumentLoader(
    new File([new Blob([bytes])], fileName),
  ).open();
  if (format === "PDF") return null;
  return locateHighlightsInBook(doc, highlights, CFI);
};

/** File picker + import + result toast, for the library's Import menu. */
export async function pickAndImportHighlights(t: TFunction): Promise<void> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { readTextFile } = await import("@tauri-apps/plugin-fs");
  const { toast } = await import("sonner");

  const picked = await open({
    multiple: true,
    filters: [{ name: "Highlights", extensions: HIGHLIGHT_EXPORT_EXTENSIONS }],
  });
  const paths = picked ? (Array.isArray(picked) ? picked : [picked]) : [];
  if (paths.length === 0) return;

  const toastId = toast.loading(t("library.highlightImportRunning", "正在导入高亮…"));
  try {
    const files: HighlightImportFile[] = [];
    for (const path of paths) {
      const name = path.split(/[\\/]/).pop() || path;
      try {
        files.push({ name, content: await readTextFile(path) });
      } catch (err) {
        console.error(`[HighlightImport] Failed to read ${name}:`, err);
        files.push({ name, content: "" });
      }
    }

    const summary = await importHighlightExports(
      files,
      useLibraryStore.getState().books,
      locateOnDesktop,
    );
    if (summary.imported > 0) {
      const store = useAnnotationStore.getState();
      await Promise.all([store.loadAllHighlightsWithBooks(), store.loadStats()]);
    }

    const { title, details } = describeHighlightImport(summary);
    const show = summary.imported > 0 ? toast.success : toast.warning;
    show(t(title.key, title.params), {
      id: toastId,
      description: details.map((d) => t(d.key, d.params)).join("\n") || undefined,
      duration: 8000,
    });
  } catch (err) {
    console.error("[HighlightImport] Import failed:", err);
    toast.error(t("library.highlightImportFailed", "导入高亮失败"), { id: toastId });
  }
}
