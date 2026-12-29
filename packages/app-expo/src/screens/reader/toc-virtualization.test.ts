import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TOCItem } from "@readany/core/types";
import { describe, expect, it } from "vitest";
import { findTopLevelTocIndex } from "./toc-utils";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("reader TOC virtualization", () => {
  it("finds the top-level TOC entry containing the current chapter", () => {
    const toc = [
      { id: "1", title: "Chapter 1", href: "c1" },
      {
        id: "2",
        title: "Volume 2",
        href: "v2",
        subitems: [
          { id: "2-1", title: "Chapter 2.1", href: "c2-1" },
          { id: "2-2", title: "Chapter 2.2", href: "c2-2" },
        ],
      },
      { id: "3", title: "Chapter 3", href: "c3" },
    ] as TOCItem[];

    expect(findTopLevelTocIndex(toc, "Chapter 1")).toBe(0);
    expect(findTopLevelTocIndex(toc, "Chapter 2.2")).toBe(1);
    expect(findTopLevelTocIndex(toc, "Chapter 3")).toBe(2);
    expect(findTopLevelTocIndex(toc, "Missing")).toBe(-1);
    expect(findTopLevelTocIndex(toc, "")).toBe(-1);
  });

  it("renders the TOC through a virtualized FlatList instead of mapping every chapter", () => {
    const source = readSource("packages/app-expo/src/screens/reader/ReaderTOCPanel.tsx");

    expect(source).toMatch(/import[\s\S]*\bFlatList\b[\s\S]*from "react-native"/);
    expect(source).toContain("<FlatList");
    expect(source).not.toMatch(/toc\.map\(/);
    expect(source).toContain("scrollToIndex");
    expect(source).toContain("findTopLevelTocIndex");
    expect(source).toContain("onScrollToIndexFailed");
    expect(source).toMatch(/windowSize=\{/);
  });
});
