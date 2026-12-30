import { describe, expect, it } from "vitest";
import { isAnyClientSkillReady, isAnyMcpConfigReady } from "./external-ai-status";

describe("external AI client status", () => {
  it("treats one installed managed client link as ready", () => {
    const rows = [
      { client: "agents", installed: false, managed: false },
      { client: "codex", installed: true, managed: true },
      { client: "claude", installed: false, managed: false },
      { client: "cursor", installed: false, managed: false },
      { client: "opencode", installed: false, managed: false },
    ];

    expect(isAnyClientSkillReady(rows)).toBe(true);
  });

  it("is not ready when no installed link is managed", () => {
    expect(
      isAnyClientSkillReady([
        { client: "agents", installed: false, managed: false },
        { client: "codex", installed: true, managed: false },
      ]),
    ).toBe(false);
    expect(isAnyClientSkillReady([])).toBe(false);
  });

  it("treats one configured MCP client as configured", () => {
    const rows = [
      { client: "codex", checked: true, configured: true },
      { client: "claude", checked: false, configured: false },
      { client: "cursor", checked: false, configured: false },
      { client: "opencode", checked: false, configured: false },
    ];

    expect(isAnyMcpConfigReady(rows)).toBe(true);
  });

  it("is not configured when no MCP client is configured", () => {
    expect(isAnyMcpConfigReady([{ client: "codex", configured: false }])).toBe(false);
    expect(isAnyMcpConfigReady([])).toBe(false);
  });
});
