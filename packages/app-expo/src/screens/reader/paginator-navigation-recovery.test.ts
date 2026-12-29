import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("paginator navigation failure recovery", () => {
  it("restores container visibility in finally when a reused view throws", () => {
    const paginator = readSource("packages/foliate-js/paginator.js");

    expect(paginator).toMatch(
      /finally\s*\{\s*(?:\/\/[^\n]*\n\s*)*if \(blank\) this\.#container\.style\.opacity = '1'\s*\}/,
    );
  });

  it("recovers opacity and #stabilizing when #display fails", () => {
    const paginator = readSource("packages/foliate-js/paginator.js");
    const displayCatch = paginator.match(
      /catch \(error\) \{\s*(?:\/\/[^\n]*\n\s*)*this\.#container\.style\.opacity = '1'\s*this\.#stabilizing = false\s*throw error\s*\}/,
    );

    expect(displayCatch).not.toBeNull();
  });

  it("resets #stabilizing when background fill rejects in both goTo paths", () => {
    const paginator = readSource("packages/foliate-js/paginator.js");
    const guardedFill = paginator.match(
      /this\.#fillPromise\.then\(\s*\(\) => \{ this\.#stabilizing = false \},\s*\(error\) => \{\s*console\.warn\(error\)\s*this\.#stabilizing = false\s*\},?\s*\)/g,
    );

    expect(guardedFill).toHaveLength(2);
  });

  it("returns and catches the goToCFI promise in template and built reader", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const builtReader = readSource("packages/app-expo/assets/reader/reader.html");

    for (const source of [template, builtReader]) {
      expect(source).toMatch(
        /window\.goToCFI = function \(cfi\) \{\s*if \(!view\) return Promise\.resolve\(\);\s*return view\.goTo\(cfi\)\.catch\(/,
      );
    }
  });
});
