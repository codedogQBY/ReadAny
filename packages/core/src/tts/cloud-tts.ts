import { getPlatformService } from "../services/platform";
import {
  DEFAULT_OPENAI_TTS_BASE_URL,
  DEFAULT_OPENAI_TTS_MODEL,
  DEFAULT_XIAOMI_TTS_BASE_URL,
  type TTSConfig,
  normalizeOpenAIRealtimeVoice,
  normalizeXiaomiTTSVoice,
} from "./types";

export const CLOUD_TTS_PCM_SAMPLE_RATE = 24000;

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function joinUrl(baseUrl: string, path: string): string {
  const normalizedBase = baseUrl.replace(/\/+$/u, "");
  const normalizedPath = path.replace(/^\/+/u, "");
  return `${normalizedBase}/${normalizedPath}`;
}

function openAIHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
}

export async function buildTTSHttpError(label: string, response: Response): Promise<Error> {
  let detail = "";
  try {
    detail = (await response.text()).trim();
  } catch {}
  const suffix = detail ? ` — ${detail.slice(0, 500)}` : "";
  return new Error(`${label} failed: ${response.status}${suffix}`);
}

export function isTTSAbortError(error: unknown): boolean {
  if (!error) return false;
  const maybeError = error as { name?: unknown; code?: unknown; message?: unknown };
  if (maybeError.name === "AbortError") return true;
  if (maybeError.code === "ERR_CANCELED" || maybeError.code === "ABORT_ERR") return true;
  const message =
    typeof maybeError.message === "string" ? maybeError.message : String(error);
  return /\b(aborted?|cancel(?:ed|led))\b/iu.test(message);
}

export function buildXiaomiTTSMessages(text: string, config: TTSConfig) {
  return [
    {
      role: "user",
      content: config.xiaomiStylePrompt || "自然、平稳、适合长时间听书。",
    },
    {
      role: "assistant",
      content: text,
    },
  ];
}

export function buildXiaomiTTSUrl(config: Pick<TTSConfig, "xiaomiBaseUrl">): string {
  return joinUrl(config.xiaomiBaseUrl || DEFAULT_XIAOMI_TTS_BASE_URL, "/chat/completions");
}

export function buildOpenAIChatTTSMessages(text: string, config: TTSConfig) {
  const stylePrompt = config.openaiTtsStylePrompt || "自然、平稳、适合长时间听书。";
  return [
    {
      role: "user",
      content: stylePrompt,
    },
    {
      role: "assistant",
      content: text,
    },
  ];
}

export async function fetchXiaomiTTSWav(text: string, config: TTSConfig): Promise<Uint8Array> {
  if (!config.xiaomiApiKey) throw new Error("Xiaomi MiMo API key is required");

  const platform = getPlatformService();
  const response = await platform.fetch(buildXiaomiTTSUrl(config), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": config.xiaomiApiKey,
    },
    body: JSON.stringify({
      model: "mimo-v2.5-tts",
      messages: buildXiaomiTTSMessages(text, config),
      audio: {
        format: "wav",
        voice: normalizeXiaomiTTSVoice(config.xiaomiVoice),
      },
    }),
  });

  if (!response.ok) {
    throw await buildTTSHttpError("Xiaomi MiMo TTS", response);
  }

  const result = (await response.json()) as {
    choices?: Array<{ message?: { audio?: { data?: string } } }>;
  };
  const audioData = result.choices?.[0]?.message?.audio?.data;
  if (!audioData) throw new Error("No audio data in Xiaomi MiMo response");
  return base64ToBytes(audioData);
}

const OPENAI_REALTIME_PCM_SAMPLE_RATE = 24000;

