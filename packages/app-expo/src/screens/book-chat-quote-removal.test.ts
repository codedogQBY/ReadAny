import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "BookChatScreen.tsx"),
  "utf8",
);

describe("BookChatScreen quote removal", () => {
  it("does not re-seed a removed quote when the quote list becomes empty", () => {
    expect(source).not.toMatch(/quotes\.length\s*===\s*0/);
    expect(source).not.toMatch(/\[selectedText,\s*chapterTitle,\s*quotes\.length\]/);
    expect(source).toMatch(/seededSelectionRef\.current\s*===\s*nextSelection/);
  });

  it("hides the selected-text context card after its quote is removed", () => {
    expect(source).toMatch(/hasSelectedQuote/);
    expect(source).toMatch(/\{\s*hasSelectedQuote\s*&&[^?]*\?/);
  });
});
