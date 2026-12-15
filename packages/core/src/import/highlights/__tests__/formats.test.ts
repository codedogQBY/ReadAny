import { describe, expect, it } from "vitest";

import { bookMatchScore, findBestBookMatch } from "../book-match";
import { parseHighlightExport } from "../detect";
import { parseCsv } from "../readwise-csv";

const KINDLE_CLIPPINGS = [
  "﻿On Writing Well: An Informal Guide to Writing Nonfiction (William Zinsser)",
  "- Your Highlight on page 11 | Location 166-169 | Added on Tuesday, November 10, 2020 9:38:42 PM",
  "",
  "But the secret of good writing",
  "==========",
  "On Writing Well: An Informal Guide to Writing Nonfiction (William Zinsser)",
  "- Your Highlight on page 11 | Location 166-170 | Added on Tuesday, November 10, 2020 9:39:00 PM",
  "",
  "But the secret of good writing is to strip every sentence",
  "==========",
  "On Writing Well: An Informal Guide to Writing Nonfiction (William Zinsser)",
  "- Your Note on page 11 | Location 170 | Added on Tuesday, November 10, 2020 9:40:00 PM",
  "",
  "so true",
  "==========",
  "On Writing Well: An Informal Guide to Writing Nonfiction (William Zinsser)",
  "- Your Bookmark on page 12 | Location 180 | Added on Tuesday, November 10, 2020 9:41:00 PM",
  "",
  "",
  "==========",
  "Fahrenheit 451 (Ray Bradbury)",
  "- Your Highlight at location 784-785 | Added on Saturday, 26 March 2016 18:37:26",
  "",
  "Who knows who might be the target of the well-read man?",
  "==========",
  "",
].join("\r\n");

const KINDLE_NOTEBOOK = `<html><body><div class="bodyContainer">
<div class="notebookFor">Notebook Export</div>
<div class="bookTitle">David Copperfield
</div>
<div class="authors">Charles Dickens
</div>
<div class="citation"></div>
<div class="sectionHeading">PREFACE</div>
<div class="noteHeading">Highlight (<span class="highlight_pink">pink</span>) - PREFACE >  Location 103</div>
<div class="noteText">Of all my books, I like this the best &amp; it&#39;s true.</h3>
<div class="noteHeading">Note - PREFACE >  Location 103</div>
<div class="noteText">favourite child</h3>
<div class="noteHeading">Highlight (<span class="highlight_blue">blue</span>) - CHAPTER 1 >  Location 200</div>
<div class="noteText">I am born.</h3>
</div></body></html>`;

const BOOX = [
  "Reading Notes | <<Shakespeare - 1998 - Romeo and Juliet>>William Shakespeare",
  "THE PROLOGUE",
  "2025-12-08 16:57  |  Page No.: 7",
  "Two households, both alike in dignity,",
  "【Annotation】Love",
  "-------------------",
  "2025-12-08 16:57  |  Page No.: 7",
  "In fair Verona, where we lay our scene,From ancient grudge break to new mutiny,",
  "-------------------",
  "SCENE IV.",
  "2025-12-08 12:40  |  Page No.: 131",
  "Romeo, Romeo, Romeo, here's drink!",
  "[Throws herself on the bed.]",
  "-------------------",
].join("\n");

const READWISE = [
  "Highlight,Book Title,Book Author,Amazon Book ID,Note,Color,Tags,Location Type,Location,Highlighted at,Document tags",
  '"He said, ""hello""",Dune,Frank Herbert,,"line one',
  'line two",blue,,location,12,2023-05-01 10:00:00+00:00,',
  "Fear is the mind-killer.,Dune,Frank Herbert,,,yellow,,location,40,,",
  "Other book line,Other,Someone,,,,,,,,",
].join("\n");

