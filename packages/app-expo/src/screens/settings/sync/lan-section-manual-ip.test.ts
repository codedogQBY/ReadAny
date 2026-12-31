import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("mobile LAN manual IP startup", () => {
  it("leaves the manual IP error state so the running server can be stopped", () => {
    const source = readSource("packages/app-expo/src/screens/settings/sync/LanSection.tsx");
    const manualStart = source.match(
      /const handleStartWithManualIP = useCallback\([\s\S]*?\}, \[lanManualServerIP, t\]\);/,
    )?.[0];

    expect(manualStart).toContain("setShowManualIPInput(false);");
  });
});
