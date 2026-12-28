import { afterEach, expect, it, vi } from "vitest";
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
