import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTranslate } from "../../translation/providers";
import type { AIEndpoint } from "../../types";
import { createChatModelFromEndpoint } from "../llm-provider";
import { modelRequiresTemperatureOne, resolveModelTemperature } from "../temperature";
import { testAIEndpoint } from "../test-endpoint";

const originalFetch = globalThis.fetch;

function makeEndpoint(overrides: Partial<AIEndpoint> = {}): AIEndpoint {
  return {
    id: "moonshot-1",
    name: "Moonshot",
    provider: "moonshot",
    apiKey: "test-key",
    baseUrl: "https://api.moonshot.cn/v1",
    useExactRequestUrl: false,
    models: ["kimi-k3.2-flash"],
    modelsFetched: true,
    ...overrides,
  };
}

function mockCompletion(model: string) {
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        id: "chatcmpl-test",
        object: "chat.completion",
        created: 1,
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "OK" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return bodies;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Kimi temperature compatibility", () => {
  it("detects Kimi K2.6+ and K3 models that only accept temperature=1", () => {
    expect(modelRequiresTemperatureOne("kimi-k2.5")).toBe(false);
    expect(modelRequiresTemperatureOne("kimi-k2.6")).toBe(true);
    expect(modelRequiresTemperatureOne("kimi-k2.6-preview")).toBe(true);
    expect(modelRequiresTemperatureOne("moonshotai/Kimi-K3.2-flash")).toBe(true);
    expect(modelRequiresTemperatureOne("gpt-4o-mini")).toBe(false);
    expect(resolveModelTemperature("kimi-k3.2-flash", 0.7)).toBe(1);
    expect(resolveModelTemperature("gpt-4o-mini", 0.7)).toBe(0.7);
  });

  it("sends temperature=1 for Kimi in chat requests, while respecting configured temperature elsewhere", async () => {
    const kimiBodies = mockCompletion("kimi-k3.2-flash");
    const kimiModel = await createChatModelFromEndpoint(makeEndpoint(), "kimi-k3.2-flash", {
      temperature: 0.7,
      streaming: false,
    });
    await kimiModel.invoke("hi");
    expect(kimiBodies[0].temperature).toBe(1);

    const gptBodies = mockCompletion("gpt-4o-mini");
    const gptModel = await createChatModelFromEndpoint(
      makeEndpoint({ provider: "openai", baseUrl: "https://api.openai.com/v1" }),
      "gpt-4o-mini",
      { temperature: 0.7, streaming: false },
    );
    await gptModel.invoke("hi");
    expect(gptBodies[0].temperature).toBe(0.7);
  });

  it("forces temperature=1 during connection tests for Kimi and uses the configured value otherwise", async () => {
    const kimiBodies = mockCompletion("kimi-k3.2-flash");
    await testAIEndpoint(makeEndpoint(), { temperature: 0.7 });
    expect(kimiBodies[0].temperature).toBe(1);

    const gptBodies = mockCompletion("gpt-4o-mini");
    await testAIEndpoint(
      makeEndpoint({
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        models: ["gpt-4o-mini"],
      }),
      { temperature: 0.7 },
    );
    expect(gptBodies[0].temperature).toBe(0.7);
  });

  it("uses temperature=1 for Kimi in translation requests", async () => {
    const kimiBodies = mockCompletion("kimi-k3.2-flash");
    await aiTranslate(
      ["Hello"],
      "en",
      "zh",
      "test-key",
      "https://api.moonshot.cn/v1",
      "kimi-k3.2-flash",
    );
    expect(kimiBodies[0].temperature).toBe(1);

    const gptBodies = mockCompletion("gpt-4o-mini");
    await aiTranslate(
      ["Hello"],
      "en",
      "zh",
      "test-key",
      "https://api.openai.com/v1",
      "gpt-4o-mini",
    );
    expect(gptBodies[0].temperature).toBe(0.3);
  });
});
