import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const desktopComponents = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../app/src/components",
);

function readSource(relativePath: string): string {
  return readFileSync(resolve(desktopComponents, relativePath), "utf8");
}

describe("desktop group delete confirmation", () => {
  it("opens the dialog when a group in the sidebar is right-clicked", () => {
    const source = readSource("layout/Sidebar.tsx");
    const contextMenu = source.match(/onContextMenu=[\s\S]{0,160}/)?.[0] ?? "";

    expect(contextMenu).toContain("setGroupToDelete(group)");
    expect(source).toMatch(/<DeleteGroupDialog\s+group=\{groupToDelete\}/);
    expect(source).not.toMatch(/\bremoveGroup\b/);
  });

  it("opens the dialog from the group card and from an open group", () => {
    const source = readSource("home/HomePage.tsx");

    expect(source).toContain("onDelete={setGroupToDelete}");
    expect(source).toContain("setGroupToDelete(activeGroup)");
    expect(source).toMatch(/<DeleteGroupDialog\s+group=\{groupToDelete\}/);
    expect(source).not.toMatch(/\bremoveGroup\b/);
  });

  it("removes the group only from the dialog's Delete button", () => {
    const parts = readSource("home/DeleteGroupDialog.tsx").split("<Button");
    const removing = parts.filter((part) => part.includes("removeGroup("));

    expect(removing).toHaveLength(1);
    expect(removing[0]).toContain('t("common.delete")');
  });
});
