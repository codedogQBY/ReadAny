import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const readerView = readFileSync(
  resolve(repositoryRoot, "packages/app/src/components/reader/ReaderView.tsx"),
  "utf8",
);
const searchNavigation = readFileSync(
  resolve(repositoryRoot, "packages/app/src/components/reader/search-navigation.ts"),
  "utf8",
);

describe("desktop reader search position restore", () => {
  it("captures the pre-search CFI before the search bar opens or navigates", () => {
    expect(readerView).toMatch(/searchStartCfiRef/);
    expect(readerView).toMatch(
      /handleToggleSearch[\s\S]*?searchStartCfiRef\.current\s*=\s*readerTab\?\.currentCfi[\s\S]*?setShowSearch\(true\)/,
    );
  });

  it("restores the pre-search CFI when the search bar closes", () => {
    expect(readerView).toMatch(/const handleCloseSearch\s*=/);
    expect(readerView).toMatch(/navigateToCfi\(restoreCfi,\s*\{\s*recordHistory:\s*false\s*\}\)/);
    expect(readerView).toMatch(/<SearchBar[\s\S]*?onClose=\{handleCloseSearch\}/);
  });

  it("keeps the search bar out of layout flow so opening/closing it does not reflow pagination", () => {
    expect(readerView).toMatch(/<div className="absolute inset-x-0 top-0 z-\[110\]">\s*<SearchBar/);
  });

  it("uses the same restore path when search is toggled off from the toolbar", () => {
    expect(readerView).toMatch(/if\s*\(showSearch\)\s*\{?\s*handleCloseSearch\(\)/);
  });

  it("ignores late search generator results after the search is closed or replaced", () => {
    expect(readerView).toMatch(/\+\+searchSessionRef\.current/);
    expect(readerView).toMatch(/const session = \+\+searchSessionRef\.current/);
    expect(readerView).toMatch(/if \(searchSessionRef\.current !== session\) return;/);
  });

  it("retires the active search generator before starting another search or clearing leftovers", () => {
    expect(readerView).toMatch(
      /searchGeneratorRef\.current = null;[\s\S]*?retireSearchSession\(session, generator\)/,
    );
    expect(readerView).toMatch(/await retireSearchSession\(session, previousGenerator\)/);
    expect(searchNavigation).toMatch(
      /retireSearchGenerator\([\s\S]*?generator\.return\(undefined\)[\s\S]*?if \(isCurrent\(\)\) clearSearch\(\)/,
    );
  });

  it("restores unconditionally even when a result goTo is still in flight", () => {
    expect(readerView).not.toMatch(/restoreCfi\s*!==\s*readerTab\?\.currentCfi/);
    expect(readerView).toMatch(
      /if \(restoreCfi\) \{\s*void navigateToCfi\(restoreCfi, \{ recordHistory: false \}\);/,
    );
  });

  it("serializes goToCFI calls so a late result navigation cannot overwrite the close restore", () => {
    expect(readerView).toMatch(/createNavigationQueue\(\)/);
    expect(readerView).toMatch(/queue\.enqueue\(\(\) => foliateRef\.current\?\.goToCFI\(cfi\)\)/);
  });
});
