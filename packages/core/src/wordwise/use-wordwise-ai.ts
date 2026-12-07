import { useCallback, useEffect, useRef, useState } from "react";
import type { AIConfig } from "../types";
import { type WordWiseAIStatus, runWordWiseAI, wordWiseAIConfigured } from "./ai";
import type { WordWiseChapter } from "./reader";

export function useWordWiseAI(
  getConfig: () => AIConfig,
  apply: (chapter: WordWiseChapter, glosses: Record<string, string>) => void,
) {
  const [status, setStatus] = useState<WordWiseAIStatus>("offline");
  const job = useRef<AbortController | null>(null);
  const callbacks = useRef({ getConfig, apply });
  callbacks.current = { getConfig, apply };
  useEffect(() => () => job.current?.abort(), []);

  const schedule = useCallback((chapter: WordWiseChapter | null) => {
    job.current?.abort();
    const config = callbacks.current.getConfig();
    if (!chapter || !wordWiseAIConfigured(config)) {
      setStatus("offline");
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    let hasGlosses = false;
    setStatus("refining");
    void runWordWiseAI(config, chapter, controller.signal, (glosses) => {
      if (controller.signal.aborted) return;
      hasGlosses = true;
      callbacks.current.apply(chapter, glosses);
    })
      .catch((error) => {
        if (!controller.signal.aborted && error?.name !== "AbortError") {
          console.warn("[WordWise] Failed to refine chapter hints", error);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setStatus(hasGlosses ? "ready" : "offline");
      });
  }, []);

  return { status, schedule };
}
