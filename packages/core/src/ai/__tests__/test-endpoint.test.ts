import { afterEach, describe, expect, it, vi } from "vitest";
import { testAIEndpoint } from "../test-endpoint";

describe("testAIEndpoint Rapid-MLX model discovery", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [" test-key ", "Bearer test-key"],
    ["", null],
    ["  ", null],
  ])("sends the expected authorization for API key %j", async (apiKey, authorization) => {
    const baseUrl = "http://localhost:8000/v1";
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(Response.json({ data: [{ id: "test-model" }] }));
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{}] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await testAIEndpoint({
      id: "rapidmlx",
      name: "Rapid-MLX",
      provider: "rapidmlx",
      baseUrl,
      apiKey,
      models: [],
      modelsFetched: false,
    });

    expect(result).toMatchObject({ modelCount: 1, testedModel: "test-model" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${baseUrl}/models`);
    expect(new Headers(init?.headers).get("Authorization")).toBe(authorization);
  });
});
