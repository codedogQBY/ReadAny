import { afterEach, describe, expect, it, vi } from "vitest";
import type { AIEndpoint } from "../../types";
import { detectProviderFromUrl, getProviderConfig } from "../../utils/api";
import { createChatModelFromEndpoint } from "../llm-provider";
import { getAIEndpointRequestPreview, testAIEndpoint } from "../test-endpoint";

const endpoint: AIEndpoint = {
  id: "test",
  provider: "xindu",
  name: "Xindu",
  baseUrl: "",
  apiKey: "test-key",
  models: [],
  modelsFetched: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Xindu", () => {
  it("recognizes the preset host and links directly to its key page", () => {
    const config = getProviderConfig("xindu");
    expect(config.apiKeyUrl).toBe("https://xindu.xyz");
    expect(detectProviderFromUrl(config.defaultBaseUrl)).toBe("xindu");
    expect(detectProviderFromUrl("https://xindu.xyz.example.com")).toBe("custom");
  });

  it.each(["", "   "])("does not send requests with a blank key (%j)", async (apiKey) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const unconfigured = { ...endpoint, apiKey };
    await expect(testAIEndpoint(unconfigured)).rejects.toThrow("API key not set");
    await expect(createChatModelFromEndpoint(unconfigured, "gpt-6.3-astra")).rejects.toThrow(
      "API key not set",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["gpt-6.3-astra", "responses"],
    ["claude-opus-5-6", "chat/completions"],
    ["gemini-4-argon", "chat/completions"],
  ])(
    "discovers %s and uses the same route for the connection test and chat",
    async (model, path) => {
      const url = `https://xindu.xyz/v1/${path}`;
      const response =
        path === "responses"
          ? {
              id: "resp_test",
              status: "completed",
              output: [
                {
                  type: "message",
                  role: "assistant",
                  content: [{ type: "output_text", text: "OK", annotations: [] }],
                },
              ],
            }
          : { choices: [{ message: { role: "assistant", content: "OK" } }] };
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ data: [{ id: model }] }))
        .mockImplementation(async () => Response.json(response));
      vi.stubGlobal("fetch", fetch);

      expect(getAIEndpointRequestPreview(endpoint, model)).toBe(url);
      const result = await testAIEndpoint(endpoint);
      expect(result).toMatchObject({ testedModel: model, modelCount: 1, requestUrl: url });
      const chat = await createChatModelFromEndpoint(endpoint, model, { streaming: false });
      await chat.invoke("hi");

      expect(fetch.mock.calls.map(([input]) => input)).toEqual([
        "https://xindu.xyz/v1/models",
        url,
        url,
      ]);
      for (const [, init] of fetch.mock.calls) {
        expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-key");
        if (init.body) {
          const body = JSON.parse(init.body);
          expect(body.model).toBe(model);
          expect(body).toHaveProperty(path === "responses" ? "input" : "messages");
        }
      }
    },
  );
});
