import { afterEach, describe, expect, it, vi } from "vitest";
import {
  aiTranslate,
  aiTranslateBatch,
  buildAITranslationPrompt,
  deeplTranslate,
  googleTranslate,
  toMicrosoftLangCode,
} from "./providers";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildAITranslationPrompt", () => {
  it("asks AI to translate classical Chinese into modern vernacular Chinese", () => {
    const prompt = buildAITranslationPrompt("AUTO", "zh-CN");

    expect(prompt).toContain("Classical/Literary Chinese");
    expect(prompt).toContain("modern vernacular Simplified Chinese");
    expect(prompt).toContain("学而不思则罔，思而不学则殆");
    expect(prompt).toContain("not the original sentence");
    expect(prompt).toContain("Do not mention source, author, title");
    expect(prompt).toContain("most likely modern meaning in context");
  });

  it("keeps numbered output requirements for batch translation", () => {
    const prompt = buildAITranslationPrompt("AUTO", "zh-CN", { numbered: true });

    expect(prompt).toContain('keep the same numbering format "N. translation"');
    expect(prompt).toContain("Do not add any explanation");
  });
});

describe("Microsoft translator", () => {
  it("normalizes Chinese language variants to Microsoft script codes", () => {
    expect(toMicrosoftLangCode("zh-CN")).toBe("zh-Hans");
    expect(toMicrosoftLangCode("zh-cn")).toBe("zh-Hans");
    expect(toMicrosoftLangCode("zh_Hans")).toBe("zh-Hans");
    expect(toMicrosoftLangCode("zh")).toBe("zh-Hans");
    expect(toMicrosoftLangCode("zh-TW")).toBe("zh-Hant");
    expect(toMicrosoftLangCode("zh_hant")).toBe("zh-Hant");
    expect(toMicrosoftLangCode("ja")).toBe("ja");
  });

  it("uses the keyless Google endpoint and parses translation segments", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify([[["你好", "hello"]], null, "en"]), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(googleTranslate(["hello"], "AUTO", "zh-CN")).resolves.toEqual(["你好"]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const requestUrl = new URL(url);
    expect(requestUrl.hostname).toBe("translate.googleapis.com");
    expect(requestUrl.searchParams.get("sl")).toBe("auto");
    expect(requestUrl.searchParams.get("tl")).toBe("zh-cn");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("AI batch translation cancellation", () => {
  it("forwards the caller AbortSignal to fetch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "1. 甲\n2. 乙" } }] }), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    await expect(
      aiTranslateBatch(
        ["a", "b"],
        "AUTO",
        "zh-CN",
        "key",
        "https://api.openai.com/v1",
        "gpt-4o-mini",
        false,
        controller.signal,
      ),
    ).resolves.toEqual(["甲", "乙"]);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.signal).toBe(controller.signal);
  });
});

describe("DeepL translator", () => {
  it("sends official DeepL requests with a serialized form body", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ translations: [{ text: "你好" }] }), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(deeplTranslate(["hello"], "AUTO", "zh-CN", "test-key")).resolves.toEqual(["你好"]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api-free.deepl.com/v2/translate");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "DeepL-Auth-Key test-key",
    });
    expect(typeof init.body).toBe("string");
    const params = new URLSearchParams(init.body as string);
    expect(params.getAll("text")).toEqual(["hello"]);
    expect(params.get("target_lang")).toBe("ZH-HANS");
    expect(params.has("source_lang")).toBe(false);
  });
});

describe("AI translation error propagation", () => {
  it("rejects instead of returning empty strings when individual requests fail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(JSON.stringify({ code: 20012, message: "Model does not exist" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    await expect(
      aiTranslate(
        ["first", "second"],
        "AUTO",
        "zh-CN",
        "key",
        "https://example.com/v1",
        "missing-model",
      ),
    ).rejects.toThrow("AI API error (400)");
  });
});
