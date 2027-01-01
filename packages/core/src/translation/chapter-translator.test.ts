import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  aiTranslateBatch: vi.fn(),
  deeplTranslate: vi.fn(),
  microsoftTranslate: vi.fn(),
  getFromCache: vi.fn(),
  storeInCache: vi.fn(),
}));

vi.mock("./cache", () => ({
  getFromCache: mocks.getFromCache,
  storeInCache: mocks.storeInCache,
}));

vi.mock("./providers", () => ({
  aiTranslateBatch: mocks.aiTranslateBatch,
  deeplTranslate: mocks.deeplTranslate,
  microsoftTranslate: mocks.microsoftTranslate,
}));

import { translateChapter } from "./chapter-translator";

describe("translateChapter translation cache persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getFromCache.mockResolvedValue(null);
    mocks.storeInCache.mockResolvedValue(undefined);
  });

  it("waits for paragraph cache writes before resolving", async () => {
    let cacheWritten = false;
    mocks.microsoftTranslate.mockResolvedValue(["你好"]);
    mocks.storeInCache.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      cacheWritten = true;
    });

    await translateChapter({
      paragraphs: [{ id: "p0", text: "hello", tagName: "p" }],
      sourceLang: "AUTO",
      targetLang: "zh-CN",
      config: {
        provider: { id: "microsoft", name: "Microsoft" },
      } as never,
    });

    expect(mocks.storeInCache).toHaveBeenCalledWith("hello", "你好", "AUTO", "zh-CN", "microsoft");
    expect(cacheWritten).toBe(true);
  });
});
