import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("chapter translation CFI stability", () => {
  it("lets foliate view filter/mapping hooks keep CFIs in original DOM coordinates", () => {
    const viewSource = readSource("packages/foliate-js/view.js");
    const epubSource = readSource("packages/foliate-js/epub.js");

    expect(viewSource).toContain("this.cfiFilter");
    expect(viewSource).toContain("this.cfiRangeMapper");
    expect(viewSource).toContain("this.cfiAnchorMapper");
    expect(viewSource).toContain("CFI.fromRange(mappedRange, this.cfiFilter)");
    expect(viewSource).toMatch(/resolveCFI\(cfi\)[\s\S]*this\.book\.resolveCFI\(cfi, filter\)/);
    expect(viewSource).toContain("CFI.toRange(doc, parts, filter)");
    expect(epubSource).toMatch(
      /resolveCFI\(cfi, filter\)[\s\S]*CFI\.toRange\(doc, parts, filter\)/,
    );
    expect(epubSource).toMatch(/resolveCFI\(cfi, filter\) \{[\s\S]*resolveCFI\(cfi, filter\)/);
  });

  it("installs translation DOM hooks on the reader view and maps solo anchors", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");

    expect(template).toContain("el.cfiFilter =");
    expect(template).toContain("el.cfiRangeMapper =");
    expect(template).toContain("el.cfiAnchorMapper =");
    expect(template).toContain("readany-translation");
    expect(template).toContain("mapTranslationRangeToOriginal");
    expect(template).toContain("mapOriginalRangeToTranslation");
    expect(template).toMatch(
      /!visibility\.originalVisible[\s\S]*mapOriginalRangeToTranslation\(restoreRange\)/,
    );
  });
});
