import { assert, afterEach, describe, expect, it, vi } from "vitest";
import { createChatModelFromEndpoint } from "../ai/llm-provider";
import { testAIEndpoint } from "../ai/test-endpoint";
import { useSettingsStore } from "./settings-store";

vi.mock("./persist", () => ({
  withPersist: (_key: string, creator: unknown) => creator,
}));

afterEach(() => {
  useSettingsStore.getState().resetToDefaults();
  vi.unstubAllGlobals();
});

describe("AI endpoint settings", () => {
  it("does not reuse the previous provider's key or model after a switch", async () => {
    const fetch = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal("fetch", fetch);
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "old-key", models: ["old-model"], modelsFetched: true });
    store.setActiveModel("old-model");
    store.updateEndpoint(id, { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1" });

    await store.fetchModels(id);
    expect(fetch).not.toHaveBeenCalled();
    expect(store.getActiveEndpoint()).toMatchObject({ apiKey: "", models: [] });
    expect(useSettingsStore.getState().aiConfig.activeModel).toBe("");
  });

  it("keeps a key and selected model when renaming an endpoint", () => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "test-key", models: ["selected"] });
    store.setActiveModel("selected");
    store.updateEndpoint(id, { name: "My endpoint", provider: "openai" });

    expect(store.getActiveEndpoint()?.apiKey).toBe("test-key");
    expect(useSettingsStore.getState().aiConfig.activeModel).toBe("selected");
  });

  it("treats whitespace as a missing key for discovery, connection tests and chat", async () => {
    const fetch = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal("fetch", fetch);
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "   " });
    const endpoint = store.getActiveEndpoint();
    assert(endpoint);

    await store.fetchModels(id);
    await expect(testAIEndpoint(endpoint)).rejects.toThrow("API key not set");
    await expect(createChatModelFromEndpoint(endpoint, "model")).rejects.toThrow("API key not set");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("ignores discovery results that arrive after switching providers", async () => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "test-key" });
    vi.stubGlobal("fetch", async () => Response.json({ data: [{ id: "old-model" }] }));
    const pending = store.fetchModels(id);
    store.updateEndpoint(id, { provider: "openrouter" });

    expect(await pending).toEqual([]);
    expect(store.getActiveEndpoint()).toMatchObject({ models: [], modelsFetching: false });
  });

  it("allows a local model server without a key", async () => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { provider: "ollama" });
    vi.stubGlobal("fetch", async () => Response.json({ models: [{ name: "local" }] }));

    expect(await store.fetchModels(id)).toEqual(["local"]);
  });

  it("uses the preset in chat when the optional base URL is cleared", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ choices: [{ message: { role: "assistant", content: "OK" } }] }),
      );
    vi.stubGlobal("fetch", fetch);
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { provider: "openrouter", apiKey: "test-key", baseUrl: "" });
    const endpoint = store.getActiveEndpoint();
    assert(endpoint);
    const chat = await createChatModelFromEndpoint(endpoint, "model", {
      streaming: false,
    });

    await chat.invoke("hi");
    expect(fetch.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
  });
});
