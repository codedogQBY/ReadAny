/** Pure policy helpers shared by the journal transport, runner and sync store. */
export const READING_JOURNAL_SCHEMA_VERSION = 1;
export const READING_JOURNAL_SCOPE_PATTERN = /^qa-[a-f0-9]{8}$/;
export const READING_JOURNAL_DIR = "/readany/sync/reading-journal-v1";

export function isQaJournalScope(scope: unknown): scope is string {
  return typeof scope === "string" && READING_JOURNAL_SCOPE_PATTERN.test(scope);
}

export function isQaJournalRemoteRoot(root: unknown): root is string {
  if (typeof root !== "string") return false;
  const normalized = root.trim().replace(/^\/+|\/+$/g, "");
  if (!normalized) return false;
  return normalized.split("/").some((segment) => /^qa-[A-Za-z0-9._-]+$/.test(segment));
}
