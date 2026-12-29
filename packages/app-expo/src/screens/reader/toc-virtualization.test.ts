import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TOCItem } from "@readany/core/types";
import { describe, expect, it } from "vitest";
import { findFlatTocIndex, findTocPath, flattenVisibleToc, getAncestorPaths } from "./toc-utils";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("reader TOC virtualization", () => {
  const toc = [
    { id: "1", title: "Chapter 1", href: "c1" },
    {
      id: "2",
      title: "Volume 2",
      href: "v2",
      subitems: [
        { id: "2-1", title: "Chapter 2.1", href: "c2-1" },
        {
          id: "2-2",
          title: "Part 2.2",
          subitems: [{ id: "2-2-1", title: "Chapter 2.2.1", href: "c2-2-1" }],
        },
      ],
    },
    { id: "3", title: "Chapter 3", href: "c3" },
  ] as TOCItem[];

  it("flattens only expanded rows and finds the exact nested current-chapter row", () => {
    const collapsed = flattenVisibleToc(toc, new Set());
    expect(collapsed.map((row) => row.item.title)).toEqual(["Chapter 1", "Volume 2", "Chapter 3"]);

    const expanded = flattenVisibleToc(toc, new Set(["1", "1/1"]));
    expect(expanded.map((row) => [row.item.title, row.level, row.path])).toEqual([
      ["Chapter 1", 0, "0"],
      ["Volume 2", 0, "1"],
      ["Chapter 2.1", 1, "1/0"],
      ["Part 2.2", 1, "1/1"],
      ["Chapter 2.2.1", 2, "1/1/0"],
      ["Chapter 3", 0, "2"],
    ]);
    expect(findFlatTocIndex(expanded, "Chapter 2.2.1")).toBe(4);
  });

  it("locates a nested chapter inside the first top-level volume", () => {
    const subitems: TOCItem[] = Array.from({ length: 2000 }, (_, index) => ({
      id: `v1-${index + 1}`,
      title: `Chapter 1.${index + 1}`,
      level: 1,
      href: `c1-${index + 1}`,
    }));
    const nestedToc = [{ id: "v1", title: "Volume 1", level: 0, subitems }] as TOCItem[];

    const path = findTocPath(nestedToc, "Chapter 1.1500");
    expect(path).toBe("0/1499");
    expect(getAncestorPaths(path ?? "")).toEqual(["0"]);

    const rows = flattenVisibleToc(nestedToc, new Set(getAncestorPaths(path ?? "")));
    expect(rows).toHaveLength(2001);
    expect(findFlatTocIndex(rows, "Chapter 1.1500")).toBe(1500);
    expect(findFlatTocIndex(rows, "Missing")).toBe(-1);
    expect(findFlatTocIndex(rows, "")).toBe(-1);
  });

  it("renders the flattened visible TOC through a virtualized FlatList", () => {
    const panelSource = readSource("packages/app-expo/src/screens/reader/ReaderTOCPanel.tsx");
    const treeItemSource = readSource("packages/app-expo/src/screens/reader/TOCTreeItem.tsx");

    expect(panelSource).toMatch(/import[\s\S]*\bFlatList\b[\s\S]*from "react-native"/);
    expect(panelSource).toContain("<FlatList");
    expect(panelSource).not.toMatch(/toc\.map\(/);
    expect(panelSource).toContain("flatTocRows");
    expect(panelSource).toContain("flattenVisibleToc");
    expect(panelSource).toContain("findTocPath");
    expect(panelSource).toContain("findFlatTocIndex");
    expect(panelSource).toContain("scrollToIndex");
    expect(panelSource).toContain("onScrollToIndexFailed");
    expect(panelSource).toMatch(/windowSize=\{/);
    expect(treeItemSource).not.toMatch(/<TOCTreeItem/);
  });
});
