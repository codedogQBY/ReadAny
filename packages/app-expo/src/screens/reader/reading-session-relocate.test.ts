import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("reading session relocate activity", () => {
  it("marks mobile page turns as reading activity", () => {
    const source = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");
    const relocate = source.slice(
      source.indexOf("onRelocate: (detail"),
      source.indexOf("onRelocate: (detail") + 200,
    );

    expect(relocate).toContain('sendEvent({ type: "activity" })');
  });

  it("marks desktop page turns as reading activity", () => {
    const source = readSource("packages/app/src/components/reader/ReaderView.tsx");
    const relocate = source.slice(
      source.indexOf("const handleRelocate = useCallback("),
      source.indexOf("const handleRelocate = useCallback(") + 220,
    );

    expect(relocate).toContain('sendEvent({ type: "activity" })');
  });
});
