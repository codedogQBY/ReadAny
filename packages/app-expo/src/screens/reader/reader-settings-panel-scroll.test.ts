import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("reader settings panel scrolling", () => {
  it("constrains the settings ScrollView with the shared sheet scroll style", () => {
    const source = readSource("packages/app-expo/src/screens/reader/ReaderSettingsPanel.tsx");
    const scrollView = source.match(/<ScrollView[^>]*>/);

    expect(scrollView?.[0]).toContain("style={s.sheetScroll}");
  });

  it("defines the shared sheet scroll style with a bounded maxHeight", () => {
    const source = readSource("packages/app-expo/src/screens/reader/styles/reader-sheet-styles.ts");

    expect(source).toMatch(/sheetScroll:\s*\{\s*maxHeight:/);
  });
});
