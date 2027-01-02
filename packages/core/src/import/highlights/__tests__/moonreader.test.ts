import { describe, expect, it } from "vitest";

import { argbToHighlightColor } from "../colors";
import { parseMoonReaderExport, parseMrexpt } from "../moonreader";
import { type TextSpan, findHighlightSpan, normalizeForMatch } from "../text-match";

function sliceSpan(raw: string, span: TextSpan | null): string {
  if (!span) throw new Error("expected a match");
  return raw.slice(span.start, span.end);
}

function record(fields: {
  id?: string;
  section?: number;
  offset?: number;
  length?: number;
  color?: number;
  timestamp?: number;
  bookmark?: string;
  note?: string;
  text?: string;
}): string {
  return [
    "#",
    fields.id ?? "1",
    "Test Book",
    "/sdcard/Books/Test Book.epub",
    "/sdcard/books/test book.epub",
    String(fields.section ?? 3),
    "0",
    String(fields.offset ?? 10),
    String(fields.length ?? (fields.text ?? "").length),
    String(fields.color ?? -256),
    String(fields.timestamp ?? 1700000000000),
    fields.bookmark ?? "",
    fields.note ?? "",
    fields.text ?? "",
    "0",
    "0",
    "0",
  ].join("\n");
}

const header = "1116625\nindent:true\ntrim:false";

describe("parseMrexpt", () => {
  it("parses records, decodes <BR> and keeps notes containing #", () => {
    const content = [
      header,
      record({ id: "7", text: "First line<BR>second line", note: "## my <BR>note" }),
      record({ id: "8", section: 5, offset: 120, text: "Another passage", color: -16711936 }),
      "",
    ].join("\n");

    const result = parseMrexpt(content);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: "7",
      bookTitle: "Test Book",
      sectionIndex: 3,
      text: "First line\nsecond line",
      note: "## my \nnote",
    });
    expect(result[1]).toMatchObject({ id: "8", sectionIndex: 5, offset: 120, color: -16711936 });
  });

  it("skips plain bookmarks and tolerates CRLF", () => {
    const content = [
      header,
      record({ id: "1", text: "", length: 0, bookmark: "Chapter 7" }),
      record({ id: "2", text: "kept" }),
    ]
      .join("\n")
      .replace(/\n/g, "\r\n");

    const result = parseMrexpt(content);
    expect(result.map((h) => h.id)).toEqual(["2"]);
  });

  it("groups records into a book with color, note and position hints", () => {
    const books = parseMoonReaderExport(
      [header, record({ id: "1", text: "kept", note: "n", section: 4, offset: 99 })].join("\n"),
    );
    expect(books).toEqual([
      {
        title: "Test Book",
        author: undefined,
        highlights: [
          {
            text: "kept",
            note: "n",
            color: "yellow",
            createdAt: 1700000000000,
            sectionIndex: 4,
            offsetHint: 99,
          },
        ],
      },
    ]);
  });

  it("returns nothing for files without records", () => {
    expect(parseMrexpt("")).toEqual([]);
    expect(parseMrexpt(header)).toEqual([]);
  });
});

describe("argbToHighlightColor", () => {
  it("maps saturated colors to the nearest palette color", () => {
    expect(argbToHighlightColor(0xffffff00 | 0)).toBe("yellow");
    expect(argbToHighlightColor(0xff00c853 | 0)).toBe("green");
    expect(argbToHighlightColor(0xff2196f3 | 0)).toBe("blue");
    expect(argbToHighlightColor(0xffff4081 | 0)).toBe("pink");
  });

  it("falls back to yellow for greys", () => {
    expect(argbToHighlightColor(-11184811)).toBe("yellow");
    expect(argbToHighlightColor(0)).toBe("yellow");
  });
});

describe("findHighlightSpan", () => {
  it("ignores whitespace differences, including lines joined without a space", () => {
    const raw = "In fair Verona, where we lay our scene,\nFrom ancient grudge break to new mutiny,";
    const span = findHighlightSpan(
      raw,
      "In fair Verona, where we lay our scene,From ancient grudge",
    );
    expect(sliceSpan(raw, span)).toBe(
      "In fair Verona, where we lay our scene,\nFrom ancient grudge",
    );
  });

  it("finds text across collapsed whitespace, curly quotes and soft hyphens", () => {
    const raw = "Intro.\n   He said “hello” to the wo­rld.   End.";
    const span = findHighlightSpan(raw, 'He said "hello" to the world.');
    expect(sliceSpan(raw, span)).toBe("He said “hello” to the wo­rld.");
  });

  it("uses the offset hint to pick between repeated occurrences", () => {
    const raw = "the cat sat. ".repeat(10);
    const first = findHighlightSpan(raw, "the cat", 0);
    const later = findHighlightSpan(raw, "the cat", 65);
    expect(first?.start).toBe(0);
    expect(later?.start).toBe(65);
  });

  it("falls back to head/tail anchors when the middle differs", () => {
    const head = "Learning was defined as a relatively permanent change ";
    const tail = " as a consequence of experience, as we saw earlier on.";
    const raw = `Preamble. ${head}in behaviour${tail} After.`;
    const needle = `${head}in behavior${tail}`;
    const span = findHighlightSpan(raw, needle);
    expect(sliceSpan(raw, span)).toBe(`${head}in behaviour${tail}`.trim());
  });

  it("returns null when the text is not there", () => {
    expect(findHighlightSpan("nothing to see here", "missing passage")).toBeNull();
    expect(normalizeForMatch("  A  B ")).toBe("ab");
  });
});
