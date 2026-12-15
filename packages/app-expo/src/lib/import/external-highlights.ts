/**
 * Mobile entry point for importing highlights from other reading apps
 * (Moon+ Reader, Kindle, Boox NeoReader, Readwise). Parsing, book matching,
 * duplicate checks and saving are shared with desktop in
 * @readany/core/import/highlights. React Native has no DOM, so finding the
 * highlights inside a book runs in the hidden reader WebView (the same one
 * used for chapter extraction), using the same shared locator code.
 */
import type { ExtractorRef } from "@/components/rag/ExtractorWebView";
import { inspectMobileBookForVectorize } from "@/lib/rag/auto-vectorize-book";
import { useAnnotationStore } from "@/stores/annotation-store";
import { useLibraryStore } from "@/stores/library-store";
import {
  type HighlightImportFile,
  type HighlightImportSummary,
  type HighlightLocator,
  importHighlightExports,
} from "@readany/core/import/highlights";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";

/** MIME types for the picker; exports often come as text/plain or octet-stream. */
const PICKER_TYPES = [
  "text/plain",
  "text/html",
  "text/csv",
  "text/comma-separated-values",
  "application/octet-stream",
];

/**
 * Let the user pick export files and import them. Returns null when the
 * picker was cancelled.
 */
export async function pickAndImportHighlights(
  extractor: ExtractorRef | null,
): Promise<HighlightImportSummary | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: PICKER_TYPES,
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (picked.canceled || !picked.assets || picked.assets.length === 0) return null;

  const files: HighlightImportFile[] = [];
  for (const asset of picked.assets) {
    try {
      files.push({ name: asset.name, content: await FileSystem.readAsStringAsync(asset.uri) });
    } catch (err) {
      console.error(`[HighlightImport] Failed to read ${asset.name}:`, err);
      files.push({ name: asset.name, content: "" });
    }
  }

  const locate: HighlightLocator = async (book, highlights) => {
    if (!extractor) throw new Error("Extractor WebView not ready");
    const info = await inspectMobileBookForVectorize(book);
    if (!info.canVectorize || !info.mimeType || info.mimeType === "application/pdf") return null;
    const base64 = await FileSystem.readAsStringAsync(info.absPath, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return extractor.locateHighlights(base64, info.mimeType, highlights);
  };

  const summary = await importHighlightExports(files, useLibraryStore.getState().books, locate);
  if (summary.imported > 0) {
    const store = useAnnotationStore.getState();
    await Promise.all([store.loadAllHighlightsWithBooks(), store.loadStats()]);
  }
  return summary;
}
