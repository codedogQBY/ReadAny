import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

describe("mobile reader makeBook initialization", () => {
  it("guards and calls the global makeBook instead of a bare identifier", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const builtReader = readSource("packages/app-expo/assets/reader/reader.html");

    expect(template).not.toMatch(/await makeBook\(/);
    expect(template.match(/typeof window\.makeBook !== 'function'/g)).toHaveLength(2);
    expect(template).toContain(
      "const book = (file && file.sections) ? file : await window.makeBook(file);",
    );
    expect(template).toContain(
      "currentBook = await window.makeBook(await createBookFileFromMessage(msg));",
    );
    expect(builtReader).not.toMatch(/await makeBook\(/);
    expect(builtReader).toContain("window.makeBook");
  });

  it("defines window.makeBook before lazily loading the heavy format engines", () => {
    const buildScript = readSource("packages/app-expo/scripts/build-reader.js");

    expect(buildScript).not.toMatch(/import\s+\{[^}]*\}\s+from[^;]*\/vendor\/zip\.js/);
    expect(buildScript).not.toMatch(/import\s+\{[^}]*\}\s+from[^;]*\/epub\.js/);
    expect(buildScript).not.toMatch(/import\s+\{[^}]*\}\s+from[^;]*\/pdf\.js/);
    expect(buildScript).toMatch(/import\([^\n]*\/vendor\/zip\.js"\)/);
    expect(buildScript).toMatch(/import\([^\n]*\/epub\.js"\)/);
    expect(buildScript).toMatch(/import\([^\n]*\/pdf\.js"\)/);
    const makeBookAssign = buildScript.indexOf("window.makeBook = makeBook;");
    const zipImport = buildScript.indexOf("/vendor/zip.js");
    expect(makeBookAssign).toBeGreaterThan(-1);
    expect(zipImport).toBeGreaterThan(makeBookAssign);
  });
});
