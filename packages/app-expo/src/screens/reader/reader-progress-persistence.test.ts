import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("mobile reader progress persistence", () => {
  it("cancels pending throttled saves and updates the library store on unmount", () => {
    const source = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");
    const cleanupStart = source.indexOf("// Save progress immediately on unmount");
    const cleanupEnd = source.indexOf("// When WebView is ready", cleanupStart);
    expect(cleanupStart).toBeGreaterThan(-1);
    expect(cleanupEnd).toBeGreaterThan(cleanupStart);

    const cleanup = source.slice(cleanupStart, cleanupEnd);
    expect(cleanup).toContain("throttledSaveProgress.cancel()");
    expect(cleanup).toMatch(/useLibraryStore\s*\.getState\(\)\s*\.updateBook\(bookId/);
  });

  it("keeps the progress ref in sync for the latest relocate event", () => {
    const source = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");
    const relocateStart = source.indexOf("onRelocate: (detail");
    const relocate = source.slice(relocateStart, relocateStart + 3000);

    expect(relocate).toContain("progressRef.current = detail.fraction");
  });

  it("flushes pending progress when the app leaves the foreground", () => {
    const source = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");
    const listenerStart = source.indexOf('AppState.addEventListener("change"');
    const listener = source.slice(listenerStart, listenerStart + 500);

    expect(listener).toContain("throttledSaveProgress.flush()");
  });
});
