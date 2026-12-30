import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveManualModelSelection } from "./endpoint-model-activation";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("endpoint model activation", () => {
  it("selects the endpoint and model when no active model is configured", () => {
    expect(resolveManualModelSelection("", "ep-ollama", "tinyllama")).toEqual({
      endpointId: "ep-ollama",
      model: "tinyllama",
    });
    expect(resolveManualModelSelection("   ", "ep-ollama", " tinyllama ")).toEqual({
      endpointId: "ep-ollama",
      model: "tinyllama",
    });
  });

  it("does not override an existing active model", () => {
    expect(resolveManualModelSelection("deepseek-chat", "ep-ollama", "tinyllama")).toBeNull();
  });

  it("ignores empty model names and endpoint ids", () => {
    expect(resolveManualModelSelection("", "ep-ollama", "  ")).toBeNull();
    expect(resolveManualModelSelection("", "ep-ollama", undefined)).toBeNull();
    expect(resolveManualModelSelection("", "", "tinyllama")).toBeNull();
  });

  it("wires manual add and successful connection tests to persist the active model", () => {
    const source = readSource("packages/app-expo/src/screens/settings/ai/EndpointEditor.tsx");

    expect(source.match(/resolveManualModelSelection\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source).toContain("let persisted = latestEp.models.includes(testedModel);");
    expect(source).toMatch(
      /setActiveEndpoint\(selection\.endpointId\);\s*setActiveModel\(selection\.model\);/,
    );
  });
});
