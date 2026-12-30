import { describe, expect, it } from "vitest";
import { isAnyClientSkillReady, isAnyMcpConfigReady } from "./external-ai-status";

describe("external AI client status", () => {
  it("treats one installed managed client link as ready", () => {
    const rows = [
      { installed: false, managed: false },
      { installed: true, managed: true },
      { installed: false, managed: false },
      { installed: false, managed: false },
      { installed: false, managed: false },
    ];

    expect(isAnyClientSkillReady(rows)).toBe(true);
  });

  it("is not ready when no installed link is managed", () => {
    expect(
      isAnyClientSkillReady([
        { installed: false, managed: false },
        { installed: true, managed: false },
      ]),
    ).toBe(false);
    expect(isAnyClientSkillReady([])).toBe(false);
  });

  it("treats one configured MCP client as configured", () => {
    const rows = [
      { configured: true },
      { configured: false },
      { configured: false },
      { configured: false },
    ];

    expect(isAnyMcpConfigReady(rows)).toBe(true);
  });

  it("is not configured when no MCP client is configured", () => {
    expect(isAnyMcpConfigReady([{ configured: false }])).toBe(false);
    expect(isAnyMcpConfigReady([])).toBe(false);
  });
});
