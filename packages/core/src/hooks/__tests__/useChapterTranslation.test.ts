import { describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => {
  const state = {
    dirty: false,
    cursor: 0,
    effectCleanups: new Map<number, undefined | (() => void)>(),
    hookStates: [] as unknown[],
    pendingEffects: [] as Array<{
      deps?: unknown[];
      effect: () => undefined | (() => void);
      index: number;
    }>,
  };

  function depsEqual(a?: unknown[], b?: unknown[]): boolean {
    if (!a || !b) return a === b;
    return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  }

  const react = {
    useCallback<T>(fn: T, deps?: unknown[]): T {
      const index = state.cursor++;
      const previous = state.hookStates[index] as { deps?: unknown[]; fn: T } | undefined;
      if (previous && depsEqual(previous.deps, deps)) return previous.fn;
      state.hookStates[index] = { deps, fn };
      return fn;
    },
    useEffect(effect: () => undefined | (() => void), deps?: unknown[]) {
      const index = state.cursor++;
      const previous = state.hookStates[index] as { deps?: unknown[] } | undefined;
      const changed = !previous || !depsEqual(previous.deps, deps);
      state.hookStates[index] = { deps };
      if (changed) state.pendingEffects.push({ deps, effect, index });
    },
    useRef<T>(initial: T): { current: T } {
      const index = state.cursor++;
      if (!(index in state.hookStates)) {
        state.hookStates[index] = { current: initial };
      }
      return state.hookStates[index] as { current: T };
    },
    useState<T>(initial: T | (() => T)): [T, (next: T | ((previous: T) => T)) => void] {
      const index = state.cursor++;
      if (!(index in state.hookStates)) {
        state.hookStates[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((previous: T) => T)) => {
        const current = state.hookStates[index] as T;
        const value = typeof next === "function" ? (next as (previous: T) => T)(current) : next;
        if (!Object.is(value, current)) {
          state.hookStates[index] = value;
          state.dirty = true;
        }
      };
      return [state.hookStates[index] as T, setState];
    },
  };

  return { react, state };
});

const mocks = vi.hoisted(() => ({
  clearChapterCache: vi.fn(async () => {}),
  getChapterTranslationSettings: vi.fn(async () => null),
  getFromCache: vi.fn(async () => "【译】cached"),
  isChapterFullyCached: vi.fn(async () => true),
  markChapterFullyCached: vi.fn(async () => {}),
  translateChapter: vi.fn(async () => []),
  updateChapterTranslationSettings: vi.fn(async () => {}),
}));

vi.mock("react", () => harness.react);

vi.mock("../../stores/settings-store", () => ({
  useSettingsStore: (selector: (state: unknown) => unknown) =>
    selector({
      aiConfig: { activeEndpointId: "endpoint-1", activeModel: "model-1", endpoints: [] },
      translationConfig: { provider: { id: "ai" }, targetLang: "zh-CN" },
    }),
}));

vi.mock("../../translation/cache", () => ({ getFromCache: mocks.getFromCache }));

vi.mock("../../translation/chapter-cache", () => ({
  clearChapterCache: mocks.clearChapterCache,
  getChapterTranslationSettings: mocks.getChapterTranslationSettings,
  isChapterFullyCached: mocks.isChapterFullyCached,
  markChapterFullyCached: mocks.markChapterFullyCached,
  updateChapterTranslationSettings: mocks.updateChapterTranslationSettings,
}));

vi.mock("../../translation/chapter-translator", () => ({
  translateChapter: mocks.translateChapter,
}));

import { useChapterTranslation } from "../useChapterTranslation";

type HookOptions = Parameters<typeof useChapterTranslation>[0];

let currentOptions: HookOptions;
let currentResult: ReturnType<typeof useChapterTranslation>;

function renderOnce() {
  harness.state.cursor = 0;
  harness.state.pendingEffects = [];
  currentResult = useChapterTranslation(currentOptions);
  const pending = harness.state.pendingEffects;
  harness.state.pendingEffects = [];
  for (const entry of pending) {
    const cleanup = harness.state.effectCleanups.get(entry.index);
    if (typeof cleanup === "function") cleanup();
    const nextCleanup = entry.effect();
    harness.state.effectCleanups.set(entry.index, nextCleanup);
  }
}

async function flush() {
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (harness.state.dirty) {
      harness.state.dirty = false;
      renderOnce();
    }
  }
}

