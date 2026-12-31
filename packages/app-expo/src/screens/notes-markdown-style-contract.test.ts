import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

const globalsCss = readSource("packages/app/src/styles/globals.css");
const markdownEditor = readSource("packages/app/src/components/ui/markdown-editor.tsx");
const notesPage = readSource("packages/app/src/components/notes/NotesPage.tsx");
const notebookPanel = readSource("packages/app/src/components/reader/NotebookPanel.tsx");

describe("desktop notes markdown styles (#413)", () => {
  it("defines real heading and list typography for markdown-prose", () => {
    expect(globalsCss).toMatch(/\.markdown-prose\s+h1\b/);
    expect(globalsCss).toMatch(/\.markdown-prose\s+h2\b/);
    expect(globalsCss).toMatch(/\.markdown-prose\s+h3\b/);
    expect(globalsCss).toMatch(/\.markdown-prose\s+ul\b[\s\S]*?list-style:\s*disc/);
    expect(globalsCss).toMatch(/\.markdown-prose\s+ol\b[\s\S]*?list-style:\s*decimal/);
  });

  it("uses markdown-prose instead of missing Tailwind typography prose classes", () => {
    expect(markdownEditor).toContain("markdown-prose");
    expect(markdownEditor).not.toMatch(/\bprose-headings:/);
    expect(notesPage).toContain("markdown-prose");
    expect(notebookPanel).toContain("markdown-prose");
  });
});