function buildOpenAIRealtimeTTSUrl(config: TTSConfig): string {
  const base = (config.openaiTtsBaseUrl || DEFAULT_OPENAI_TTS_BASE_URL).trim().replace(/\/+$/u, "");
  let wsBase = base;
  if (/^https:\/\//iu.test(wsBase)) wsBase = `wss://${wsBase.slice("https://".length)}`;
  else if (/^http:\/\//iu.test(wsBase)) wsBase = `ws://${wsBase.slice("http://".length)}`;
  else if (!/^wss?:\/\//iu.test(wsBase)) wsBase = `wss://${wsBase}`;
  const endpoint = /\/realtime$/iu.test(wsBase) ? wsBase : `${wsBase}/realtime`;
  const model = config.openaiTtsModel?.trim() || DEFAULT_OPENAI_TTS_MODEL;
  return `${endpoint}?model=${encodeURIComponent(model)}`;
}

function buildPcm16Wav(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) header[offset + i] = value.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + pcm.length, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, pcm.length, true);
  const wav = new Uint8Array(44 + pcm.length);
  wav.set(header);
  wav.set(pcm, 44);
  return wav;
}

export async function fetchOpenAIRealtimeTTSAudio(
  text: string,
  config: TTSConfig,
): Promise<Uint8Array> {
  if (!config.openaiTtsApiKey) throw new Error("OpenAI-compatible TTS API key is required");

  const platform = getPlatformService();
  const ws = await platform.createWebSocket(buildOpenAIRealtimeTTSUrl(config), {
    headers: { Authorization: `Bearer ${config.openaiTtsApiKey}` },
  });

  return new Promise<Uint8Array>((resolve, reject) => {
    let settled = false;
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    const settle = (next: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        ws.close();
      } catch {}
      next();
    };

    const timeout = setTimeout(() => {
      settle(() => reject(new Error("OpenAI Realtime TTS WebSocket timeout (60s)")));
    }, 60_000);

    ws.onMessage((raw) => {
      if (settled || typeof raw !== "string") return;
      let event: {
        type?: string;
        delta?: string;
        error?: { message?: string };
        response?: { status?: string };
      };
      try {
        event = JSON.parse(raw) as typeof event;
      } catch {
        return;
      }

      if (event.type === "error") {
        const message =
          typeof event.error?.message === "string" ? event.error.message : "unknown error";
        settle(() => reject(new Error(`OpenAI Realtime TTS error: ${message}`)));
        return;
      }

      if (event.type === "response.output_audio.delta") {
        if (typeof event.delta !== "string" || !event.delta) return;
        try {
          const bytes = base64ToBytes(event.delta);
          chunks.push(bytes);
          totalBytes += bytes.length;
        } catch {
          settle(() => reject(new Error("Invalid base64 audio in OpenAI Realtime response")));
        }
        return;
      }

      if (event.type === "response.done") {
        if (event.response?.status !== "completed") {
          settle(() => reject(new Error("OpenAI Realtime TTS response did not complete")));
          return;
        }
        if (totalBytes === 0) {
          settle(() => reject(new Error("OpenAI Realtime TTS produced no audio")));
          return;
        }
        if (totalBytes % 2 !== 0) {
          settle(() => reject(new Error("OpenAI Realtime TTS produced incomplete PCM audio")));
          return;
        }
        const pcm = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
          pcm.set(chunk, offset);
          offset += chunk.length;
        }
        const wav = buildPcm16Wav(pcm, OPENAI_REALTIME_PCM_SAMPLE_RATE);
        settle(() => resolve(wav));
      }
    });

    ws.onError((error) => {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : "WebSocket error";
      settle(() => reject(new Error(`OpenAI Realtime TTS WebSocket error: ${message}`)));
    });

    ws.onClose(() => {
      if (settled) return;
      settle(() => reject(new Error("OpenAI Realtime TTS WebSocket closed before response.done")));
    });

    const stylePrompt = config.openaiTtsStylePrompt || "自然、平稳、适合长时间听书。";
    const request = {
      type: "response.create",
      response: {
        output_modalities: ["audio"],
        instructions: `${stylePrompt}\nRead the supplied text aloud exactly as written.`,
        audio: {
          output: {
            format: { type: "audio/pcm", rate: OPENAI_REALTIME_PCM_SAMPLE_RATE },
            voice: normalizeOpenAIRealtimeVoice(config.openaiTtsVoice),
          },
        },
        input: [
          {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text }],
          },
        ],
      },
    };
    try {
      ws.send(JSON.stringify(request));
    } catch (error) {
      settle(() =>
        reject(
          new Error(
            `OpenAI Realtime TTS WebSocket send failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          ),
        ),
      );
    }
  });
}

export async function fetchOpenAITTSAudio(text: string, config: TTSConfig): Promise<Uint8Array> {
  if (!config.openaiTtsApiKey) throw new Error("OpenAI-compatible TTS API key is required");

  const platform = getPlatformService();
  if (config.openaiTtsEndpoint === "realtime") {
    return fetchOpenAIRealtimeTTSAudio(text, config);
  }

  if (config.openaiTtsEndpoint === "chat-completions") {
    const response = await platform.fetch(joinUrl(config.openaiTtsBaseUrl, "/chat/completions"), {
      method: "POST",
      headers: openAIHeaders(config.openaiTtsApiKey),
      body: JSON.stringify({
        model: config.openaiTtsModel,
        messages: buildOpenAIChatTTSMessages(text, config),
        audio: {
          format: config.openaiTtsFormat === "pcm16" ? "wav" : config.openaiTtsFormat,
          voice: config.openaiTtsVoice,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI-compatible chat TTS failed: ${response.status}`);
    }

    const result = (await response.json()) as {
      choices?: Array<{ message?: { audio?: { data?: string } } }>;
    };
    const audioData = result.choices?.[0]?.message?.audio?.data;
    if (!audioData) throw new Error("No audio data in OpenAI-compatible chat TTS response");
    return base64ToBytes(audioData);
  }

  const response = await platform.fetch(joinUrl(config.openaiTtsBaseUrl, "/audio/speech"), {
    method: "POST",
    headers: openAIHeaders(config.openaiTtsApiKey),
    body: JSON.stringify({
      model: config.openaiTtsModel,
      input: text,
      voice: config.openaiTtsVoice,
      response_format: config.openaiTtsFormat,
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI-compatible audio speech failed: ${response.status}`);
  }

  return new Uint8Array(await response.arrayBuffer());
}
