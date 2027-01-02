import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

function getFixedLayoutInitBranch(source: string): string | undefined {
  return source.match(
    /if \(el\.isFixedLayout\) \{\s*([\s\S]*?)\n\s*\} else if \(msg\.lastLocation\)/,
  )?.[1];
}

describe("mobile reader fixed-layout restore", () => {
  it.each([
    "packages/app-expo/assets/reader/reader.template.html",
    "packages/app-expo/assets/reader/reader.html",
  ])("restores lastLocation when opening fixed-layout books (%s)", (relativePath) => {
    const source = readSource(relativePath);
    const branch = getFixedLayoutInitBranch(source);

    expect(branch, "fixed-layout init branch not found").toBeDefined();
    expect(branch).toContain("lastLocation: msg.lastLocation");
  });
});
