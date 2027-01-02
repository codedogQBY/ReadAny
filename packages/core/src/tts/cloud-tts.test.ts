import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeSocket {
  sent: string[];
  closed: boolean;
  messageHandler?: (data: string | ArrayBuffer) => void;
  closeHandler?: () => void;
  errorHandler?: (error: unknown) => void;
  send(data: string | ArrayBuffer): void;
  close(): void;
  onMessage(handler: (data: string | ArrayBuffer) => void): void;
  onClose(handler: () => void): void;
  onError(handler: (error: unknown) => void): void;
}

const wsHarness = vi.hoisted(() => ({
  lastUrl: "",
  lastHeaders: {} as Record<string, string>,
  socket: null as null | FakeSocket,
  connect: vi.fn(async (url: string, options?: { headers?: Record<string, string> }) => {
    wsHarness.lastUrl = url;
    wsHarness.lastHeaders = options?.headers ?? {};
    const socket: FakeSocket = {
      sent: [] as string[],
      closed: false,
      send(data: string | ArrayBuffer) {
        if (typeof data !== "string") throw new Error("expected JSON text frame");
        socket.sent.push(data);
      },
      close() {
        socket.closed = true;
      },
      onMessage(handler: (data: string | ArrayBuffer) => void) {
        socket.messageHandler = handler;
      },
      onClose(handler: () => void) {
        socket.closeHandler = handler;
      },
      onError(handler: (error: unknown) => void) {
        socket.errorHandler = handler;
      },
    };
    wsHarness.socket = socket;
    return socket;
  }),
}));

vi.mock("../services/platform", () => ({
  getPlatformService: () => ({
    createWebSocket: wsHarness.connect,
    fetch: vi.fn(),
  }),
}));

import { buildXiaomiTTSUrl, fetchOpenAITTSAudio, isTTSAbortError } from "./cloud-tts";
import { DEFAULT_TTS_CONFIG } from "./types";

function base64(bytes: number[]): string {
  return Buffer.from(bytes).toString("base64");
}

