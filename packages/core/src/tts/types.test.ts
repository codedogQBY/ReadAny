import { describe, expect, it } from "vitest";

import { DEFAULT_XIAOMI_TTS_VOICE, XIAOMI_TTS_VOICES, normalizeTTSConfig } from "./types";

describe("normalizeTTSConfig", () => {
  it("preserves persisted default profile settings", () => {
    const config = normalizeTTSConfig({
      engine: "openai-compatible",
      activeProfileId: "openai-compatible-default",
      profiles: [
        {
          id: "openai-compatible-default",
          name: "Custom OpenAI TTS",
          provider: "openai-compatible",
          baseUrl: "https://example.com/v1",
          apiKey: "secret-key",
          endpoint: "chat-completions",
          model: "custom-tts",
          voice: "reader",
          format: "wav",
          stylePrompt: "Read calmly.",
        },
      ],
    });

    expect(config.openaiTtsBaseUrl).toBe("https://example.com/v1");
    expect(config.openaiTtsApiKey).toBe("secret-key");
    expect(config.openaiTtsEndpoint).toBe("chat-completions");
    expect(config.openaiTtsModel).toBe("custom-tts");
    expect(config.openaiTtsVoice).toBe("reader");
    expect(config.openaiTtsFormat).toBe("wav");
    expect(config.openaiTtsStylePrompt).toBe("Read calmly.");
  });

  it("preserves Xiaomi profile base URL settings", () => {
    const config = normalizeTTSConfig({
      engine: "xiaomi",
      activeProfileId: "xiaomi-mimo-default",
      profiles: [
        {
          id: "xiaomi-mimo-default",
          name: "Xiaomi Token Plan",
          provider: "xiaomi",
          baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
          apiKey: "tp-secret",
          voice: "冰糖",
          model: "mimo-v2.5-tts",
          format: "pcm16",
          stylePrompt: "Read softly.",
        },
      ],
    });

    expect(config.xiaomiBaseUrl).toBe("https://token-plan-cn.xiaomimimo.com/v1");
    expect(config.xiaomiApiKey).toBe("tp-secret");
    expect(config.xiaomiVoice).toBe("冰糖");
    expect(config.xiaomiStylePrompt).toBe("Read softly.");
  });

  it("falls back from removed Xiaomi voice IDs", () => {
    const config = normalizeTTSConfig({
      engine: "xiaomi",
      xiaomiVoice: "Ethan",
      activeProfileId: "xiaomi-mimo-default",
      profiles: [
        {
          id: "xiaomi-mimo-default",
          name: "Xiaomi MiMo",
          provider: "xiaomi",
          voice: "Serena",
        },
      ],
    });

    expect(config.xiaomiVoice).toBe(DEFAULT_XIAOMI_TTS_VOICE);
    expect(config.profiles.find((profile) => profile.id === "xiaomi-mimo-default")?.voice).toBe(
      DEFAULT_XIAOMI_TTS_VOICE,
    );
  });

  it("defaults the OpenAI profile to the Realtime API model", () => {
    const config = normalizeTTSConfig({ engine: "openai-compatible" });

    expect(config.openaiTtsEndpoint).toBe("realtime");
    expect(config.openaiTtsModel).toBe("gpt-realtime-2.1-mini");
    expect(config.openaiTtsFormat).toBe("wav");
  });

  it("migrates a persisted legacy official OpenAI profile to Realtime", () => {
    const config = normalizeTTSConfig({
      engine: "openai-compatible",
      activeProfileId: "openai-compatible-default",
      openaiTtsBaseUrl: "https://api.openai.com/v1",
      openaiTtsEndpoint: "audio-speech",
      openaiTtsModel: "gpt-4o-mini-tts",
      openaiTtsVoice: "fable",
      openaiTtsFormat: "mp3",
      profiles: [
        {
          id: "openai-compatible-default",
          name: "OpenAI Compatible",
          provider: "openai-compatible",
          baseUrl: "https://api.openai.com/v1",
          endpoint: "audio-speech",
          model: "gpt-4o-mini-tts",
          voice: "fable",
          format: "mp3",
        },
      ],
    });

    expect(config.openaiTtsEndpoint).toBe("realtime");
    expect(config.openaiTtsModel).toBe("gpt-realtime-2.1-mini");
    expect(config.openaiTtsVoice).toBe("alloy");
    expect(config.openaiTtsFormat).toBe("wav");
    expect(
      config.profiles.find((profile) => profile.id === "openai-compatible-default"),
    ).toMatchObject({
      endpoint: "realtime",
      model: "gpt-realtime-2.1-mini",
      voice: "alloy",
      format: "wav",
    });
  });

  it("keeps a custom OpenAI-compatible server on its legacy model and endpoint", () => {
    const config = normalizeTTSConfig({
      engine: "openai-compatible",
      activeProfileId: "openai-compatible-default",
      openaiTtsBaseUrl: "https://example.com/v1",
      openaiTtsEndpoint: "audio-speech",
      openaiTtsModel: "gpt-4o-mini-tts",
      openaiTtsVoice: "fable",
      openaiTtsFormat: "mp3",
      profiles: [
        {
          id: "openai-compatible-default",
          name: "Custom server",
          provider: "openai-compatible",
          baseUrl: "https://example.com/v1",
          endpoint: "audio-speech",
          model: "gpt-4o-mini-tts",
          voice: "fable",
          format: "mp3",
        },
      ],
    });

    expect(config.openaiTtsEndpoint).toBe("audio-speech");
    expect(config.openaiTtsModel).toBe("gpt-4o-mini-tts");
    expect(config.openaiTtsVoice).toBe("fable");
    expect(config.openaiTtsFormat).toBe("mp3");
  });

  it("keeps legacy defaults for a custom server without an explicit endpoint", () => {
    const config = normalizeTTSConfig({
      engine: "openai-compatible",
      activeProfileId: "openai-compatible-default",
      openaiTtsBaseUrl: "https://example.com/v1",
      openaiTtsModel: "gpt-4o-mini-tts",
      profiles: [
        {
          id: "openai-compatible-default",
          name: "Custom server",
          provider: "openai-compatible",
          baseUrl: "https://example.com/v1",
          model: "gpt-4o-mini-tts",
        },
      ],
    });

    expect(config.openaiTtsEndpoint).toBe("audio-speech");
    expect(config.openaiTtsModel).toBe("gpt-4o-mini-tts");
    expect(config.openaiTtsFormat).toBe("mp3");
  });

  it("matches Xiaomi MiMo V2.5 preset voices", () => {
    expect(XIAOMI_TTS_VOICES.map((voice) => voice.id)).toEqual([
      "mimo_default",
      "冰糖",
      "茉莉",
      "苏打",
      "白桦",
      "Mia",
      "Chloe",
      "Milo",
      "Dean",
    ]);
  });
});
