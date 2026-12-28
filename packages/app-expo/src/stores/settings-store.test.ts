import { expect, it, vi } from "vitest";
import { deleteSecure, saveSecure } from "./persist";
import { useSettingsStore } from "./settings-store";

vi.mock("./persist", () => ({
  withPersist: (_key: string, creator: unknown) => creator,
  saveSecure: vi.fn(),
  deleteSecure: vi.fn(),
}));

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
