import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type IPlatformService, setPlatformService } from "../services/platform";
import { DashScopeTTSPlayer, OpenAICompatibleTTSPlayer } from "./tts-players";
import { DEFAULT_TTS_CONFIG, type TTSConfig } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function sseAudioEvent(bytes: Uint8Array): string {
  return `data: ${JSON.stringify({
    output: { audio: { data: Buffer.from(bytes).toString("base64") } },
  })}\n`;
}

function chatSseAudioEvent(bytes: Uint8Array): string {
  return `data: ${JSON.stringify({
    choices: [{ delta: { audio: { data: Buffer.from(bytes).toString("base64") } } }],
  })}\n`;
}

interface CapturedBuffer {
  samples: Float32Array;
  sampleRate: number;
}

let capturedBuffers: CapturedBuffer[];
let createdSources: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>;

function installAudioMock() {
  capturedBuffers = [];
  createdSources = [];
  class MockAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    createGain() {
      return { connect: vi.fn(), gain: { value: 1 } };
    }
    createBuffer(_channels: number, length: number, sampleRate: number) {
      const samples = new Float32Array(length);
      capturedBuffers.push({ samples, sampleRate });
      return {
        duration: length / sampleRate,
        getChannelData: () => samples,
        length,
        numberOfChannels: 1,
        sampleRate,
      };
    }
    createBufferSource() {
      const source = {
        buffer: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      createdSources.push(source);
      return source;
    }
    resume() {
      return Promise.resolve();
    }
    suspend() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
  }
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;
}

function installStreamingPlatform(streamFactory: () => ReadableStream<Uint8Array>) {
  const platform = {
    fetch: vi.fn(async () => new Response(streamFactory(), { status: 200 })),
  } as unknown as IPlatformService;
  setPlatformService(platform);
}

function flatSamples(): number[] {
  return capturedBuffers.flatMap((buffer) => Array.from(buffer.samples));
}

function makeSamples(count: number, value = 1000): Uint8Array {
  const bytes = new Uint8Array(count * 2);
  for (let i = 0; i < count; i++) {
    bytes[i * 2] = value & 0xff;
    bytes[i * 2 + 1] = (value >> 8) & 0xff;
  }
  return bytes;
}

const cfg: TTSConfig = {
  ...DEFAULT_TTS_CONFIG,
  engine: "dashscope",
  dashscopeApiKey: "test-key",
};

const openAiPcmCfg: TTSConfig = {
  ...DEFAULT_TTS_CONFIG,
  engine: "openai-compatible",
  openaiTtsBaseUrl: "https://example.test/v1",
  openaiTtsApiKey: "test-key",
  openaiTtsEndpoint: "chat-completions",
  openaiTtsFormat: "pcm16",
};

