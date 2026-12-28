import { afterEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "./settings-store";

vi.mock("./persist", () => ({
  withPersist: (_key: string, creator: unknown) => creator,
}));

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
