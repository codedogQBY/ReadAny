import type { HighlightToLocate, LocatedHighlight } from "@readany/core/import/highlights";
import type { ChapterData } from "@readany/core/rag";
import { Asset } from "expo-asset";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

const READER_HTML_ASSET = Asset.fromModule(require("../../../assets/reader/reader.html"));
const EXTRACTION_TIMEOUT_MS = 45_000;
const LOCATE_TIMEOUT_MS = 120_000;

const EXTRACTOR_EXTENSIONS_BY_MIME: Record<string, string> = {
  "application/epub+zip": "epub",
  "application/pdf": "pdf",
  "application/x-mobipocket-ebook": "mobi",
  "application/vnd.amazon.ebook": "azw3",
  "application/vnd.comicbook+zip": "cbz",
  "application/x-fictionbook+xml": "fb2",
  "application/x-zip-compressed-fb2": "fbz",
  "text/plain": "txt",
};

function getExtractorFileName(mimeType: string) {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() || "application/epub+zip";
  return `book.${EXTRACTOR_EXTENSIONS_BY_MIME[normalized] || "epub"}`;
}

function isPDFMimeType(mimeType: string) {
  return mimeType.split(";")[0]?.trim().toLowerCase() === "application/pdf";
}

export interface ExtractorRef {
  extractChapters: (base64BookData: string, mimeType?: string) => Promise<ChapterData[]>;
  /** Find imported highlights in a book (see @readany/core/import/highlights). */
  locateHighlights: (
    base64BookData: string,
    mimeType: string,
    highlights: HighlightToLocate[],
  ) => Promise<LocatedHighlight[]>;
}

interface PendingLocate {
  resolve: (results: LocatedHighlight[]) => void;
  reject: (err: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

interface PendingExtraction {
  resolve: (chapters: ChapterData[]) => void;
  reject: (err: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

export const ExtractorWebView = forwardRef<ExtractorRef>((_, ref) => {
  const webViewRef = useRef<WebView>(null);
  const [htmlUri, setHtmlUri] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // Pending extraction requests
  const pendingRequests = useRef<PendingExtraction[]>([]);
  // Pending highlight-locate requests, keyed by request id
  const pendingLocates = useRef(new Map<string, PendingLocate>());
  const nextLocateId = useRef(0);

  useEffect(() => {
    return () => {
      for (const pending of pendingRequests.current) {
        clearTimeout(pending.timeoutId);
        pending.reject(new Error("Extractor WebView unmounted"));
      }
      pendingRequests.current = [];
      for (const pending of pendingLocates.current.values()) {
        clearTimeout(pending.timeoutId);
        pending.reject(new Error("Extractor WebView unmounted"));
      }
      pendingLocates.current.clear();
    };
  }, []);

  useEffect(() => {
    const loadAsset = async () => {
      try {
        const asset = READER_HTML_ASSET;
        await asset.downloadAsync();
        const uri = asset.localUri || asset.uri;
        setHtmlUri(uri);
      } catch (err) {
        console.error("[ExtractorWebView] Failed to load HTML asset:", err);
      }
    };
    loadAsset();
  }, []);

  // biome-ignore lint/suspicious/noExplicitAny: Required for React Native WebView events
  const handleMessage = useCallback((event: any) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === "ready") {
        setReady(true);
      } else if (msg.type === "loaded") {
        // Trigger extraction once the book is fully loaded
        webViewRef.current?.injectJavaScript(`
          if (window.handleExtractChapters) {
             window.handleExtractChapters();
          } else {
             window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'chaptersExtracted', error: 'Extraction not supported' }));
          }
          true;
        `);
      } else if (msg.type === "chaptersExtracted") {
        const pending = pendingRequests.current.shift();
        if (!pending) return;

        clearTimeout(pending.timeoutId);
        if (msg.error) {
          pending.reject(new Error(msg.error));
        } else if (msg.chapters) {
          pending.resolve(msg.chapters);
        }
      } else if (msg.type === "highlightsLocated") {
        const pending = pendingLocates.current.get(msg.requestId);
        if (!pending) return;
        pendingLocates.current.delete(msg.requestId);
        clearTimeout(pending.timeoutId);
        if (msg.error) pending.reject(new Error(msg.error));
        else pending.resolve(msg.results ?? []);
      } else if (msg.type === "debug") {
        console.log("[ExtractorWebView]", msg.message);
      } else if (msg.type === "error") {
        console.error("[ExtractorWebView] WebView error:", msg.message);
        const pending = pendingRequests.current.shift();
        if (pending) {
          clearTimeout(pending.timeoutId);
          pending.reject(new Error(msg.message));
        }
      }
    } catch (err) {
      console.warn("[ExtractorWebView] Failed to parse message:", err);
    }
  }, []);

  useImperativeHandle(ref, () => ({
    extractChapters: (base64BookData: string, mimeType = "application/epub+zip") => {
      return new Promise<ChapterData[]>((resolve, reject) => {
        if (!ready || !webViewRef.current) {
          return reject(new Error("Extractor WebView not ready"));
        }

        const timeoutId = setTimeout(() => {
          const index = pendingRequests.current.findIndex((pending) => pending.reject === reject);
          if (index >= 0) pendingRequests.current.splice(index, 1);
          reject(new Error("Timed out extracting book content"));
        }, EXTRACTION_TIMEOUT_MS);

        pendingRequests.current.push({ resolve, reject, timeoutId });

        // Command the webview to open the book first.
        // It will reply with "loaded" when it finishes rendering.
        const cmd = {
          type: isPDFMimeType(mimeType) ? "extractBookChapters" : "openBook",
          base64: base64BookData,
          mimeType,
          fileName: getExtractorFileName(mimeType),
        };

        webViewRef.current.injectJavaScript(`
          window.postMessage(${JSON.stringify(JSON.stringify(cmd))}, "*");
          true;
        `);
      });
    },
    locateHighlights: (base64BookData, mimeType, highlights) => {
      return new Promise<LocatedHighlight[]>((resolve, reject) => {
        if (!ready || !webViewRef.current) {
          return reject(new Error("Extractor WebView not ready"));
        }

        const requestId = `locate-${++nextLocateId.current}`;
        const timeoutId = setTimeout(() => {
          pendingLocates.current.delete(requestId);
          reject(new Error("Timed out locating highlights"));
        }, LOCATE_TIMEOUT_MS);
        pendingLocates.current.set(requestId, { resolve, reject, timeoutId });

        const cmd = {
          type: "locateHighlights",
          requestId,
          base64: base64BookData,
          mimeType,
          fileName: getExtractorFileName(mimeType),
          highlights,
        };
        webViewRef.current.injectJavaScript(`
          window.postMessage(${JSON.stringify(JSON.stringify(cmd))}, "*");
          true;
        `);
      });
    },
  }));

  if (!htmlUri) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <WebView
        ref={webViewRef}
        source={{ uri: htmlUri }}
        style={{ width: 0, height: 0, opacity: 0 }}
        originWhitelist={["*"]}
        javaScriptEnabled
        domStorageEnabled
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        onMessage={handleMessage}
      />
    </View>
  );
});
