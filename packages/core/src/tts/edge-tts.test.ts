import { afterEach, describe, expect, it, vi } from "vitest";

import { type IPlatformService, type IWebSocket, setPlatformService } from "../services/platform";
import { fetchEdgeTTSAudio } from "./edge-tts";

describe("fetchEdgeTTSAudio", () => {
  afterEach(() => {
    setPlatformService(null as unknown as IPlatformService);
    vi.unstubAllGlobals();
  });

  it("uses the current Sec-MS-GEC protocol version", async () => {
    vi.stubGlobal("crypto", {
      subtle: { digest: async () => new Uint8Array(32).buffer },
      getRandomValues: <T extends Uint8Array>(values: T) => {
        values.fill(1);
        return values;
      },
    });

    let messageHandler: ((data: string | ArrayBuffer) => void) | undefined;
    const socket: IWebSocket = {
      send: vi.fn((data) => {
        if (typeof data === "string" && data.includes("Path: ssml")) {
          messageHandler?.("Path:turn.end");
        }
      }),
      close: vi.fn(),
      onMessage: vi.fn((handler) => {
        messageHandler = handler;
      }),
      onClose: vi.fn(),
      onError: vi.fn(),
    };

    let requestedUrl = "";
    const platform = {
      createWebSocket: vi.fn(async (url: string) => {
        requestedUrl = url;
        return socket;
      }),
    } as unknown as IPlatformService;
    setPlatformService(platform);

    await expect(
      fetchEdgeTTSAudio({
        text: "test",
        voice: "en-US-EmmaNeural",
        lang: "en-US",
        rate: 1,
        pitch: 1,
      }),
    ).rejects.toThrow("Edge TTS returned no audio");

    const requested = new URL(requestedUrl);
    expect(requested.protocol).toBe("wss:");
    expect(requested.hostname).toBe("api.msedgeservices.com");
    expect(requested.pathname).toBe("/tts/cognitiveservices/websocket/v1");
    expect(requested.searchParams.get("Ocp-Apim-Subscription-Key")).toBeTruthy();
    expect(requested.searchParams.get("TrustedClientToken")).toBeNull();
    expect(requested.searchParams.get("Sec-MS-GEC-Version")).toBe("2-143.0.3650.75");
    expect(requested.searchParams.get("Sec-MS-GEC")).toMatch(/^[0-9A-F]{16}-[0-9A-F]{64}$/);
  });
});
