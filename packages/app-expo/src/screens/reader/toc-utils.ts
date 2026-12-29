import type { TOCItem } from "@readany/core/types";

export interface FlatTocRow {
  item: TOCItem;
  level: number;
  path: string;
}

function childPath(parentPath: string, index: number): string {
  return parentPath ? `${parentPath}/${index}` : String(index);
}

function findPathInItems(items: TOCItem[], target: string, parentPath: string): string | null {
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const path = childPath(parentPath, index);
    if (item.title.trim() === target) return path;
    const nested = findPathInItems(item.subitems ?? [], target, path);
    if (nested) return nested;
  }
  return null;
}

/** Return the path of the first TOC entry whose title matches currentChapter. */
export function findTocPath(toc: TOCItem[], currentChapter: string): string | null {
  const target = currentChapter.trim();
  if (!target) return null;
  return findPathInItems(toc, target, "");
}

/** Return ancestor path prefixes for a path like "1/1/0" -> ["1", "1/1"]. */
export function getAncestorPaths(path: string): string[] {
  if (!path) return [];
  const segments = path.split("/");
  const ancestors: string[] = [];
  for (let length = 1; length < segments.length; length++) {
    ancestors.push(segments.slice(0, length).join("/"));
  }
  return ancestors;
}

/** Flatten the TOC into the rows currently visible for the expanded paths. */
export function flattenVisibleToc(
  toc: TOCItem[],
  expandedPaths: ReadonlySet<string>,
): FlatTocRow[] {
  const rows: FlatTocRow[] = [];
  const visit = (items: TOCItem[], level: number, parentPath: string) => {
    items.forEach((item, index) => {
      const path = childPath(parentPath, index);
      const hasChildren = (item.subitems?.length ?? 0) > 0;
      rows.push({ item, level, path });
      if (hasChildren && expandedPaths.has(path)) {
        visit(item.subitems ?? [], level + 1, path);
      }
    });
  };
  visit(toc, 0, "");
  return rows;
}

export function findFlatTocIndex(rows: FlatTocRow[], currentChapter: string): number {
  const target = currentChapter.trim();
  if (!target) return -1;
  return rows.findIndex((row) => row.item.title.trim() === target);
}
