import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSecure } from "./persist";
import { useSettingsStore } from "./settings-store";

vi.mock("./persist", () => ({
  withPersist: (_key: string, creator: unknown) => creator,
  loadSecure: vi.fn(),
  saveSecure: vi.fn(),
  deleteSecure: vi.fn(),
}));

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
