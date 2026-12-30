import type { TOCItem } from "../types";

export function getFirstTocHref(item: TOCItem | null | undefined): string | null {
  const href = item?.href?.trim();
  if (href) return href;

  for (const child of item?.subitems ?? []) {
    const childHref = getFirstTocHref(child);
    if (childHref) return childHref;
  }

  return null;
}

function normalizeHref(href: string | undefined): string {
  if (!href) return "";
  return href.split("?")[0];
}

function normalizeHrefWithoutHash(href: string | undefined): string {
  return normalizeHref(href).split("#")[0];
}

function findItem<T extends { title?: string; href?: string; subitems?: unknown[] }>(
  items: T[],
  matches: (item: T) => boolean,
): T | null {
  for (const item of items) {
    if (item.subitems?.length) {
      const found = findItem(item.subitems as T[], matches);
      if (found) return found;
    }
    if (matches(item)) return item;
  }
  return null;
}

export function findCurrentItem<
  T extends Pick<TOCItem, "title" | "href"> & { subitems?: unknown[] },
>(items: T[], currentHref: string | undefined, currentChapterTitle?: string): T | null {
  const href = normalizeHref(currentHref);
  if (href) {
    const exact = findItem(items, (item) => normalizeHref(item.href) === href);
    if (exact) return exact;

    const file = normalizeHrefWithoutHash(href);
    if (file) {
      const sameFile = findItem(items, (item) => normalizeHrefWithoutHash(item.href) === file);
      if (sameFile) return sameFile;
    }
  }

  return currentChapterTitle ? findItem(items, (item) => item.title === currentChapterTitle) : null;
}
