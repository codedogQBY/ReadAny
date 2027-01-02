import { DEFAULT_TTS_CONFIG } from "@readany/core/tts";
import { describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  fetchOpenAITTSAudio: vi.fn(async () => new Uint8Array([1, 2])),
  writtenFiles: [] as string[],
}));

vi.mock("@readany/core/tts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@readany/core/tts")>()),
  fetchOpenAITTSAudio: harness.fetchOpenAITTSAudio,
}));
vi.mock("expo-file-system", () => ({
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    write() {
      harness.writtenFiles.push(this.uri);
    }
    delete() {}
  },
  Paths: { cache: "/cache" },
}));
vi.mock("react-native", () => ({
  Image: { resolveAssetSource: () => ({ uri: "icon" }) },
}));
vi.mock("react-native-track-player", () => ({
  default: {
    reset: vi.fn(async () => {}),
    add: vi.fn(async () => {}),
    play: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    getProgress: vi.fn(async () => ({ position: 0, duration: 0 })),
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  Event: { PlaybackState: "state", PlaybackQueueEnded: "queue-ended" },
  State: { Playing: "playing", Paused: "paused", Ended: "ended", Stopped: "stopped" },
}));

const { TrackPlayerCloudTTSPlayer } = await import("./track-player-cloud-tts-player");

describe("TrackPlayerCloudTTSPlayer Realtime output", () => {
  it("writes Realtime WAV audio with a .wav extension", async () => {
    harness.writtenFiles.length = 0;
    const player = new TrackPlayerCloudTTSPlayer();
    await player.speak("hello", {
      ...DEFAULT_TTS_CONFIG,
      engine: "openai-compatible",
      openaiTtsEndpoint: "realtime",
      openaiTtsApiKey: "sk-test",
    });
    player.stop();

    expect(harness.writtenFiles).toHaveLength(1);
    expect(harness.writtenFiles[0]).toMatch(/\.wav$/u);
  });
});
