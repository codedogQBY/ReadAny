import { describe, expect, it } from "vitest";
import {
  PROVIDER_CONFIGS,
  buildAnthropicApiUrl,
  buildOpenAICompatibleUrl,
  buildProviderModelsUrl,
  detectProviderFromUrl,
  ensureUrlProtocol,
  formatApiHost,
  getDefaultBaseUrl,
  getProviderConfig,
  isOllamaEmbeddingEndpointUrl,
  normalizeEmbeddingEndpointUrl,
  providerRequiresApiKey,
  providerSupportsExactRequestUrl,
  resolveProviderBaseUrl,
  testEmbeddingEndpoint,
} from "./api";

describe("AI API URL helpers", () => {
  it("appends /v1 for OpenAI-compatible root URLs", () => {
    expect(resolveProviderBaseUrl("openai", "https://api.openai.com")).toBe(
      "https://api.openai.com/v1",
    );
    expect(resolveProviderBaseUrl("lmstudio", "http://localhost:1234")).toBe(
      "http://localhost:1234/v1",
    );
  });

  it("strips console-like dashboard paths before appending /v1", () => {
    expect(resolveProviderBaseUrl("openai", "https://elysiver.h-e.top/console")).toBe(
      "https://elysiver.h-e.top/v1",
    );
    expect(resolveProviderBaseUrl("custom", "https://example.com/proxy/console")).toBe(
      "https://example.com/proxy/v1",
    );
    expect(buildProviderModelsUrl("openai", "https://elysiver.h-e.top/console")).toBe(
      "https://elysiver.h-e.top/v1/models",
    );
  });

  it("keeps custom paths as-is when the URL ends with a slash", () => {
    expect(resolveProviderBaseUrl("custom", "https://example.com/api/")).toBe(
      "https://example.com/api",
    );
    expect(buildOpenAICompatibleUrl("https://example.com/api/res/", "chat/completions")).toBe(
      "https://example.com/api/res/chat/completions",
    );
  });

  it("supports exact request URLs for OpenAI-compatible providers", () => {
    expect(providerSupportsExactRequestUrl("openai")).toBe(true);
    expect(resolveProviderBaseUrl("openai", "https://example.com/custom-endpoint", true)).toBe(
      "https://example.com/custom-endpoint",
    );
    expect(
      buildOpenAICompatibleUrl(
        "https://example.com/custom-endpoint",
        "chat/completions",
        "https://api.openai.com",
        true,
      ),
    ).toBe("https://example.com/custom-endpoint");
    expect(
      buildProviderModelsUrl("openai", "https://example.com/custom-endpoint", "sk-test", true),
    ).toBe("");
  });

  it("respects providers that should not auto-append /v1", () => {
    expect(getDefaultBaseUrl("atlascloud")).toBe("https://api.atlascloud.ai/v1");
    expect(resolveProviderBaseUrl("atlascloud")).toBe("https://api.atlascloud.ai/v1");
    expect(resolveProviderBaseUrl("anthropic", "https://api.anthropic.com")).toBe(
      "https://api.anthropic.com",
    );
    expect(resolveProviderBaseUrl("perplexity", "https://api.perplexity.ai")).toBe(
      "https://api.perplexity.ai",
    );
  });

  it("builds provider-specific model listing URLs", () => {
    expect(buildProviderModelsUrl("openai", "https://api.openai.com")).toBe(
      "https://api.openai.com/v1/models",
    );
    expect(buildProviderModelsUrl("atlascloud")).toBe("https://api.atlascloud.ai/v1/models");
    expect(buildProviderModelsUrl("anthropic")).toBe("https://api.anthropic.com/v1/models");
    expect(buildProviderModelsUrl("anthropic", "https://proxy.example.com/")).toBe(
      "https://proxy.example.com/v1/models",
    );
    expect(buildProviderModelsUrl("anthropic", "https://proxy.example.com/v1")).toBe(
      "https://proxy.example.com/v1/models",
    );
    expect(buildProviderModelsUrl("ollama", "http://localhost:11434")).toBe(
      "http://localhost:11434/api/tags",
    );
    expect(
      buildProviderModelsUrl("google", "https://generativelanguage.googleapis.com", "AIza-test"),
    ).toBe("https://generativelanguage.googleapis.com/v1beta/models?key=AIza-test");
  });

  it("detects Atlas Cloud endpoints", () => {
    expect(detectProviderFromUrl("https://api.atlascloud.ai/v1")).toBe("atlascloud");
  });

  it("configures Rapid-MLX as a local OpenAI-compatible provider with an optional API key", () => {
    expect(getProviderConfig("rapidmlx")).toEqual({
      id: "rapidmlx",
      name: "Rapid-MLX",
      defaultBaseUrl: "http://localhost:8000",
      needsV1Suffix: true,
      placeholder: "http://localhost:8000",
      keyPlaceholder: "rapid-mlx",
    });
    expect(providerRequiresApiKey("rapidmlx")).toBe(false);
    expect(buildProviderModelsUrl("rapidmlx")).toBe("http://localhost:8000/v1/models");
    expect(resolveProviderBaseUrl("rapidmlx")).toBe("http://localhost:8000/v1");
    expect(detectProviderFromUrl("http://localhost:8000")).toBe("custom");
  });

  it("does not expose the removed Runcrate and Xindu provider presets", () => {
    expect(PROVIDER_CONFIGS).not.toHaveProperty("runcrate");
    expect(PROVIDER_CONFIGS).not.toHaveProperty("xindu");
    expect(detectProviderFromUrl("https://api.runcrate.ai/v1")).toBe("custom");
    expect(detectProviderFromUrl("https://xindu.xyz/v1")).toBe("custom");
    expect(getDefaultBaseUrl("runcrate")).toBe("");
    expect(getDefaultBaseUrl("xindu")).toBe("");
  });

  describe("ensureUrlProtocol / scheme-less inputs", () => {
    it("prepends https:// when a remote URL has no scheme", () => {
      expect(ensureUrlProtocol("api.openai.com/v1")).toBe("https://api.openai.com/v1");
      expect(ensureUrlProtocol("openrouter.ai/api/v1")).toBe("https://openrouter.ai/api/v1");
    });

    it("prepends http:// for localhost / loopback hosts", () => {
      expect(ensureUrlProtocol("localhost:11434")).toBe("http://localhost:11434");
      expect(ensureUrlProtocol("127.0.0.1:8080/api")).toBe("http://127.0.0.1:8080/api");
    });

    it("leaves already-protocoled URLs alone", () => {
      expect(ensureUrlProtocol("https://api.openai.com")).toBe("https://api.openai.com");
      expect(ensureUrlProtocol("http://localhost:1234")).toBe("http://localhost:1234");
      expect(ensureUrlProtocol("  https://api.openai.com  ")).toBe("https://api.openai.com");
    });

    it("returns empty string for empty / whitespace input", () => {
      expect(ensureUrlProtocol("")).toBe("");
      expect(ensureUrlProtocol("   ")).toBe("");
    });

    it("strips leading slashes that would survive concatenation", () => {
      expect(ensureUrlProtocol("//api.example.com")).toBe("//api.example.com");
      expect(ensureUrlProtocol("/api.example.com")).toBe("https://api.example.com");
    });

    it("flows through the provider URL builders so requests escape the webview", () => {
      expect(resolveProviderBaseUrl("openai", "api.openai.com")).toBe("https://api.openai.com/v1");
      expect(buildProviderModelsUrl("custom", "api.example.com")).toBe(
        "https://api.example.com/v1/models",
      );
      expect(buildProviderModelsUrl("ollama", "localhost:11434")).toBe(
        "http://localhost:11434/api/tags",
      );
      expect(formatApiHost("api.openai.com")).toBe("https://api.openai.com/v1/");
    });
  });

  describe("embedding endpoint normalization", () => {
    it("accepts OpenAI-compatible roots and versioned base URLs", () => {
      expect(normalizeEmbeddingEndpointUrl("https://api.openai.com")).toBe(
        "https://api.openai.com/v1/embeddings",
      );
      expect(normalizeEmbeddingEndpointUrl("https://api.openai.com/v1")).toBe(
        "https://api.openai.com/v1/embeddings",
      );
      expect(normalizeEmbeddingEndpointUrl("api.siliconflow.cn")).toBe(
        "https://api.siliconflow.cn/v1/embeddings",
      );
      expect(
        normalizeEmbeddingEndpointUrl("https://dashscope.aliyuncs.com/compatible-mode/v1"),
      ).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings");
    });

    it("keeps exact embeddings request URLs intact", () => {
      expect(normalizeEmbeddingEndpointUrl("https://api.openai.com/v1/embeddings")).toBe(
        "https://api.openai.com/v1/embeddings",
      );
      expect(
        normalizeEmbeddingEndpointUrl(
          "https://example.com/openai/deployments/MyDeployment/embeddings/?api-version=2024-02-01",
        ),
      ).toBe(
        "https://example.com/openai/deployments/MyDeployment/embeddings?api-version=2024-02-01",
      );
    });

    it("normalizes Ollama roots and detects Ollama embed endpoints", () => {
      expect(normalizeEmbeddingEndpointUrl("localhost:11434")).toBe(
        "http://localhost:11434/api/embed",
      );
      expect(normalizeEmbeddingEndpointUrl("http://localhost:11434/api/embed/")).toBe(
        "http://localhost:11434/api/embed",
      );
      expect(isOllamaEmbeddingEndpointUrl("http://localhost:11434/api/embed")).toBe(true);
      expect(isOllamaEmbeddingEndpointUrl("http://localhost:11434/v1/embeddings")).toBe(false);
    });

    it("tests OpenAI-compatible /v1 inputs against the normalized embeddings URL", async () => {
      const calls: Array<{ input: string; init?: RequestInit }> = [];
      const result = await testEmbeddingEndpoint({
        url: "https://api.siliconflow.cn/v1",
        modelId: "Qwen/Qwen3-Embedding-4B",
        apiKey: "sk-test",
        fetcher: async (input, init) => {
          calls.push({ input, init });
          return new Response(
            JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }] }),
            { status: 200 },
          );
        },
      });

      expect(result).toEqual({
        url: "https://api.siliconflow.cn/v1/embeddings",
        dimension: 3,
        isOllama: false,
      });
      expect(calls[0]?.input).toBe("https://api.siliconflow.cn/v1/embeddings");
      expect(calls[0]?.init?.headers).toMatchObject({ Authorization: "Bearer sk-test" });
      expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
        input: ["test"],
        model: "Qwen/Qwen3-Embedding-4B",
        encoding_format: "float",
      });
    });

    it("reports the normalized request URL when endpoint tests fail", async () => {
      await expect(
        testEmbeddingEndpoint({
          url: "https://api.siliconflow.cn/v1",
          modelId: "Qwen/Qwen3-Embedding-4B",
          fetcher: async () => new Response("not found", { status: 404, statusText: "Not Found" }),
        }),
      ).rejects.toMatchObject({
        name: "EmbeddingEndpointTestError",
        url: "https://api.siliconflow.cn/v1/embeddings",
        status: 404,
      });
    });
  });
});

describe("buildAnthropicApiUrl", () => {
  it("adds /v1 like the Anthropic SDK does for chat", () => {
    expect(buildAnthropicApiUrl("/messages")).toBe("https://api.anthropic.com/v1/messages");
    expect(buildAnthropicApiUrl("/messages", "https://api.anthropic.com")).toBe(
      "https://api.anthropic.com/v1/messages",
    );
    expect(buildAnthropicApiUrl("/models", "proxy.example.com")).toBe(
      "https://proxy.example.com/v1/models",
    );
  });

  it("does not add a second /v1", () => {
    expect(buildAnthropicApiUrl("/messages", "https://proxy.example.com/v1/")).toBe(
      "https://proxy.example.com/v1/messages",
    );
  });
});
