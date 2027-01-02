import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteSecure, loadSecure, saveSecure } from "./persist";
import { useSettingsStore } from "./settings-store";

vi.mock("./persist", () => ({
  withPersist: (_key: string, creator: unknown) => creator,
  saveSecure: vi.fn(),
  loadSecure: vi.fn(),
  deleteSecure: vi.fn(),
}));

afterEach(async () => {
  await useSettingsStore.getState().resetToDefaults();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("removes the old provider key from secure storage when switching providers", async () => {
  const store = useSettingsStore.getState();
  const id = store.aiConfig.activeEndpointId;
  await store.updateEndpoint(id, { apiKey: "test-key", models: ["old-model"] });
  store.setActiveModel("old-model");
  await store.updateEndpoint(id, { provider: "openrouter" });

  expect(saveSecure).toHaveBeenCalledWith(`apikey_${id}`, "test-key");
  expect(deleteSecure).toHaveBeenCalledWith(`apikey_${id}`);
  const { aiConfig } = useSettingsStore.getState();
  expect(aiConfig.activeModel).toBe("");
  expect(aiConfig.endpoints[0]).toMatchObject({ apiKey: "", models: [], provider: "openrouter" });
});

it("does not start a stale request if the provider changes during secure key lookup", async () => {
  const store = useSettingsStore.getState();
  const id = store.aiConfig.activeEndpointId;
  let releaseKey: (key: string) => void;
  const finishLookup = () => releaseKey("old-key");
  vi.mocked(loadSecure).mockReturnValueOnce(
    new Promise((resolve) => {
      releaseKey = resolve;
    }),
  );
  const fetch = vi.fn(async () => Response.json({ data: [] }));
  vi.stubGlobal("fetch", fetch);

  const pending = store.fetchModels(id);
  await store.updateEndpoint(id, { provider: "openrouter" });
  finishLookup();
  expect(await pending).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(useSettingsStore.getState().aiConfig.endpoints[0].modelsFetching).toBe(false);
});

it("clears the loading state when the current secure key lookup fails", async () => {
  const store = useSettingsStore.getState();
  const id = store.aiConfig.activeEndpointId;
  vi.mocked(loadSecure).mockRejectedValueOnce(new Error("secure storage unavailable"));
  await store.updateEndpoint(id, { modelsFetching: true });
  await expect(store.fetchModels(id)).rejects.toThrow("secure storage unavailable");
  expect(useSettingsStore.getState().aiConfig.endpoints[0].modelsFetching).toBe(false);
});

it("returns an empty list when the secure key is valid but the catalog is empty", async () => {
  const store = useSettingsStore.getState();
  const id = store.aiConfig.activeEndpointId;
  vi.mocked(loadSecure).mockResolvedValueOnce("test-key");
  const fetch = vi.fn(async () => Response.json({ data: [] }));
  vi.stubGlobal("fetch", fetch);

  expect(await store.fetchModels(id)).toEqual([]);
  expect(fetch).toHaveBeenCalledOnce();
  expect(useSettingsStore.getState().aiConfig.endpoints[0].modelsFetched).toBe(true);
});

describe("Expo settings store Rapid-MLX model discovery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(loadSecure).mockReset();
    useSettingsStore.setState(useSettingsStore.getInitialState());
  });

  it.each([
    [" test-key ", "Bearer test-key"],
    [null, null],
    ["  ", null],
  ])("sends the expected authorization for stored API key %j", async (apiKey, authorization) => {
    const baseUrl = "http://localhost:8000/v1";
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ id: "test-model" }] }));
    vi.stubGlobal("fetch", fetchMock);
    await useSettingsStore.getState().addEndpoint({
      id: "rapidmlx",
      name: "Rapid-MLX",
      provider: "rapidmlx",
      baseUrl,
      apiKey: "",
      models: [],
      modelsFetched: false,
    });
    vi.mocked(loadSecure).mockResolvedValueOnce(apiKey);

    await expect(useSettingsStore.getState().fetchModels("rapidmlx")).resolves.toEqual([
      "test-model",
    ]);
    expect(loadSecure).toHaveBeenCalledWith("apikey_rapidmlx");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${baseUrl}/models`);
    expect(new Headers(init?.headers).get("Authorization")).toBe(authorization);
  });
});
