import { beforeAll, describe, expect, it, vi } from "vitest";

type NavigationTarget = { index: number; anchor?: unknown };

let View: new () => unknown;

beforeAll(async () => {
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("customElements", {
    get: () => undefined,
    define: () => {},
  });
  vi.stubGlobal("NodeFilter", {
    SHOW_ELEMENT: 1,
    SHOW_TEXT: 4,
    SHOW_CDATA_SECTION: 8,
  });
  vi.stubGlobal("Node", { TEXT_NODE: 3, ELEMENT_NODE: 1 });
  ({ View } = (await import("../../../../foliate-js/view.js")) as {
    View: new () => unknown;
  });
});

function createView() {
  const calls = {
    goTo: [] as unknown[],
    resolveHref: [] as unknown[],
    pushState: [] as unknown[],
  };
  const book = {
    resolveHref: (href: unknown) => {
      calls.resolveHref.push(href);
      return href === "chapter 1.xhtml" ? { index: 2 } : null;
    },
  };
  const view = Object.create(View.prototype) as {
    book: typeof book;
    renderer: { goTo: (target: unknown) => Promise<void> };
    history: { pushState: (target: unknown) => void };
    goTo: (target: unknown) => Promise<NavigationTarget | undefined>;
  };
  view.book = book;
  view.renderer = {
    goTo: async (target: unknown) => {
      calls.goTo.push(target);
      if (!target || typeof (target as NavigationTarget).index !== "number") {
        throw new TypeError("Invalid navigation target");
      }
    },
  };
  view.history = {
    pushState: (target: unknown) => {
      calls.pushState.push(target);
    },
  };
  return { view, calls };
}

describe("foliate View.goTo targets", () => {
  it("navigates to a numeric section index instead of decoding it into a string", async () => {
    const { view, calls } = createView();

    const resolved = await view.goTo(5);

    expect(calls.goTo).toEqual([{ index: 5 }]);
    expect(resolved).toEqual({ index: 5 });
  });

  it("accepts the resolved { index } object used by mobile goToSection", async () => {
    const { view, calls } = createView();

    const resolved = await view.goTo({ index: 7 });

    expect(calls.goTo).toEqual([{ index: 7 }]);
    expect(resolved).toEqual({ index: 7 });
  });

  it("still percent-decodes string hrefs", async () => {
    const { view, calls } = createView();

    const resolved = await view.goTo("chapter%201.xhtml");

    expect(calls.resolveHref).toEqual(["chapter 1.xhtml"]);
    expect(calls.goTo).toEqual([{ index: 2 }]);
    expect(resolved).toEqual({ index: 2 });
  });

  it("passes malformed percent-encoded hrefs through instead of rejecting", async () => {
    const { view } = createView();

    await expect(view.goTo("chapter%ZZ.xhtml")).resolves.toBeUndefined();
  });
});
