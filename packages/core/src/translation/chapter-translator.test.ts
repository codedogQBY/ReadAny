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

import { type ChapterParagraph, translateChapter } from "./chapter-translator";

function abortError(): Error {
  const error = new Error("Translation aborted");
  error.name = "AbortError";
  return error;
}

const paragraphs: ChapterParagraph[] = [
  { id: "p0", text: "first paragraph text", tagName: "p" },
  { id: "p1", text: "second paragraph text", tagName: "p" },
];

describe("translateChapter cancellation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getFromCache.mockResolvedValue(null);
    mocks.storeInCache.mockResolvedValue(undefined);
  });

  it("passes the abort signal to the provider and rejects with AbortError", async () => {
    mocks.aiTranslateBatch.mockImplementation(async (...args: unknown[]) => {
      const signal = args[7] as AbortSignal | undefined;
      if (!signal) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error("provider called without AbortSignal");
      }
      return new Promise<string[]>((_resolve, reject) => {
        const onAbort = () => reject(abortError());
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      });
    });

    const controller = new AbortController();
    const promise = translateChapter({
      paragraphs,
      sourceLang: "AUTO",
      targetLang: "zh-CN",
      charsPerChunk: 5,
      concurrency: 1,
      signal: controller.signal,
      config: {
        provider: { id: "ai", name: "AI", apiKey: "key", model: "model" },
      } as never,
    });

    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.aiTranslateBatch).toHaveBeenCalledTimes(1);
    expect(mocks.aiTranslateBatch.mock.calls[0]?.[7]).toBe(controller.signal);
  });
});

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

  it("does not emit progress or chunks after aborting during cache writes", async () => {
    const onProgress = vi.fn();
    const onChunkComplete = vi.fn();
    mocks.microsoftTranslate.mockResolvedValue(["你好"]);
    mocks.storeInCache.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const controller = new AbortController();
    const promise = translateChapter({
      paragraphs: [{ id: "p0", text: "hello", tagName: "p" }],
      sourceLang: "AUTO",
      targetLang: "zh-CN",
      signal: controller.signal,
      onProgress,
      onChunkComplete,
      config: {
        provider: { id: "microsoft", name: "Microsoft" },
      } as never,
    });

    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(onChunkComplete).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress.mock.calls[0]?.[0]?.translatedChars).toBe(0);
  });
});

describe("translateChapter error propagation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getFromCache.mockResolvedValue(null);
    mocks.storeInCache.mockResolvedValue(undefined);
  });

  it("rejects when a provider chunk fails instead of returning empty translations", async () => {
    mocks.aiTranslateBatch.mockRejectedValue(new Error("AI API error (400): Model does not exist"));
    const onProgress = vi.fn();
    const onChunkComplete = vi.fn();

    await expect(
      translateChapter({
        paragraphs,
        sourceLang: "AUTO",
        targetLang: "zh-CN",
        charsPerChunk: 5,
        concurrency: 1,
        onProgress,
        onChunkComplete,
        config: {
          provider: { id: "ai", name: "AI", apiKey: "key", model: "missing-model" },
        } as never,
      }),
    ).rejects.toThrow("AI API error (400)");

    expect(mocks.storeInCache).not.toHaveBeenCalled();
    expect(onChunkComplete).not.toHaveBeenCalled();
  });

  it("stops remaining chunks and callbacks after the first concurrent failure", async () => {
    const onProgress = vi.fn();
    const onChunkComplete = vi.fn();
    let calls = 0;

    mocks.aiTranslateBatch.mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        throw new Error("first chunk failed");
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      return ["late translation"];
    });

    const promise = translateChapter({
      paragraphs: [
        { id: "p0", text: "aaaaa", tagName: "p" },
        { id: "p1", text: "bbbbb", tagName: "p" },
        { id: "p2", text: "ccccc", tagName: "p" },
      ],
      sourceLang: "AUTO",
      targetLang: "zh-CN",
      charsPerChunk: 5,
      concurrency: 2,
      onProgress,
      onChunkComplete,
      config: {
        provider: { id: "ai", name: "AI", apiKey: "key", model: "model" },
      } as never,
    });

    await expect(promise).rejects.toThrow("first chunk failed");
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(mocks.aiTranslateBatch).toHaveBeenCalledTimes(2);
    expect(mocks.storeInCache).not.toHaveBeenCalled();
    expect(onChunkComplete).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(1);
  });
});
