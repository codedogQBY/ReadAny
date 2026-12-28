import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

const sheets = [
  ["GroupPickerSheet", "packages/app-expo/src/components/library/GroupPickerSheet.tsx"],
  ["TTSSleepTimerSheet", "packages/app-expo/src/components/tts/TTSSleepTimerSheet.tsx"],
] as const;

describe("bottom sheet scroll gestures", () => {
  for (const [name, path] of sheets) {
    it(`${name} keeps the backdrop out of the sheet's Pressable ancestor chain`, () => {
      const source = readSource(path);

      // On Android, nesting Pressable ancestors around a ScrollView makes fast
      // drags that extend past the list edge hand the gesture to the parent and
      // rebound the list to the top. The dim backdrop must be a sibling of the
      // sheet, not its parent.
      expect(source).not.toMatch(/<Pressable[^>]*style=\{(?:styles|s)\.overlay\}/);
      expect(source).not.toMatch(/<Pressable[^>]*style=\{\s*\[?\s*(?:styles|s)\.sheet/);
      expect(source).not.toContain("event.stopPropagation()");
      expect(source).toMatch(/<View style=\{(?:styles|s)\.overlay\}>/);
      expect(source).toMatch(
        /<Pressable\s+style=\{StyleSheet\.absoluteFill(?:Object)?\}\s+onPress=\{onClose\}\s*\/>/,
      );
      expect(source).toMatch(/style=\{\[?\s*(?:styles|s)\.sheet/);
      expect(source).toContain("<ScrollView");
    });
  }
});
