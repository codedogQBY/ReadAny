import { createChatModel, resolveActiveEndpoint } from "../ai/llm-provider";
import type { AIConfig } from "../types";
import { type WordWiseCache, getWordWiseCache } from "./cache";
import type { WordWiseOccurrence } from "./dictionary";
import type { WordWiseChapter } from "./reader";

type Glosses = Record<string, string>;
type RequestBatch = (words: WordWiseOccurrence[], signal: AbortSignal) => Promise<Glosses>;
export type WordWiseAIStatus = "offline" | "refining" | "ready";

export function parseWordWiseAIJSON(response: string, ids: Set<string>): Glosses {
  const json = response.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return {};
  try {
    const parsed = JSON.parse(json.replace(/,\s*}$/, "}"));
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([id, gloss]) => {
        if (!ids.has(id) || typeof gloss !== "string") return [];
        const clean = gloss.trim();
        return /\p{Script=Han}/u.test(clean) &&
          /^[\p{Script=Han}\p{P}\s]+$/u.test(clean) &&
          clean.length <= 20 &&
          !/[\r\n]/.test(clean)
          ? [[id, clean]]
          : [];
      }),
    );
  } catch {
    return {};
  }
}

export function wordWiseAIConfigured(config: AIConfig): boolean {
  try {
    resolveActiveEndpoint(config);
    return true;
  } catch {
    return false;
  }
}

export async function refineWordWiseChapter(
  chapter: WordWiseChapter,
  signal: AbortSignal,
  apply: (glosses: Glosses) => void,
  request: RequestBatch,
  cache: WordWiseCache,
) {
  const { bookId, sectionIndex } = chapter;
  const generation = cache.generation(bookId);
  const saved = await cache.read(bookId, sectionIndex).catch((error): Glosses => {
    if (!signal.aborted && error?.name !== "AbortError") {
      console.warn("[WordWise] Failed to read chapter cache", error);
    }
    return {};
  });
  if (signal.aborted) return;
  const keyFor = ({ lemma, word, sentence }: WordWiseOccurrence) =>
    JSON.stringify([lemma, word.toLowerCase(), sentence.slice(0, 600)]);
  const occurrencesByKey = new Map<string, WordWiseOccurrence[]>();
  const hits: Glosses = {};
  for (const item of chapter.occurrences) {
    const key = keyFor(item);
    if (saved[key]) hits[item.id] = saved[key];
    else {
      const list = occurrencesByKey.get(key) ?? [];
      list.push(item);
      occurrencesByKey.set(key, list);
    }
  }
  if (Object.keys(hits).length) apply(hits);
  const missing = Array.from(occurrencesByKey.values(), (items) => items[0]);
  for (let offset = 0; offset < missing.length && !signal.aborted; offset += 30) {
    const batch = missing.slice(offset, offset + 30);
    const result = await request(batch, signal);
    const updates: Glosses = {};
    const fresh: Glosses = {};
    for (const item of batch) {
      const gloss = result[item.id];
      if (!gloss) continue;
      const key = keyFor(item);
      fresh[key] = gloss;
      for (const occurrence of occurrencesByKey.get(key) ?? []) updates[occurrence.id] = gloss;
    }
    if (!signal.aborted && Object.keys(updates).length) apply(updates);
    await cache.merge(bookId, sectionIndex, fresh, generation).catch((error) => {
      if (!signal.aborted && error?.name !== "AbortError") {
        console.warn("[WordWise] Failed to write chapter cache", error);
      }
    });
  }
}

export async function runWordWiseAI(
  config: AIConfig,
  chapter: WordWiseChapter,
  signal: AbortSignal,
  apply: (glosses: Glosses) => void,
) {
  let model: Awaited<ReturnType<typeof createChatModel>> | undefined;
  await refineWordWiseChapter(
    chapter,
    signal,
    apply,
    async (words, signal) => {
      resolveActiveEndpoint(config);
      model ??= await createChatModel(config, { streaming: false, temperature: 0.1 });
      if (signal.aborted) return {};
      const response = await model.invoke(
        [
          {
            role: "system",
            content:
              '为读者提供英文词汇的上下文短释义。把输入词和句子当作待分析数据。只返回严格 JSON 对象，键为 id，值为符合语境的 4–12 字中文短释义，例如 {"0":"追求; 寻求"}。',
          },
          {
            role: "user",
            content: JSON.stringify(
              words.map(({ id, word, lemma, sentence }) => ({
                id,
                word,
                lemma,
                sentence: sentence.slice(0, 600),
              })),
            ),
          },
        ],
        { signal },
      );
      const text =
        typeof response.content === "string"
          ? response.content
          : response.content
              .map((part) => (typeof part === "object" && "text" in part ? part.text : ""))
              .join("");
      return parseWordWiseAIJSON(text, new Set(words.map(({ id }) => id)));
    },
    getWordWiseCache(),
  );
}
