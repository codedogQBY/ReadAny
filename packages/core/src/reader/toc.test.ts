import { describe, expect, it } from "vitest";
import { findCurrentItem, getFirstTocHref } from "./toc";

describe("getFirstTocHref", () => {
  it("returns the current item href when present", () => {
    expect(
      getFirstTocHref({
        id: "chapter-1",
        title: "Chapter 1",
        level: 0,
        href: "chapter-1.xhtml",
        subitems: [
          {
            id: "chapter-1-1",
            title: "Chapter 1.1",
            level: 1,
            href: "chapter-1-1.xhtml",
          },
        ],
      }),
    ).toBe("chapter-1.xhtml");
  });

  it("falls back to the first descendant href for grouping nodes", () => {
    expect(
      getFirstTocHref({
        id: "volume-1",
        title: "Volume 1",
        level: 0,
        subitems: [
          {
            id: "part-1",
            title: "Part 1",
            level: 1,
            subitems: [
              {
                id: "chapter-1",
                title: "Chapter 1",
                level: 2,
                href: "text/chapter-1.xhtml#start",
              },
            ],
          },
        ],
      }),
    ).toBe("text/chapter-1.xhtml#start");
  });

  it("ignores blank href values", () => {
    expect(
      getFirstTocHref({
        id: "volume-1",
        title: "Volume 1",
        level: 0,
        href: "   ",
        subitems: [
          {
            id: "chapter-1",
            title: "Chapter 1",
            level: 1,
            href: "chapter-1.xhtml",
          },
        ],
      }),
    ).toBe("chapter-1.xhtml");
  });

  it("returns null when no item in the branch can be opened", () => {
    expect(
      getFirstTocHref({
        id: "volume-1",
        title: "Volume 1",
        level: 0,
        subitems: [{ id: "part-1", title: "Part 1", level: 1 }],
      }),
    ).toBeNull();
  });
});

describe("findCurrentItem", () => {
  const first = { title: "第一章", href: "book1.xhtml#chapter1" };
  const second = { title: "第一章", href: "book2.xhtml#chapter1" };
  const books = [
    { title: "Book 1", subitems: [first] },
    { title: "Book 2", subitems: [second] },
  ];

  it("selects the chapter in the current volume when titles repeat", () => {
    expect(findCurrentItem(books, second.href, second.title)).toBe(second);
  });

  it("prefers an exact fragment over an earlier entry in the same file", () => {
    const section = { title: "第一章", href: "book1.xhtml#section" };
    expect(findCurrentItem([first, section], section.href, section.title)).toBe(section);
  });

  it("uses the title when the current href is unavailable", () => {
    expect(findCurrentItem(books, undefined, "Book 2")).toBe(books[1]);
  });
});
