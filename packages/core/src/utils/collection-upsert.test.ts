import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installCollectionUpsertPolyfills } from "./collection-upsert-polyfill";

type UpsertPrototype = {
  getOrInsert?: (key: unknown, value: unknown) => unknown;
  getOrInsertComputed?: (key: unknown, callback: (key: unknown) => unknown) => unknown;
};

const targets = [Map.prototype, WeakMap.prototype] as unknown as UpsertPrototype[];
const savedDescriptors = targets.map((target) => ({
  target,
  getOrInsert: Object.getOwnPropertyDescriptor(target, "getOrInsert"),
  getOrInsertComputed: Object.getOwnPropertyDescriptor(target, "getOrInsertComputed"),
}));

function restorePrototypes() {
  for (const { target, getOrInsert, getOrInsertComputed } of savedDescriptors) {
    for (const [name, descriptor] of [
      ["getOrInsert", getOrInsert],
      ["getOrInsertComputed", getOrInsertComputed],
    ] as const) {
      if (descriptor) {
        Object.defineProperty(target, name, descriptor);
      } else {
        Reflect.deleteProperty(target, name);
      }
    }
  }
}

function removePrototypeMethods() {
  for (const target of targets) {
    Reflect.deleteProperty(target, "getOrInsert");
    Reflect.deleteProperty(target, "getOrInsertComputed");
  }
}

describe("installCollectionUpsertPolyfills", () => {
  beforeEach(removePrototypeMethods);
  afterEach(restorePrototypes);

  it("installs missing Map and WeakMap upsert methods", () => {
    installCollectionUpsertPolyfills();

    for (const target of targets) {
      expect(typeof target.getOrInsert).toBe("function");
      expect(typeof target.getOrInsertComputed).toBe("function");
    }
  });

  it("matches Map getOrInsert semantics", () => {
    installCollectionUpsertPolyfills();
    const map = new Map<string, number>();

    const first = (map as unknown as UpsertPrototype).getOrInsert?.("count", 1);
    const existing = (map as unknown as UpsertPrototype).getOrInsert?.("count", 2);

    expect(first).toBe(1);
    expect(existing).toBe(1);
    expect(map.get("count")).toBe(1);
  });

  it("calls the Map getOrInsertComputed callback only for missing keys", () => {
    installCollectionUpsertPolyfills();
    const map = new Map<string, string>();
    const compute = vi.fn((key: unknown) => `value:${String(key)}`);

    const first = (map as unknown as UpsertPrototype).getOrInsertComputed?.("a", compute);
    const existing = (map as unknown as UpsertPrototype).getOrInsertComputed?.("a", compute);

    expect(first).toBe("value:a");
    expect(existing).toBe("value:a");
    expect(compute).toHaveBeenCalledTimes(1);
    expect(map.get("a")).toBe("value:a");
  });

  it("supports WeakMap keys and returns computed values", () => {
    installCollectionUpsertPolyfills();
    const key = {};
    const weakMap = new WeakMap<object, number>();
    const compute = vi.fn(() => 7);

    const inserted = (weakMap as unknown as UpsertPrototype).getOrInsertComputed?.(key, compute);
    const existing = (weakMap as unknown as UpsertPrototype).getOrInsertComputed?.(key, compute);

    expect(inserted).toBe(7);
    expect(existing).toBe(7);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(weakMap.get(key)).toBe(7);
  });

  it("does not overwrite existing implementations", () => {
    const custom = vi.fn(() => "custom");
    Object.defineProperty(Map.prototype, "getOrInsertComputed", {
      value: custom,
      configurable: true,
      writable: true,
    });

    installCollectionUpsertPolyfills();

    expect((Map.prototype as unknown as UpsertPrototype).getOrInsertComputed).toBe(custom);
  });
});