describe("fetchOpenAITTSAudio Realtime API", () => {
  beforeEach(() => {
    wsHarness.lastUrl = "";
    wsHarness.lastHeaders = {};
    wsHarness.socket = null;
    wsHarness.connect.mockClear();
  });

  const realtimeConfig = {
    ...DEFAULT_TTS_CONFIG,
    engine: "openai-compatible" as const,
    openaiTtsEndpoint: "realtime" as const,
    openaiTtsBaseUrl: "https://api.openai.com/v1",
    openaiTtsApiKey: "sk-test",
    openaiTtsModel: "gpt-realtime-2.1-mini",
    openaiTtsVoice: "marin",
    openaiTtsStylePrompt: "Read slowly.",
  };

  it("synthesizes PCM through the Realtime WebSocket and wraps it as WAV", async () => {
    const promise = fetchOpenAITTSAudio("hello world", realtimeConfig);
    await vi.waitFor(() => expect(wsHarness.socket?.sent.length).toBe(1));

    expect(wsHarness.lastUrl).toBe("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini");
    expect(wsHarness.lastHeaders.Authorization).toBe("Bearer sk-test");

    const request = JSON.parse(wsHarness.socket?.sent[0] ?? "{}");
    expect(request.type).toBe("response.create");
    expect(request.response.output_modalities).toEqual(["audio"]);
    expect(request.response.audio.output).toEqual({
      format: { type: "audio/pcm", rate: 24000 },
      voice: "marin",
    });
    expect(request.response.instructions).toContain("Read slowly.");
    expect(request.response.instructions).toContain("exactly as written");
    expect(request.response.input).toEqual([
      {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "hello world" }],
      },
    ]);

    wsHarness.socket?.messageHandler?.(
      JSON.stringify({ type: "response.output_audio.delta", delta: base64([1, 2]) }),
    );
    wsHarness.socket?.messageHandler?.(
      JSON.stringify({ type: "response.output_audio.delta", delta: base64([3, 4, 5, 6]) }),
    );
    wsHarness.socket?.messageHandler?.(
      JSON.stringify({ type: "response.done", response: { status: "completed" } }),
    );

    const wav = await promise;
    expect(Buffer.from(wav.slice(0, 4)).toString("ascii")).toBe("RIFF");
    expect(Buffer.from(wav.slice(8, 12)).toString("ascii")).toBe("WAVE");
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(24000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(Array.from(wav.slice(44))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(wsHarness.socket?.closed).toBe(true);
  });

  it("rejects Realtime error events with the server message", async () => {
    const promise = fetchOpenAITTSAudio("hello", realtimeConfig);
    await vi.waitFor(() => expect(wsHarness.socket?.messageHandler).toBeDefined());
    wsHarness.socket?.messageHandler?.(
      JSON.stringify({ type: "error", error: { message: "invalid voice" } }),
    );
    await expect(promise).rejects.toThrow("invalid voice");
  });

  it("rejects when the Realtime response does not complete", async () => {
    const promise = fetchOpenAITTSAudio("hello", realtimeConfig);
    await vi.waitFor(() => expect(wsHarness.socket?.messageHandler).toBeDefined());
    wsHarness.socket?.messageHandler?.(
      JSON.stringify({ type: "response.done", response: { status: "failed" } }),
    );
    await expect(promise).rejects.toThrow("did not complete");
  });

  it("rejects when the socket closes before response.done", async () => {
    const promise = fetchOpenAITTSAudio("hello", realtimeConfig);
    await vi.waitFor(() => expect(wsHarness.socket?.closeHandler).toBeDefined());
    wsHarness.socket?.closeHandler?.();
    await expect(promise).rejects.toThrow("closed before response.done");
  });

  it("falls back to a Realtime-supported voice for retired Speech-only voices", async () => {
    const promise = fetchOpenAITTSAudio("hello", { ...realtimeConfig, openaiTtsVoice: "fable" });
    await vi.waitFor(() => expect(wsHarness.socket?.sent.length).toBe(1));
    const request = JSON.parse(wsHarness.socket?.sent[0] ?? "{}");
    expect(request.response.audio.output.voice).toBe("alloy");
    wsHarness.socket?.messageHandler?.(
      JSON.stringify({ type: "response.output_audio.delta", delta: base64([1, 2]) }),
    );
    wsHarness.socket?.messageHandler?.(
      JSON.stringify({ type: "response.done", response: { status: "completed" } }),
    );
    await promise;
  });
});

describe("buildXiaomiTTSUrl", () => {
  it("uses the default Xiaomi MiMo base URL", () => {
    expect(buildXiaomiTTSUrl(DEFAULT_TTS_CONFIG)).toBe(
      "https://api.xiaomimimo.com/v1/chat/completions",
    );
  });

  it("supports Xiaomi Token Plan base URL", () => {
    expect(
      buildXiaomiTTSUrl({
        xiaomiBaseUrl: "https://token-plan-cn.xiaomimimo.com/v1/",
      }),
    ).toBe("https://token-plan-cn.xiaomimimo.com/v1/chat/completions");
  });
});

describe("isTTSAbortError", () => {
  it("recognizes abort and cancellation errors from different runtimes", () => {
    expect(isTTSAbortError(new DOMException("The operation was aborted", "AbortError"))).toBe(true);
    expect(isTTSAbortError(new Error("Request cancelled"))).toBe(true);
    expect(isTTSAbortError(new Error("Request canceled"))).toBe(true);
    expect(isTTSAbortError({ code: "ERR_CANCELED", message: "canceled" })).toBe(true);
  });

  it("does not classify regular provider failures as aborts", () => {
    expect(isTTSAbortError(new Error("Xiaomi MiMo TTS failed: 400"))).toBe(false);
  });
});