describe("DashScopeTTSPlayer PCM merge (#365)", () => {
  beforeEach(() => {
    installAudioMock();
  });

  afterEach(() => {
    setPlatformService(null as unknown as IPlatformService);
    vi.restoreAllMocks();
  });

  it("carries an incomplete trailing PCM byte to the next flush instead of dropping it", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    installStreamingPlatform(
      () =>
        new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
        }),
    );

    const player = new DashScopeTTSPlayer();
    const speaking = player.speak("hello", cfg);
    await sleep(5);

    // 102 complete samples (204 bytes) plus one trailing byte for the next sample.
    const first = new Uint8Array(205);
    for (let i = 0; i < 204; i += 2) {
      first[i] = 1;
      first[i + 1] = 0;
    }
    first[204] = 0x02;
    controller.enqueue(new TextEncoder().encode(sseAudioEvent(first)));
    await sleep(150);

    // The first timed flush dropped 0x02 in the buggy implementation; the next
    // byte must complete sample 0x0302 (little-endian) instead of starting over.
    const continuation = new Uint8Array(202);
    continuation[0] = 0x03;
    continuation[1] = 0;
    for (let i = 2; i < continuation.length; i += 2) {
      continuation[i] = 1;
      continuation[i + 1] = 0;
    }
    controller.enqueue(new TextEncoder().encode(sseAudioEvent(continuation)));
    controller.close();
    await speaking;

    expect(capturedBuffers.length).toBeGreaterThanOrEqual(2);
    const all = flatSamples();
    expect(all.length).toBe(203);
    expect(all[102]).toBeCloseTo(0x0302 / 32768, 5);
    player.stop();
  });

  it("fades the first and last samples of a sentence boundary buffer to avoid pops", async () => {
    installStreamingPlatform(
      () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sseAudioEvent(makeSamples(200))));
            controller.close();
          },
        }),
    );

    const player = new DashScopeTTSPlayer();
    await player.speak("hello", cfg);

    expect(capturedBuffers.length).toBe(1);
    const data = capturedBuffers[0].samples;
    expect(data[0]).toBeCloseTo(0, 6);
    expect(data[data.length - 1]).toBeCloseTo(0, 6);
    expect(data[Math.floor(data.length / 2)]).toBeCloseTo(1000 / 32768, 5);
    player.stop();
  });

  it("keeps a fade-out tail when the timer flush runs before stream close", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    installStreamingPlatform(
      () =>
        new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
        }),
    );

    const player = new DashScopeTTSPlayer();
    const speaking = player.speak("hello", cfg);
    await sleep(5);

    controller.enqueue(new TextEncoder().encode(sseAudioEvent(makeSamples(200))));
    await sleep(150);

    // The 100ms timer flushed a non-final prefix and retained the 48-sample tail.
    expect(capturedBuffers.length).toBe(1);
    expect(capturedBuffers[0].samples.length).toBe(152);

    controller.close();
    await speaking;

    expect(capturedBuffers.length).toBe(2);
    const all = flatSamples();
    expect(all.length).toBe(200);
    expect(all[0]).toBeCloseTo(0, 6);
    expect(all[all.length - 1]).toBeCloseTo(0, 6);
    expect(all[100]).toBeCloseTo(1000 / 32768, 5);
    player.stop();
  });

  it("fades the only sample when the final flush has fewer than two samples", async () => {
    installStreamingPlatform(
      () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sseAudioEvent(makeSamples(1))));
            controller.close();
          },
        }),
    );

    const player = new DashScopeTTSPlayer();
    await player.speak("hello", cfg);

    expect(capturedBuffers.length).toBe(1);
    expect(capturedBuffers[0].samples.length).toBe(1);
    expect(capturedBuffers[0].samples[0]).toBeCloseTo(0, 6);
    player.stop();
  });
});

describe("OpenAICompatibleTTSPlayer PCM stream (#365)", () => {
  beforeEach(() => {
    installAudioMock();
  });

  afterEach(() => {
    setPlatformService(null as unknown as IPlatformService);
    vi.restoreAllMocks();
  });

  it("keeps a fade-out tail when the timer flush runs before stream close", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    installStreamingPlatform(
      () =>
        new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
        }),
    );

    const player = new OpenAICompatibleTTSPlayer();
    const speaking = player.speak("hello", openAiPcmCfg);
    await sleep(5);

    controller.enqueue(new TextEncoder().encode(chatSseAudioEvent(makeSamples(200))));
    await sleep(150);

    expect(capturedBuffers.length).toBe(1);
    expect(capturedBuffers[0].samples.length).toBe(152);

    controller.close();
    await speaking;

    expect(capturedBuffers.length).toBe(2);
    const all = flatSamples();
    expect(all.length).toBe(200);
    expect(all[0]).toBeCloseTo(0, 6);
    expect(all[all.length - 1]).toBeCloseTo(0, 6);
    expect(all[100]).toBeCloseTo(1000 / 32768, 5);
    player.stop();
  });

  it("fades the only sample when the final flush has fewer than two samples", async () => {
    installStreamingPlatform(
      () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(chatSseAudioEvent(makeSamples(1))));
            controller.close();
          },
        }),
    );

    const player = new OpenAICompatibleTTSPlayer();
    await player.speak("hello", openAiPcmCfg);

    expect(capturedBuffers.length).toBe(1);
    expect(capturedBuffers[0].samples.length).toBe(1);
    expect(capturedBuffers[0].samples[0]).toBeCloseTo(0, 6);
    player.stop();
  });
});
