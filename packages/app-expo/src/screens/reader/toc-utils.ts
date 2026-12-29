import type { TOCItem } from "@readany/core/types";

function containsChapter(item: TOCItem, currentChapter: string): boolean {
  if (item.title === currentChapter) return true;
  return (item.subitems ?? []).some((child) => containsChapter(child, currentChapter));
}

/** Return the index of the top-level TOC entry that contains the current chapter. */
export function findTopLevelTocIndex(toc: TOCItem[], currentChapter: string): number {
  const target = currentChapter.trim();
  if (!target) return -1;
  return toc.findIndex((item) => containsChapter(item, target));
}
