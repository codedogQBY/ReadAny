import { assert, afterEach, describe, expect, it, vi } from "vitest";
import { createChatModelFromEndpoint } from "../ai/llm-provider";
import { testAIEndpoint } from "../ai/test-endpoint";
import { useSettingsStore } from "./settings-store";

vi.mock("./persist", () => ({
  withPersist: (_key: string, creator: unknown) => creator,
}));

function pendingResponse() {
  let finish: (response: Response) => void;
  const promise = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  return { promise, respond: (response: Response) => finish(response) };
}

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

  it.each([
    { provider: "openrouter" as const },
    { apiKey: "replacement-key" },
    { baseUrl: "https://example.org/v1" },
    { useExactRequestUrl: true },
  ])("ignores discovery after changing the request configuration: %j", async (patch) => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "test-key" });
    const old = pendingResponse();
    vi.stubGlobal("fetch", () => old.promise);
    const pending = store.fetchModels(id);
    store.updateEndpoint(id, patch);
    old.respond(Response.json({ data: [{ id: "old-model" }] }));

    expect(await pending).toBeNull();
    expect(store.getActiveEndpoint()).toMatchObject({ models: [], modelsFetching: false });
  });

  it("ignores a previous provider request even after switching back", async () => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "test-key" });
    const old = pendingResponse();
    vi.stubGlobal("fetch", () => old.promise);
    const pending = store.fetchModels(id);
    store.updateEndpoint(id, { provider: "openrouter" });
    store.updateEndpoint(id, { provider: "openai", apiKey: "test-key" });
    old.respond(Response.json({ data: [{ id: "old-model" }] }));

    expect(await pending).toBeNull();
    expect(store.getActiveEndpoint()).toMatchObject({ models: [], modelsFetching: false });
  });

  it("returns an empty list for a completed discovery with no models", async () => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "test-key", models: ["previous"] });
    vi.stubGlobal("fetch", async () => Response.json({ data: [] }));

    expect(await store.fetchModels(id)).toEqual([]);
    expect(store.getActiveEndpoint()).toMatchObject({
      models: [],
      modelsFetched: true,
      modelsFetching: false,
    });
  });

  it("keeps the most recent result when identical requests finish out of order", async () => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "test-key" });
    const old = pendingResponse();
    const fetch = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(Response.json({ data: [{ id: "new" }] }));
    vi.stubGlobal("fetch", fetch);

    const first = store.fetchModels(id);
    expect(await store.fetchModels(id)).toEqual(["new"]);
    old.respond(Response.json({ data: [{ id: "old" }] }));
    expect(await first).toBeNull();
    expect(store.getActiveEndpoint()?.models).toEqual(["new"]);
  });

  it("does not let an old failure stop a newer request, even across a rename", async () => {
    const store = useSettingsStore.getState();
    const id = store.aiConfig.activeEndpointId;
    store.updateEndpoint(id, { apiKey: "test-key" });
    const old = pendingResponse();
    const latest = pendingResponse();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise),
    );

    const first = store.fetchModels(id);
    const second = store.fetchModels(id);
    store.updateEndpoint(id, { name: "Renamed" });
    old.respond(new Response("unavailable", { status: 503 }));
    expect(await first).toBeNull();
    expect(store.getActiveEndpoint()?.modelsFetching).toBe(true);
    latest.respond(Response.json({ data: [{ id: "current" }] }));
    expect(await second).toEqual(["current"]);
    expect(store.getActiveEndpoint()).toMatchObject({ name: "Renamed", modelsFetching: false });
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

describe("settings store Rapid-MLX model discovery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useSettingsStore.setState(useSettingsStore.getInitialState());
  });

  it.each([
    [" test-key ", "Bearer test-key"],
    ["", null],
    ["  ", null],
  ])("sends the expected authorization for API key %j", async (apiKey, authorization) => {
    const baseUrl = "http://localhost:8000/v1";
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ id: "test-model" }] }));
    vi.stubGlobal("fetch", fetchMock);
    useSettingsStore.getState().addEndpoint({
      id: "rapidmlx",
      name: "Rapid-MLX",
      provider: "rapidmlx",
      baseUrl,
      apiKey,
      models: [],
      modelsFetched: false,
    });

    await expect(useSettingsStore.getState().fetchModels("rapidmlx")).resolves.toEqual([
      "test-model",
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${baseUrl}/models`);
    expect(new Headers(init?.headers).get("Authorization")).toBe(authorization);
  });
});