function renderHook(initialOptions: HookOptions) {
  harness.state.hookStates = [];
  harness.state.effectCleanups = new Map();
  harness.state.dirty = false;
  currentOptions = initialOptions;
  renderOnce();
  return {
    get current() {
      return currentResult;
    },
    setOptions(next: HookOptions) {
      currentOptions = next;
      harness.state.dirty = true;
    },
  };
}

describe("useChapterTranslation auto-restore", () => {
  it("keeps a removed chapter cleared until the reader moves to another section", async () => {
    const injectTranslations = vi.fn();
    const removeTranslations = vi.fn();
    const baseOptions = {
      aiConfig: { activeEndpointId: "endpoint-1", activeModel: "model-1", endpoints: [] },
      bookId: "book-1",
      getParagraphs: async () => [{ id: "para_0", tagName: "p", text: "Gamma paragraph" }],
      injectTranslations,
      ready: true,
      removeTranslations,
      sectionIndex: 3,
      translationConfig: { provider: { id: "ai" }, targetLang: "zh-CN" },
    } as unknown as HookOptions;

    const hook = renderHook(baseOptions);
    await flush();

    expect(injectTranslations).toHaveBeenCalledTimes(1);
    expect(hook.current.state.status).toBe("complete");

    await hook.current.reset();
    await flush();

    expect(removeTranslations).toHaveBeenCalledTimes(1);
    expect(hook.current.state.status).toBe("idle");
    expect(injectTranslations).toHaveBeenCalledTimes(1);

    hook.setOptions({ ...baseOptions, ready: false, sectionIndex: 4 } as HookOptions);
    await flush();
    hook.setOptions({ ...baseOptions, ready: true, sectionIndex: 4 } as HookOptions);
    await flush();

    expect(injectTranslations).toHaveBeenCalledTimes(2);
    expect(hook.current.state.status).toBe("complete");
  });

  it("does not mark a cancelled translation as fully cached", async () => {
    mocks.markChapterFullyCached.mockClear();
    mocks.translateChapter.mockClear();
    mocks.translateChapter.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return [];
    });

    const removeTranslations = vi.fn();
    const hook = renderHook({
      aiConfig: { activeEndpointId: "endpoint-1", activeModel: "model-1", endpoints: [] },
      bookId: "book-1",
      getParagraphs: async () => [{ id: "para_0", tagName: "p", text: "Gamma paragraph" }],
      injectTranslations: vi.fn(),
      ready: false,
      removeTranslations,
      sectionIndex: 3,
      translationConfig: { provider: { id: "ai" }, targetLang: "zh-CN" },
    } as unknown as HookOptions);

    const startPromise = hook.current.startTranslation();
    await new Promise((resolve) => setTimeout(resolve, 1));
    hook.current.cancelTranslation();
    await startPromise;
    await flush();

    expect(hook.current.state.status).toBe("complete");
    expect(mocks.translateChapter).toHaveBeenCalledTimes(1);
    expect(mocks.markChapterFullyCached).not.toHaveBeenCalled();
  });

  it("waits for chapter cache marker before reporting complete", async () => {
    let marked = false;
    const paragraphs = [{ id: "para_0", tagName: "p", text: "Alpha paragraph" }];
    mocks.translateChapter.mockResolvedValue([
      { paragraphId: "para_0", originalText: "Alpha paragraph", translatedText: "甲段落" },
    ] as never);
    mocks.markChapterFullyCached.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      marked = true;
    });

    const hook = renderHook({
      aiConfig: { activeEndpointId: "endpoint-1", activeModel: "model-1", endpoints: [] },
      bookId: "book-1",
      getParagraphs: async () => paragraphs,
      injectTranslations: vi.fn(),
      ready: false,
      removeTranslations: vi.fn(),
      sectionIndex: 0,
      translationConfig: { provider: { id: "ai" }, targetLang: "zh-CN" },
    } as unknown as HookOptions);

    await hook.current.startTranslation();

    expect(mocks.markChapterFullyCached).toHaveBeenCalledWith("book-1", 0, "zh-CN");
    expect(marked).toBe(true);
  });
});
