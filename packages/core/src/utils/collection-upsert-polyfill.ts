type CollectionPrototype = {
  has(key: unknown): boolean;
  get(key: unknown): unknown;
  set(key: unknown, value: unknown): unknown;
  getOrInsert?: (key: unknown, value: unknown) => unknown;
  getOrInsertComputed?: (key: unknown, callback: (key: unknown) => unknown) => unknown;
};

function installUpsertMethods(prototype: CollectionPrototype): void {
  if (typeof prototype.getOrInsert !== "function") {
    Object.defineProperty(prototype, "getOrInsert", {
      configurable: true,
      writable: true,
      value(this: CollectionPrototype, key: unknown, value: unknown) {
        if (this.has(key)) return this.get(key);
        this.set(key, value);
        return value;
      },
    });
  }

  if (typeof prototype.getOrInsertComputed !== "function") {
    Object.defineProperty(prototype, "getOrInsertComputed", {
      configurable: true,
      writable: true,
      value(this: CollectionPrototype, key: unknown, callback: (key: unknown) => unknown) {
        if (typeof callback !== "function") {
          throw new TypeError("getOrInsertComputed callback must be a function");
        }
        if (this.has(key)) return this.get(key);
        const value = callback(key);
        this.set(key, value);
        return value;
      },
    });
  }
}

/**
 * Install minimal TC39 collection upsert methods (`getOrInsert` /
 * `getOrInsertComputed`) when the host runtime does not provide them.
 *
 * PDF.js 5.x uses these methods directly; older WebKit/WebView runtimes
 * (for example macOS 10.15 WKWebView) do not implement them, and bundled
 * builds can drop PDF.js's own polyfill side effect, causing PDF import and
 * opening to fail with "getOrInsertComputed is not a function".
 */
export function installCollectionUpsertPolyfills(): void {
  installUpsertMethods(Map.prototype as unknown as CollectionPrototype);
  installUpsertMethods(WeakMap.prototype as unknown as CollectionPrototype);
}
