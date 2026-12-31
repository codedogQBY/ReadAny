import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const readerView = readFileSync(
  resolve(repositoryRoot, "packages/app/src/components/reader/ReaderView.tsx"),
  "utf8",
);

describe("desktop reader search position restore", () => {
  it("captures the pre-search CFI before the first search navigation", () => {
    expect(readerView).toMatch(/searchStartCfiRef/);
    expect(readerView).toMatch(/searchStartCfiRef\.current\s*=\s*readerTab\?\.currentCfi/);
  });

  it("restores the pre-search CFI when the search bar closes", () => {
    expect(readerView).toMatch(/const handleCloseSearch\s*=/);
    expect(readerView).toMatch(/navigateToCfi\(restoreCfi,\s*\{\s*recordHistory:\s*false\s*\}\)/);
    expect(readerView).toMatch(/<SearchBar[\s\S]*?onClose=\{handleCloseSearch\}/);
  });

  it("uses the same restore path when search is toggled off from the toolbar", () => {
    expect(readerView).toMatch(/if\s*\(showSearch\)\s*\{?\s*handleCloseSearch\(\)/);
  });
});
