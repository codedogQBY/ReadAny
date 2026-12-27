import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

function extractFunction(source: string, name: string): string | null {
  const pattern = new RegExp(`\\n    (?:async )?function ${name}\\(`);
  const match = pattern.exec(source);
  if (!match) return null;
  const start = match.index + 1;
  const end = source.indexOf("\n    }\n", start);
  if (end === -1) throw new Error(`Unterminated function ${name}`);
  return source.slice(start, end + "\n    }".length);
}

class FakeElement {
  tagName: string;
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  private text = "";

  constructor(tagName: string, text = "") {
    this.tagName = tagName.toUpperCase();
    this.text = text;
  }

  get textContent(): string {
    if (this.children.length > 0) return this.children.map((child) => child.textContent).join("");
    return this.text;
  }

  set textContent(value: string) {
    this.text = String(value);
    this.children = [];
  }

  get innerText(): string {
    return this.textContent;
  }

  get className(): string {
    return this.getAttribute("class") || "";
  }

  set className(value: string) {
    this.setAttribute("class", value);
  }

  get id(): string {
    return this.getAttribute("id") || "";
  }

  set id(value: string) {
    this.setAttribute("id", value);
  }

  get classList() {
    const classes = (this.getAttribute("class") || "").split(/\s+/).filter(Boolean);
    return { contains: (name: string) => classes.includes(name) };
  }

  get nextElementSibling(): FakeElement | null {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.children;
    return siblings[siblings.indexOf(this) + 1] || null;
  }

  get nextSibling(): FakeElement | null {
    return this.nextElementSibling;
  }

  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.has(name) ? (this.attributes.get(name) ?? null) : null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, reference: FakeElement | null): FakeElement {
    child.parentNode = this;
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }

  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.children.indexOf(this);
    if (index !== -1) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    return collectDescendants(this).filter((element) => matchesSelector(element, selector));
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function collectDescendants(root: FakeElement): FakeElement[] {
  const result: FakeElement[] = [];
  for (const child of root.children) {
    result.push(child, ...collectDescendants(child));
  }
  return result;
}

function matchesSelector(element: FakeElement, selector: string): boolean {
  return selector.split(",").some((part) => matchesSimpleSelector(element, part.trim()));
}

function matchesSimpleSelector(element: FakeElement, selector: string): boolean {
  let rest = selector;
  const tagName = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagName) {
    if (element.tagName !== tagName[0].toUpperCase()) return false;
    rest = rest.slice(tagName[0].length);
  }
  while (rest.length > 0) {
    if (rest.startsWith(".")) {
      const classMatch = rest.match(/^\.([\w-]+)/);
      if (!classMatch) return false;
      if (!element.classList.contains(classMatch[1])) return false;
      rest = rest.slice(classMatch[0].length);
      continue;
    }
    if (rest.startsWith("[")) {
      const close = rest.indexOf("]");
      if (close === -1) return false;
      const expr = rest.slice(1, close);
      const attrMatch = expr.match(/^([^=]+)(?:="([^"]*)")?$/);
      if (!attrMatch) return false;
      const name = attrMatch[1].trim();
      if (!element.hasAttribute(name)) return false;
      if (attrMatch[2] !== undefined && element.getAttribute(name) !== attrMatch[2]) return false;
      rest = rest.slice(close + 1);
      continue;
    }
    return false;
  }
  return true;
}

class FakeDocument {
  documentElement = new FakeElement("html");
  head = new FakeElement("head");
  body = new FakeElement("body");
  defaultView = {
    innerHeight: 600,
    innerWidth: 800,
    requestAnimationFrame: (callback: (time: number) => void) => {
      callback(0);
      return 1;
    },
  };

  constructor() {
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector);
  }

  querySelector(selector: string): FakeElement | null {
    return this.documentElement.querySelector(selector);
  }

  getElementById(id: string): FakeElement | null {
    return (
      collectDescendants(this.documentElement).find((el) => el.getAttribute("id") === id) || null
    );
  }
}

function makeChapter(texts: string[]): FakeDocument {
  const doc = new FakeDocument();
  for (const text of texts) {
    doc.body.appendChild(new FakeElement("p", text));
  }
  return doc;
}

interface RuntimeOptions {
  currentSectionIndex: number;
  primaryIndex: number;
  contents: Array<{ index: number; doc: FakeDocument }>;
  document?: { querySelectorAll: (selector: string) => unknown[] };
  lastLocation?: { index: number; range?: unknown };
  scrollToAnchor?: (anchor: unknown) => unknown;
}

const RUNTIME_FUNCTIONS = [
  "getRendererContents",
  "getPrimaryRendererContent",
  "getActiveChapterContent",
  "getActiveChapterDoc",
  "getLoadedChapterDocs",
  "getCurrentRendererContent",
  "getReaderLayoutSignature",
  "waitForReaderLayoutStable",
  "handleGetChapterParagraphs",
  "handleInjectChapterTranslations",
  "handleRemoveChapterTranslations",
  "applyChapterTranslationVisibility",
];

