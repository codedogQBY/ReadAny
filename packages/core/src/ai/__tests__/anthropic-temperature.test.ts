import { afterEach, describe, expect, it, vi } from "vitest";
import type { AIEndpoint } from "../../types";
import { anthropicModelSupportsTemperature, createChatModelFromEndpoint } from "../llm-provider";
import { testAIEndpoint } from "../test-endpoint";

const originalFetch = globalThis.fetch;

function makeEndpoint(overrides: Partial<AIEndpoint> = {}): AIEndpoint {
  return {
    id: "anthropic-1",
    name: "Anthropic",
    provider: "anthropic",
    apiKey: "fake-key",
    baseUrl: "https://api.anthropic.com",
    useExactRequestUrl: false,
    models: [],
    modelsFetched: true,
    ...overrides,
  };
}

function mockAnthropicFetch(model: string) {
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model,
        content: [{ type: "text", text: "OK" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return bodies;
}

async function invokeChat(modelId: string, deepThinking = false) {
  const bodies = mockAnthropicFetch(modelId);
  const model = await createChatModelFromEndpoint(makeEndpoint(), modelId, {
    temperature: 0.7,
    streaming: false,
    deepThinking,
  });
  await model.invoke("hi");
  expect(bodies).toHaveLength(1);
  return bodies[0];
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Anthropic temperature compatibility", () => {
  it("classifies Claude models by whether temperature is supported", () => {
    expect(anthropicModelSupportsTemperature("claude-sonnet-4-20250514")).toBe(true);
    expect(anthropicModelSupportsTemperature("claude-opus-4-6")).toBe(true);
    expect(anthropicModelSupportsTemperature("claude-3-7-sonnet-20250219")).toBe(true);
    expect(anthropicModelSupportsTemperature("claude-opus-4-7")).toBe(false);
    expect(anthropicModelSupportsTemperature("claude-opus-5-5")).toBe(false);
  });

  it("omits temperature for new models when testing, keeps it for older models", async () => {
    const newBodies = mockAnthropicFetch("claude-opus-5-5");
    await testAIEndpoint(makeEndpoint({ models: ["claude-opus-5-5"] }));
    expect(newBodies[0].model).toBe("claude-opus-5-5");
    expect(newBodies[0]).not.toHaveProperty("temperature");

    const oldBodies = mockAnthropicFetch("claude-opus-4-6");
    await testAIEndpoint(makeEndpoint({ models: ["claude-opus-4-6"] }));
    expect(oldBodies[0].temperature).toBe(0);
  });

  it("omits temperature in chat requests for Claude 4.7+ models", async () => {
    expect(await invokeChat("claude-opus-5-5")).not.toHaveProperty("temperature");
  });

  it("omits temperature in deep-thinking chat requests for Claude 4.7+ models", async () => {
    const body = await invokeChat("claude-sonnet-5-5", true);
    expect(body).not.toHaveProperty("temperature");
    expect(body.thinking).toMatchObject({ type: "enabled" });
  });

  it("keeps the configured temperature in chat requests for older models", async () => {
    expect((await invokeChat("claude-opus-4-6")).temperature).toBe(0.7);
  });
});
