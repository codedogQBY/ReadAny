import { afterEach, describe, expect, it, vi } from "vitest";
import type { AIEndpoint } from "../../types";
import { detectProviderFromUrl, getProviderConfig, prepareEndpointUpdate } from "../../utils/api";
import { createChatModelFromEndpoint } from "../llm-provider";
import { testAIEndpoint } from "../test-endpoint";

const endpoint: AIEndpoint = {
  id: "reading",
  provider: "llmhub",
  name: "LLM Hub",
  baseUrl: "",
  apiKey: "test-key",
  models: [],
  modelsFetched: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LLM Hub", () => {
  it("recognizes the API host and resets credentials on a provider change", () => {
    const preset = getProviderConfig("llmhub");
    expect(preset.apiKeyUrl).toBe("https://www.llmhub.com.cn/keys");
    expect(detectProviderFromUrl(preset.defaultBaseUrl)).toBe("llmhub");
    expect(detectProviderFromUrl("https://api.llmhub.com.cn.example.org")).toBe("custom");
    expect(detectProviderFromUrl("https://example.org/api.llmhub.com.cn")).toBe("custom");
    const old = { ...endpoint, provider: "openai" as const, models: ["old"] };
    expect(prepareEndpointUpdate(old, { provider: "llmhub" }).patch).toMatchObject({
      baseUrl: "https://api.llmhub.com.cn/v1",
      apiKey: "",
      models: [],
    });
  });

  it("rejects a blank key before fetching models", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(testAIEndpoint({ ...endpoint, apiKey: " " })).rejects.toThrow("API key not set");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("tests and chats with a compatible model from the authenticated catalog", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: [
            { id: "a", supported_endpoint_types: ["openai-response"] },
            { id: "gemini-3-pro-image", supported_endpoint_types: ["openai"] },
            { id: "gemini-nano-banana", supported_endpoint_types: ["openai"] },
            { id: "qwen4-max", supported_endpoint_types: ["openai-response", "openai"] },
          ],
        }),
      )
      .mockImplementation(async () =>
        Response.json({ choices: [{ message: { role: "assistant", content: "OK" } }] }),
      );
    vi.stubGlobal("fetch", fetch);

    const result = await testAIEndpoint(endpoint);
    expect(result).toMatchObject({ testedModel: "qwen4-max", modelCount: 1 });
    const chat = await createChatModelFromEndpoint(endpoint, "qwen4-max", { streaming: false });
    await chat.invoke("Summarize this sentence.");

    const chatUrl = "https://api.llmhub.com.cn/v1/chat/completions";
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://api.llmhub.com.cn/v1/models",
      chatUrl,
      chatUrl,
    ]);
    for (const [, init] of fetch.mock.calls) {
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-key");
      if (init.body) expect(JSON.parse(init.body).model).toBe("qwen4-max");
    }
  });

  it("does not send a prompt when discovery returns only unsupported models", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ data: [{ id: "other", supported_endpoint_types: ["openai-response"] }] }),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(testAIEndpoint(endpoint)).rejects.toThrow("No model available");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