function createRuntime(template: string, options: RuntimeOptions) {
  const definitions: string[] = [];
  const exported: string[] = [];
  for (const name of RUNTIME_FUNCTIONS) {
    const definition = extractFunction(template, name);
    if (!definition) continue;
    definitions.push(definition);
    exported.push(`${name}: ${name}`);
  }

  const posted: Array<{ type: string; data: Record<string, unknown> }> = [];
  const context: Record<string, unknown> = {
    clearTimeout,
    console: { error: () => {}, log: () => {} },
    currentSectionIndex: options.currentSectionIndex,
    document: options.document || { querySelectorAll: () => [] },
    postToRN: (type: string, data: Record<string, unknown>) => posted.push({ type, data }),
    Promise,
    setTimeout,
    view: {
      lastLocation: options.lastLocation,
      renderer: {
        getContents: () => options.contents.map((content) => ({ ...content, overlayer: null })),
        primaryIndex: options.primaryIndex,
        scrollToAnchor: options.scrollToAnchor,
      },
    },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(
    `${definitions.join("\n")}\nglobalThis.__exports = { ${exported.join(", ")} };`,
    context,
  );
  return {
    exports: context.__exports as Record<string, (...args: unknown[]) => unknown>,
    posted,
  };
}

describe("chapter translation targeting", () => {
  it("extracts paragraphs from the active chapter instead of the first loaded chapter", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const chapterOne = makeChapter(["Chapter one text"]);
    const chapterThree = makeChapter(["Chapter three text"]);
    const runtime = createRuntime(template, {
      contents: [
        { index: 0, doc: chapterOne },
        { index: 2, doc: chapterThree },
      ],
      currentSectionIndex: 2,
      primaryIndex: 2,
    });

    runtime.exports.handleGetChapterParagraphs();

    const result = runtime.posted.find((entry) => entry.type === "chapterParagraphs");
    expect(result?.data.paragraphs).toEqual([
      expect.objectContaining({ text: "Chapter three text" }),
    ]);
    expect(chapterThree.body.children[0].getAttribute("data-translate-id")).toBe("para_0");
    expect(chapterOne.body.children[0].getAttribute("data-translate-id")).toBeNull();
  });

  it("injects translations into the active chapter", async () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const chapterOne = makeChapter(["Chapter one text"]);
    const chapterThree = makeChapter(["Chapter three text"]);
    const runtime = createRuntime(template, {
      contents: [
        { index: 0, doc: chapterOne },
        { index: 2, doc: chapterThree },
      ],
      currentSectionIndex: 2,
      primaryIndex: 2,
    });

    runtime.exports.handleGetChapterParagraphs();
    await runtime.exports.handleInjectChapterTranslations(
      [{ paragraphId: "para_0", translatedText: "第三章译文" }],
      { originalVisible: true, translationVisible: true },
    );

    const translations = chapterThree.querySelectorAll(".readany-translation");
    expect(translations).toHaveLength(1);
    expect(translations[0].textContent).toBe("第三章译文");
    expect(chapterOne.querySelectorAll(".readany-translation")).toHaveLength(0);
  });

  it("restores the live reading range after injecting translations", async () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const chapter = makeChapter(["Chapter text"]);
    const savedRange = { startContainer: { ownerDocument: chapter } };
    const scrollToAnchor = vi.fn(async () => {});
    const runtime = createRuntime(template, {
      contents: [{ index: 2, doc: chapter }],
      currentSectionIndex: 2,
      lastLocation: { index: 2, range: savedRange },
      primaryIndex: 2,
      scrollToAnchor,
    });

    runtime.exports.handleGetChapterParagraphs();
    await runtime.exports.handleInjectChapterTranslations(
      [{ paragraphId: "para_0", translatedText: "译文" }],
      { originalVisible: true, translationVisible: true },
    );

    expect(scrollToAnchor).toHaveBeenCalledWith(savedRange);
  });

  it("removes translations and related attributes from every loaded chapter", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const docs = ["One", "Two", "Three", "Four"].map((name) => {
      const doc = makeChapter([`${name} original`]);
      const original = doc.body.children[0];
      original.setAttribute("data-translate-id", "para_0");
      original.setAttribute("data-original-hidden", "true");
      const translation = doc.createElement("div");
      translation.className = "readany-translation";
      translation.textContent = `${name} translation`;
      original.parentNode?.insertBefore(translation, original.nextSibling);
      const style = doc.createElement("style");
      style.id = "readany-chapter-translation-style";
      doc.head.appendChild(style);
      return doc;
    });
    const runtime = createRuntime(template, {
      contents: docs.map((doc, index) => ({ index, doc })),
      currentSectionIndex: 3,
      primaryIndex: 3,
    });

    runtime.exports.handleRemoveChapterTranslations();

    for (const doc of docs) {
      expect(doc.querySelectorAll(".readany-translation")).toHaveLength(0);
      expect(doc.getElementById("readany-chapter-translation-style")).toBeNull();
      const original = doc.querySelector("p");
      expect(original?.getAttribute("data-original-hidden")).toBeNull();
      expect(original?.getAttribute("data-translate-id")).toBeNull();
    }
  });

  it("returns the active renderer content and falls back to primary renderer content", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const chapterOne = makeChapter(["Chapter one text"]);
    const chapterThree = makeChapter(["Chapter three text"]);
    const runtime = createRuntime(template, {
      contents: [
        { index: 0, doc: chapterOne },
        { index: 2, doc: chapterThree },
      ],
      currentSectionIndex: 2,
      primaryIndex: 2,
    });

    expect(typeof runtime.exports.getActiveChapterContent).toBe("function");
    expect(runtime.exports.getCurrentRendererContent()).toMatchObject({
      doc: chapterThree,
      index: 2,
    });
    expect(runtime.exports.getActiveChapterDoc()).toBe(chapterThree);

    const fallbackRuntime = createRuntime(template, {
      contents: [
        { index: 3, doc: chapterOne },
        { index: 4, doc: chapterThree },
      ],
      currentSectionIndex: 99,
      primaryIndex: 3,
    });
    expect(fallbackRuntime.exports.getActiveChapterDoc()).toBe(chapterOne);
  });

  it("falls back to loaded iframes when the renderer has no content", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const iframeDoc = makeChapter(["Iframe chapter"]);
    const runtime = createRuntime(template, {
      contents: [],
      currentSectionIndex: 1,
      document: {
        querySelectorAll: (selector: string) =>
          selector === "iframe" ? [{ contentDocument: iframeDoc }] : [],
      },
      primaryIndex: 1,
    });

    expect(runtime.exports.getActiveChapterDoc()).toBe(iframeDoc);
    expect(runtime.exports.getLoadedChapterDocs()).toEqual([iframeDoc]);
  });

  it("applies translation visibility to every loaded chapter", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const docs = [0, 2].map((index) => {
      const doc = makeChapter([`Chapter ${index} original`]);
      const original = doc.body.children[0];
      original.setAttribute("data-translate-id", "para_0");
      const translation = doc.createElement("div");
      translation.className = "readany-translation";
      translation.textContent = `Chapter ${index} translation`;
      original.parentNode?.insertBefore(translation, original.nextSibling);
      return doc;
    });
    const runtime = createRuntime(template, {
      contents: docs.map((doc, index) => ({ index: index * 2, doc })),
      currentSectionIndex: 2,
      primaryIndex: 2,
    });

    expect(typeof runtime.exports.applyChapterTranslationVisibility).toBe("function");
    runtime.exports.applyChapterTranslationVisibility(false, true);

    for (const doc of docs) {
      const translation = doc.querySelector(".readany-translation");
      expect(translation?.getAttribute("data-hidden")).toBe("false");
      expect(translation?.getAttribute("data-solo")).toBe("true");
      expect(doc.querySelector("p")?.getAttribute("data-original-hidden")).toBe("true");
    }
  });

  it("keeps template, built reader and ReaderScreen on the active chapter helpers", () => {
    const template = readSource("packages/app-expo/assets/reader/reader.template.html");
    const builtReader = readSource("packages/app-expo/assets/reader/reader.html");
    const readerScreen = readSource("packages/app-expo/src/screens/ReaderScreen.tsx");

    for (const source of [template, builtReader]) {
      expect(source).toMatch(/function getActiveChapterDoc\(/);
      expect(source).toMatch(/function getLoadedChapterDocs\(/);
      expect(source).toMatch(/function applyChapterTranslationVisibility\(/);
      expect(source).toContain("window.doApplyChapterTranslationVisibility");
      for (const name of [
        "getVisibleTextSnippet",
        "doGetVisibleText",
        "getCurrentRendererContent",
        "handleGetChapterParagraphs",
        "handleInjectChapterTranslations",
        "handleRemoveChapterTranslations",
      ]) {
        const body = extractFunction(source, name);
        expect(body, name).toBeTruthy();
        expect(body).not.toMatch(/contents\[0\]/);
        expect(body).toMatch(/getActiveChapter|getLoadedChapterDocs/);
      }
      const injectBody = extractFunction(source, "handleInjectChapterTranslations");
      expect(injectBody).toMatch(/lastLocation/);
      expect(injectBody).toContain("scrollToAnchor");
    }
    expect(readerScreen).toContain("doApplyChapterTranslationVisibility");
    expect(readerScreen).not.toMatch(/contents\[0\]/);
    expect(readerScreen).not.toMatch(/goToCfi\s*:/);
  });
});
