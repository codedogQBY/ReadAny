export interface ClientSkillLinkStatus {
  installed: boolean;
  managed: boolean;
}

export interface McpConfigStatus {
  configured: boolean;
}

/**
 * A user configures only the external AI clients they actually use (e.g.
 * Codex), so the overall "client links" status must not require every
 * optional client (Claude/Cursor/OpenCode/.agents) to be linked.
 */
export function isAnyClientSkillReady(rows: readonly ClientSkillLinkStatus[]): boolean {
  return rows.some((row) => row.installed && row.managed);
}

export function isAnyMcpConfigReady(rows: readonly McpConfigStatus[]): boolean {
  return rows.some((row) => row.configured);
}
