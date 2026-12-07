// @vitest-environment jsdom
import { StrictMode, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WordWiseDictionary } from "../../wordwise/dictionary";
import { useSelectionTranslation } from "../useSelectionTranslation";

const dictionary: WordWiseDictionary = {
  v: 1,
  w: { pursue: ["追求", 3, "pəˈsjuː", "vt. 追赶，追求"] },
  i: { pursued: "pursue" },
};
const emptyDictionary: WordWiseDictionary = { v: 1, w: {}, i: {} };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

type Options = Parameters<typeof useSelectionTranslation>[0];
type State = ReturnType<typeof useSelectionTranslation>;

function createHost() {
  const root = createRoot(document.createElement("div"));
  let state: State;
  const defaults: Options = {
    text: "“pursued,”",
    targetLang: "zh-CN",
    loadDictionary: vi.fn().mockResolvedValue(dictionary),
    translateRemote: vi.fn().mockResolvedValue("远程译文"),
  };

  function Host(props: Options) {
    state = useSelectionTranslation(props);
    return null;
  }

  return {
    defaults,
    get state() {
      return state;
    },
    async render(overrides?: Partial<Options>) {
      const options = { ...defaults, ...overrides };
      await act(async () =>
        root.render(createElement(StrictMode, null, createElement(Host, options))),
      );
    },
    unmount() {
      act(() => root.unmount());
    },
  };
}

describe("useSelectionTranslation", () => {
  let host: ReturnType<typeof createHost>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = createHost();
  });

  afterEach(() => {
    host.unmount();
    vi.unstubAllGlobals();
  });

  it("shows a dictionary hit without a remote request until manually triggered", async () => {
    await host.render();
    expect(host.state.dictResult).toMatchObject({ word: "pursued", lemma: "pursue" });
    expect(host.state.dictChecking).toBe(false);
    expect(host.state.remoteRequested).toBe(false);
    expect(host.defaults.loadDictionary).toHaveBeenCalledTimes(1);
    expect(host.defaults.translateRemote).not.toHaveBeenCalled();

    await act(host.state.triggerRemote);
    expect(host.defaults.translateRemote).toHaveBeenCalledExactlyOnceWith("“pursued,”", "zh-CN");
    expect(host.state.remoteTranslation).toBe("远程译文");
    expect(host.state.dictResult?.gloss).toBe("追求");
  });

  it("clears a failed request's error before accepting a cached translation", async () => {
    const cached = Promise.resolve("缓存译文");
    const translateRemote = vi.fn().mockRejectedValueOnce(new Error("offline"));
    translateRemote.mockReturnValue(cached);
    await host.render({ translateRemote });

    await act(host.state.triggerRemote);
    expect(host.state.remoteError).toBe("offline");
    await act(host.state.triggerRemote);
    expect(host.state.remoteError).toBeNull();
    expect(host.state.remoteLoading).toBe(false);
    expect(host.state.remoteTranslation).toBe("缓存译文");
  });

  it.each(["hit", "miss", "error"] as const)(
    "handles a cold dictionary %s after a provider change without a second request",
    async (outcome) => {
      const lookup = deferred<WordWiseDictionary>();
      const loadDictionary = vi.fn(() => lookup.promise);
      await host.render({ loadDictionary });
      expect(host.state.dictChecking).toBe(true);

      const translateRemote = vi.fn().mockResolvedValue("新引擎译文");
      await host.render({ loadDictionary, translateRemote });
      await act(host.state.triggerRemote);
      expect(host.defaults.translateRemote).not.toHaveBeenCalled();

      await act(async () => {
        if (outcome === "error") lookup.reject(new Error("dictionary unavailable"));
        else lookup.resolve(outcome === "hit" ? dictionary : emptyDictionary);
      });

      expect(loadDictionary).toHaveBeenCalledTimes(1);
      expect(translateRemote).toHaveBeenCalledTimes(1);
      expect(host.state.remoteTranslation).toBe("新引擎译文");
      expect(host.state.dictChecking).toBe(false);
      expect(host.state.dictResult?.lemma ?? null).toBe(outcome === "hit" ? "pursue" : null);
    },
  );

  it.each(["miss", "error"] as const)(
    "automatically falls back on a dictionary %s",
    async (outcome) => {
      const loadDictionary = vi.fn();
      if (outcome === "error")
        loadDictionary.mockRejectedValue(new Error("dictionary unavailable"));
      else loadDictionary.mockResolvedValue(emptyDictionary);
      await host.render({ loadDictionary });
      expect(host.state.dictResult).toBeNull();
      expect(host.state.remoteTranslation).toBe("远程译文");
      expect(host.defaults.translateRemote).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["success", "error"] as const)(
    "ignores a stale %s after a newer response",
    async (outcome) => {
      const slow = deferred<string>();
      const fast = deferred<string>();
      const translateRemote = vi
        .fn()
        .mockReturnValueOnce(slow.promise)
        .mockReturnValueOnce(fast.promise);
      await host.render({ translateRemote });

      act(() => {
        void host.state.triggerRemote();
        void host.state.triggerRemote();
      });
      await act(async () => fast.resolve("最新译文"));
      await act(async () => {
        if (outcome === "error") slow.reject(new Error("stale failure"));
        else slow.resolve("过时译文");
      });
      expect(host.state.remoteTranslation).toBe("最新译文");
      expect(host.state.remoteError).toBeNull();
      expect(host.state.remoteLoading).toBe(false);
    },
  );

  it("keeps the newer request loading while an older failure settles", async () => {
    const older = deferred<string>();
    const newer = deferred<string>();
    const translateRemote = vi
      .fn()
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    await host.render({ translateRemote });
    act(() => {
      void host.state.triggerRemote();
      void host.state.triggerRemote();
    });

    await act(async () => older.reject(new Error("stale failure")));
    expect(host.state.remoteLoading).toBe(true);
    expect(host.state.remoteError).toBeNull();

    await act(async () => newer.reject(new Error("latest failure")));
    expect(host.state.remoteLoading).toBe(false);
    expect(host.state.remoteError).toBe("latest failure");
  });

  it("rejects stale dictionary and remote results after the text and target change", async () => {
    const lookup = deferred<WordWiseDictionary>();
    const older = deferred<string>();
    const loadDictionary = vi.fn(() => lookup.promise);
    const translateRemote = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValue("new");
    await host.render({ loadDictionary, translateRemote });
    act(() => {
      void host.state.triggerRemote();
    });

    await host.render({ text: "  a\nphrase  ", targetLang: "en", loadDictionary, translateRemote });
    expect(translateRemote).toHaveBeenLastCalledWith("a phrase", "en");
    expect(loadDictionary).toHaveBeenCalledTimes(1);
    await act(async () => {
      lookup.resolve(dictionary);
      older.resolve("old");
    });
    expect(host.state.dictResult).toBeNull();
    expect(host.state.remoteTranslation).toBe("new");
  });
});