describe("parseHighlightExport", () => {
  it("reads Kindle My Clippings.txt: groups by book, merges edits, attaches notes, skips bookmarks", () => {
    const parsed = parseHighlightExport("My Clippings.txt", KINDLE_CLIPPINGS);
    expect(parsed?.source).toBe("kindle-clippings");
    expect(parsed?.books).toHaveLength(2);
    const [onWriting, fahrenheit] = parsed?.books ?? [];
    expect(onWriting.title).toBe("On Writing Well: An Informal Guide to Writing Nonfiction");
    expect(onWriting.author).toBe("William Zinsser");
    expect(onWriting.highlights).toHaveLength(1);
    expect(onWriting.highlights[0].text).toBe(
      "But the secret of good writing is to strip every sentence",
    );
    expect(onWriting.highlights[0].note).toBe("so true");
    expect(onWriting.highlights[0].createdAt).toBe(new Date(2020, 10, 10, 21, 39, 0).getTime());
    expect(fahrenheit.highlights[0].text).toBe(
      "Who knows who might be the target of the well-read man?",
    );
  });

  it("reads the Kindle app notebook HTML export despite its broken markup", () => {
    const parsed = parseHighlightExport("David Copperfield - Notebook.html", KINDLE_NOTEBOOK);
    expect(parsed?.source).toBe("kindle-notebook");
    expect(parsed?.books).toEqual([
      {
        title: "David Copperfield",
        author: "Charles Dickens",
        highlights: [
          {
            text: "Of all my books, I like this the best & it's true.",
            color: "pink",
            note: "favourite child",
          },
          { text: "I am born.", color: "blue" },
        ],
      },
    ]);
  });

  it("reads Boox NeoReader TXT exports with chapters, multi-line text and notes", () => {
    const parsed = parseHighlightExport("Romeo-annotation.txt", BOOX);
    expect(parsed?.source).toBe("boox");
    const [book] = parsed?.books ?? [];
    expect(book.title).toBe("Shakespeare - 1998 - Romeo and Juliet");
    expect(book.author).toBe("William Shakespeare");
    expect(book.highlights.map((h) => [h.text, h.note])).toEqual([
      ["Two households, both alike in dignity,", "Love"],
      [
        "In fair Verona, where we lay our scene,From ancient grudge break to new mutiny,",
        undefined,
      ],
      ["Romeo, Romeo, Romeo, here's drink!\n[Throws herself on the bed.]", undefined],
    ]);
    expect(book.highlights[0].createdAt).toBe(new Date(2025, 11, 8, 16, 57).getTime());
  });

  it("reads Readwise CSV with quoted fields and multi-line notes", () => {
    const parsed = parseHighlightExport("readwise-data.csv", READWISE);
    expect(parsed?.source).toBe("readwise");
    const dune = parsed?.books.find((b) => b.title === "Dune");
    expect(dune?.author).toBe("Frank Herbert");
    expect(dune?.highlights[0]).toMatchObject({
      text: 'He said, "hello"',
      note: "line one\nline two",
      color: "blue",
      createdAt: Date.UTC(2023, 4, 1, 10),
    });
    expect(dune?.highlights[1]).toMatchObject({
      text: "Fear is the mind-killer.",
      color: "yellow",
    });
  });

  it("returns null for files it doesn't recognise", () => {
    expect(parseHighlightExport("notes.txt", "just some text\nnothing else")).toBeNull();
    expect(parseHighlightExport("data.csv", "a,b,c\n1,2,3")).toBeNull();
  });
});

describe("parseCsv", () => {
  it("handles CRLF, empty fields and trailing newlines", () => {
    expect(parseCsv('a,"b,c",\r\n1,,3\r\n')).toEqual([
      ["a", "b,c", ""],
      ["1", "", "3"],
    ]);
  });
});

describe("book matching", () => {
  const library = [
    { id: "1", title: "Romeo and Juliet", author: "William Shakespeare" },
    { id: "2", title: "On Writing Well", author: "William Zinsser" },
    { id: "3", title: "Dune", author: "Frank Herbert" },
    { id: "4", title: "Dune Messiah", author: "Frank Herbert" },
    { id: "5", title: "It", author: "Stephen King" },
  ];

  it("matches exact titles, subtitles and file-name style titles", () => {
    expect(findBestBookMatch({ title: "Dune", author: "Frank Herbert" }, library)?.id).toBe("3");
    expect(
      findBestBookMatch({ title: "Les Miserables" }, [{ id: "m", title: "Les Misérables" }])?.id,
    ).toBe("m");
    expect(
      findBestBookMatch(
        {
          title: "On Writing Well: An Informal Guide to Writing Nonfiction",
          author: "William Zinsser",
        },
        library,
      )?.id,
    ).toBe("2");
    expect(findBestBookMatch({ title: "Shakespeare - 1998 - Romeo and Juliet" }, library)?.id).toBe(
      "1",
    );
    expect(
      findBestBookMatch({ title: "Dune Messiah (Dune Chronicles, Book 2)" }, library)?.id,
    ).toBe("4");
  });

  it("does not guess for unrelated or too-short titles", () => {
    expect(findBestBookMatch({ title: "The Shining", author: "Stephen King" }, library)).toBeNull();
    expect(
      findBestBookMatch({ title: "Fahrenheit 451", author: "Ray Bradbury" }, library),
    ).toBeNull();
    expect(bookMatchScore({ title: "It Ends with Us", author: "Colleen Hoover" }, library[4])).toBe(
      0,
    );
    expect(findBestBookMatch({ title: "Frank Herbert - Dune" }, library)?.id).toBe("3");
    expect(findBestBookMatch({ title: "Frank Herbert - Dune Messiah" }, library)?.id).toBe("4");
  });
});
