import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("mobile reader WebView recovery", () => {
  it("remounts the WebView and restores the loading state after content process termination", () => {
    const source = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");
    const handlerStart = source.indexOf("onContentProcessDidTerminate={() => {");
    expect(handlerStart).toBeGreaterThan(-1);

    const handler = source.slice(handlerStart, handlerStart + 700);
    expect(handler).toContain("setWebViewReady(false)");
    expect(handler).toContain("setLoading(true)");
    expect(handler).toContain("setReaderWebViewKey((key) => key + 1)");

    const webviewStart = source.indexOf("<WebView");
    const webview = source.slice(webviewStart, webviewStart + 600);
    expect(webview).toContain("key={readerWebViewKey}");
  });

  it("restores the latest in-memory CFI when reopening the book after recovery", () => {
    const source = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");
    expect(source).toContain(
      'const sessionCfi = lastCfiBookIdRef.current === bookId ? lastCfiRef.current : "";',
    );
    expect(source).toContain("const lastLocation = sessionCfi || book.currentCfi || undefined;");
  });

  it("scopes the remembered CFI to the current book when the Reader is reused", () => {
    const source = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");
    expect(source).toContain("lastCfiBookIdRef.current = bookId;");
    expect(source).toContain(
      'const lastCfi = lastCfiBookIdRef.current === bookId ? lastCfiRef.current : "";',
    );
  });
});
