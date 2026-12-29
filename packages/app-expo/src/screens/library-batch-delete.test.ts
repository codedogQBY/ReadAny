import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("batch delete confirmation", () => {
  it("passes the selected book count to the mobile confirmation message", () => {
    const source = readSource("packages/app-expo/src/screens/LibraryScreen.tsx");
    const confirmCall = source.match(/batchDeleteConfirm[\s\S]{0,160}/)?.[0] ?? "";

    expect(confirmCall).toContain("count");
    expect(confirmCall).toContain("selectedBookIds.size");
  });

  it("passes the selected book count to the desktop confirmation message", () => {
    const source = readSource("packages/app/src/components/home/HomePage.tsx");
    const confirmCall = source.match(/batchDeleteConfirm[\s\S]{0,160}/)?.[0] ?? "";

    expect(confirmCall).toContain("count");
    expect(confirmCall).toContain("selectedBookIds.size");
  });
});
