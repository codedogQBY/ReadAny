import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Book, Highlight } from "../../../types";

const stored: Highlight[] = [];
vi.mock("../../../db/database", () => ({
  getHighlights: vi.fn(async (bookId: string) => stored.filter((h) => h.bookId === bookId)),
  insertHighlight: vi.fn(async (h: Highlight) => {
    stored.push(h);
  }),
}));

const { describeHighlightImport, importHighlightExports } = await import("../importer");

function book(id: string, title: string, author: string, extra: Partial<Book> = {}): Book {
  return {
    id,
    filePath: `books/${id}.epub`,
    format: "epub",
    meta: { title, author },
    syncStatus: "local",
    ...extra,
  } as Book;
}

const clippings = (entries: Array<[string, string]>) =>
  entries
    .map(
      ([title, text]) =>
        `${title}\n- Your Highlight on Location 1-2 | Added on Monday, December 8, 2025 4:57:00 PM\n\n${text}\n==========`,
    )
    .join("\n");

describe("importHighlightExports", () => {
  beforeEach(() => {
    stored.length = 0;
  });

  it("imports into matched books, skipping duplicates and reporting what it couldn't place", async () => {
    stored.push({
      id: "old",
      bookId: "dune",
      cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
      text: "Already  there",
      color: "yellow",
      createdAt: 1,
      updatedAt: 1,
    });
    const library = [
      book("dune", "Dune", "Frank Herbert"),
      book("pdf", "Some Manual", "Acme", { format: "pdf" }),
      book("remote", "Remote Book", "Someone", { syncStatus: "remote" }),
    ];
    const content = clippings([
      ["Dune (Frank Herbert)", "Fear is the mind-killer."],
      ["Dune (Frank Herbert)", "already there"],
      ["Dune (Frank Herbert)", "Not in the book."],
      ["Dune (Frank Herbert)", "Same spot as old one."],
      ["Some Manual (Acme)", "Page one."],
      ["Remote Book (Someone)", "Far away."],
      ["Unknown Book (Nobody)", "Lost."],
    ]);

    const locate = vi.fn(async (_book: Book, highlights: Array<{ text: string }>) =>
      highlights.map((h, i) => {
        if (h.text === "Not in the book.") return { cfi: null, sectionIndex: -1 };
        if (h.text === "Same spot as old one.") {
          return { cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)", sectionIndex: 0 };
        }
        return {
          cfi: `epubcfi(/6/4!/4/${i * 2 + 2},/1:0,/1:3)`,
          sectionIndex: 1,
          chapterTitle: "One",
        };
      }),
    );

    const summary = await importHighlightExports(
      [
        { name: "My Clippings.txt", content },
        { name: "random.txt", content: "nothing useful" },
      ],
      library,
      locate,
    );

    expect(summary).toEqual({
      imported: 1,
      duplicates: 2,
      notFound: 1,
      booksUpdated: 1,
      unreadableFiles: ["random.txt"],
      missingBooks: ["Unknown Book"],
      unavailableBooks: ["Some Manual", "Remote Book"],
    });
    // Only the non-duplicate texts are sent to the locator, without notes/colors.
    expect(locate).toHaveBeenCalledTimes(1);
    expect(locate.mock.calls[0][1].map((h) => h.text)).toEqual([
      "Fear is the mind-killer.",
      "Not in the book.",
      "Same spot as old one.",
    ]);
    const added = stored.filter((h) => h.id !== "old");
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      bookId: "dune",
      text: "Fear is the mind-killer.",
      color: "yellow",
      chapterTitle: "One",
    });
  });

  it("is idempotent: importing the same file twice adds nothing the second time", async () => {
    const library = [book("dune", "Dune", "Frank Herbert")];
    const content = clippings([["Dune (Frank Herbert)", "Fear is the mind-killer."]]);
    const locate = async () => [{ cfi: "epubcfi(/6/4!/4/2,/1:0,/1:3)", sectionIndex: 1 }];

    const first = await importHighlightExports([{ name: "a.txt", content }], library, locate);
    const second = await importHighlightExports([{ name: "a.txt", content }], library, locate);
    expect(first.imported).toBe(1);
    expect(second).toMatchObject({ imported: 0, duplicates: 1 });
    expect(stored).toHaveLength(1);
  });

  it("treats a locator returning null as an unavailable book", async () => {
    const library = [book("dune", "Dune", "Frank Herbert")];
    const content = clippings([["Dune (Frank Herbert)", "Fear is the mind-killer."]]);
    const summary = await importHighlightExports(
      [{ name: "a.txt", content }],
      library,
      async () => null,
    );
    expect(summary.unavailableBooks).toEqual(["Dune"]);
    expect(stored).toHaveLength(0);
  });
});

describe("describeHighlightImport", () => {
  it("only lists what happened, with at most three names", () => {
    const { title, details } = describeHighlightImport({
      imported: 3,
      duplicates: 0,
      notFound: 0,
      booksUpdated: 2,
      unreadableFiles: [],
      missingBooks: ["A", "B", "C", "D"],
      unavailableBooks: [],
    });
    expect(title).toEqual({ key: "library.highlightImportDone", params: { count: 3, books: 2 } });
    expect(details).toEqual([
      { key: "library.highlightImportMissingBooks", params: { count: 4, titles: "A, B, C…" } },
    ]);
  });
});
