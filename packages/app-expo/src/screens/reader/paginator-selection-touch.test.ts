import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readPaginator(): string {
  return readFileSync(resolve(repositoryRoot, "packages/foliate-js/paginator.js"), "utf8");
}

function methodBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThan(-1);
  const next = source.indexOf("\n    #onTouch", start + signature.length);
  return source.slice(start, next === -1 ? undefined : next);
}

describe("paginator touch navigation ignores text selection gestures", () => {
  it("clears stale touch state at touchstart when a selection is already active", () => {
    const body = methodBody(readPaginator(), "#onTouchStart(e)");

    expect(body).toMatch(/startPosition: this\.containerPosition/);

    expect(body).toMatch(
      /if \(this\.#hasActiveSelection\(\)\) \{\s*this\.#touchState = null\s*this\.#touchScrolled = false\s*return\s*\}/,
    );
  });

  it("aborts and rewinds an in-flight swipe once a selection becomes active", () => {
    const body = methodBody(readPaginator(), "#onTouchMove(e)");

    expect(body).toMatch(
      /if \(this\.#hasActiveSelection\(\)\) \{\s*this\.#abortTouchForSelection\(state\)\s*return\s*\}/,
    );
  });

  it("aborts a selection touch without snapping to the next page", () => {
    const source = readPaginator();
    const endBody = methodBody(source, "#onTouchEnd()");

    expect(endBody).toMatch(
      /const state = this\.#touchState\s*if \(state\?\.aborted \|\| this\.#hasActiveSelection\(\)\) \{\s*this\.#abortTouchForSelection\(state\)\s*return\s*\}/,
    );
    expect(source).toMatch(
      /#abortTouchForSelection\(state\) \{\s*if \(!state\) return\s*state\.aborted = true\s*state\.dx = 0\s*state\.dy = 0\s*state\.vx = 0\s*state\.vy = 0\s*state\.dt = 0\s*this\.#touchScrolled = false/,
    );
    expect(source).toMatch(/this\.#scrollTo\(state\.startPosition, 'snap'\)/);
  });
});
