import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "MessageList.tsx"),
  "utf8",
);

describe("mobile user quote message bubble width (#416)", () => {
  it("gives a quoted user bubble a stable readable width", () => {
    expect(source).toMatch(/quoteParts\.length > 0 && s\.userBubbleWithQuote/);
    expect(source).toMatch(/userBubbleWithQuote:\s*\{\s*width:\s*"85%"/);
  });
});
