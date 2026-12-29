import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => {
  const state = {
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
  };

  return { react, state };
});

const actions = vi.hoisted(() => ({
  startSession: vi.fn(),
  pauseSession: vi.fn(),
  resumeSession: vi.fn(),
  stopSession: vi.fn(),
  updateActiveTime: vi.fn(),
  saveCurrentSession: vi.fn(async () => {}),
}));

vi.mock("react", () => harness.react);

vi.mock("../../stores/app-store", () => {
  const useAppStore = Object.assign(
    (selector: (state: { activeTabId: string }) => unknown) => selector({ activeTabId: "tab-1" }),
    { getState: () => ({ activeTabId: "tab-1" }) },
  );
  return { useAppStore };
});

vi.mock("../../stores/reading-session-store", () => ({
  useReadingSessionStore: () => actions,
}));

vi.mock("../../stores/sync-store", () => ({
  useSyncStore: { getState: () => ({ status: "idle" }) },
}));

import {
  setSessionEventSource,
  useReadingSession,
  webSessionEventSource,
} from "../use-reading-session";

let visibilityCallback: ((visible: boolean) => void) | undefined;
let activityCallback: (() => void) | undefined;

function installSource() {
  setSessionEventSource({
    subscribeActivity(callback) {
      activityCallback = callback;
      return () => {};
    },
    subscribeVisibility(callback) {
      visibilityCallback = callback;
      return () => {};
    },
    subscribeBeforeUnload() {
      return () => {};
    },
  });
}

function renderHook(bookId = "book-1", tabId = "tab-1") {
  harness.state.cursor = 0;
  harness.state.hookStates = [];
  harness.state.effectCleanups = new Map();
  harness.state.pendingEffects = [];
  const result = useReadingSession(bookId, tabId);
  const pending = harness.state.pendingEffects;
  harness.state.pendingEffects = [];
  for (const entry of pending) {
    const cleanup = harness.state.effectCleanups.get(entry.index);
    if (typeof cleanup === "function") cleanup();
    const nextCleanup = entry.effect();
    harness.state.effectCleanups.set(entry.index, nextCleanup);
  }
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T08:00:00.000Z"));
  for (const spy of Object.values(actions)) spy.mockClear();
  visibilityCallback = undefined;
  activityCallback = undefined;
  installSource();
});

afterEach(() => {
  setSessionEventSource(webSessionEventSource);
  vi.useRealTimers();
});

describe("useReadingSession", () => {
  it("accumulates elapsed active time instead of a fixed one second per tick", () => {
    renderHook();

    vi.advanceTimersByTime(1000);
    vi.setSystemTime(Date.now() + 20_000);
    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(1000);

    expect(actions.updateActiveTime.mock.calls.map((call) => call[0])).toEqual([1000, 5000, 1000]);
  });

  it("keeps the full tick interval when activity events fire between ticks", () => {
    renderHook();

    vi.advanceTimersByTime(600);
    activityCallback?.();
    vi.advanceTimersByTime(100);
    activityCallback?.();
    vi.advanceTimersByTime(300);
    vi.advanceTimersByTime(250);
    activityCallback?.();
    vi.advanceTimersByTime(750);

    expect(actions.updateActiveTime.mock.calls.map((call) => call[0])).toEqual([1000, 1000]);
  });

  it("does not count background time after returning to the foreground", () => {
    renderHook();

    visibilityCallback?.(false);
    vi.advanceTimersByTime(60_000);
    visibilityCallback?.(true);
    vi.advanceTimersByTime(1000);

    expect(actions.updateActiveTime).toHaveBeenCalledTimes(1);
    expect(actions.updateActiveTime).toHaveBeenCalledWith(1000);
  });

  it("saves immediately when hidden and resumes tracking when visible again", () => {
    renderHook();
    expect(actions.startSession).toHaveBeenCalledWith("book-1");

    visibilityCallback?.(false);
    expect(actions.pauseSession).toHaveBeenCalledTimes(1);
    expect(actions.saveCurrentSession).toHaveBeenCalledTimes(1);

    visibilityCallback?.(true);
    expect(actions.resumeSession).toHaveBeenCalledTimes(1);
  });

  it("auto-saves every minute while active", () => {
    renderHook();

    vi.advanceTimersByTime(59_000);
    expect(actions.saveCurrentSession).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(actions.saveCurrentSession).toHaveBeenCalledTimes(1);
  });
});
