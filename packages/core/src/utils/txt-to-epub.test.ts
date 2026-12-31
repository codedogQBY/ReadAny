import { describe, expect, it } from "vitest";
import { TxtToEpubConverter } from "./txt-to-epub";

/** The EPUB is a store-only ZIP, so its files can be read straight from the bytes. */
async function convert(text: string) {
  const file = new File([text], "book.txt", { type: "text/plain" });
  const result = await new TxtToEpubConverter().convertToBytes({ file });
  const epub = new TextDecoder().decode(result.epubBytes);
  return {
    result,
    epub,
    bodies: [...epub.matchAll(/<body>([\s\S]*?)<\/body>/g)].map((m) => m[1]),
    navLabels: [...epub.matchAll(/<navLabel><text>(.*?)<\/text>/g)].map((m) => m[1]),
  };
}

describe("TxtToEpubConverter", () => {
  it("keeps the text and the full headings of an English book", async () => {
    const { result, bodies, navLabels } = await convert(
      [
        "Moby Dick",
        "",
        "CHAPTER 1. Loomings.",
        "",
        "Call me Ishmael.",
        "",
        "CHAPTER 2. The Carpet-Bag.",
        "",
        "I stuffed a shirt or two into my old carpet-bag.",
        "",
        "  Epilogue",
        "",
        "The drama's done.",
      ].join("\r\n"),
    );

    expect(result.language).toBe("en");
    expect(navLabels).toEqual([
      "Moby Dick",
      "CHAPTER 1. Loomings.",
      "CHAPTER 2. The Carpet-Bag.",
      "Epilogue",
    ]);
    expect(bodies).toEqual([
      "<h3></h3><p>Moby Dick</p>",
      "<h2>CHAPTER 1. Loomings.</h2><p>Call me Ishmael.</p>",
      "<h2>CHAPTER 2. The Carpet-Bag.</h2><p>I stuffed a shirt or two into my old carpet-bag.</p>",
      "<h2>Epilogue</h2><p>The drama&apos;s done.</p>",
    ]);
  });

  it("ends a heading at the line break and ignores chapter words inside a sentence", async () => {
    const { bodies } = await convert(
      [
        "Chapter 1",
        "He had a letter of introduction to the captain, as told in chapter 4 of the diary.",
        "Chapter 2",
        "They sailed.",
      ].join("\n"),
    );

    expect(bodies).toEqual([
      "<h2>Chapter 1</h2><p>He had a letter of introduction to the captain, as told in chapter 4 of the diary.</p>",
      "<h2>Chapter 2</h2><p>They sailed.</p>",
    ]);
  });

  it("nests chapters under parts only and escapes headings", async () => {
    const { epub, bodies } = await convert(
      [
        "Part 1",
        "Early years.",
        "Chapter 1: The Book of Rules & Laws",
        "First text.",
        "Chapter 2",
        "Second text.",
        "Part 2",
        "Later years.",
      ].join("\n"),
    );

    expect(bodies[0]).toBe("<h1>Part 1</h1><p>Early years.</p>");
    expect(bodies[1]).toBe("<h2>Chapter 1: The Book of Rules &amp; Laws</h2><p>First text.</p>");
    const nav = epub.match(/<navMap>([\s\S]*?)<\/navMap>/)?.[1] ?? "";
    const depths: number[] = [];
    let depth = 0;
    for (const [tag] of nav.matchAll(/<navPoint |<\/navPoint>/g)) {
      if (tag === "</navPoint>") depth--;
      else depths.push(++depth);
    }
    expect(depths).toEqual([1, 2, 2, 1]);
    expect(depth).toBe(0);
  });

  it("still splits a Chinese book by its chapters", async () => {
    const { result, bodies } = await convert(
      ["第一章 开始", "很久很久以前。", "第二章 结束", "他们回家了。"].join("\n"),
    );

    expect(result.language).toBe("zh");
    expect(bodies).toEqual([
      "<h2>第一章 开始</h2><p>很久很久以前。</p>",
      "<h2>第二章 结束</h2><p>他们回家了。</p>",
    ]);
  });
});
