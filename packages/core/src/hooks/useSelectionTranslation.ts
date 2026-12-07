import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  type WordDictionaryResult,
  type WordWiseDictionary,
  canUseWordWiseDictionary,
  lookupSelectionWord,
} from "../wordwise/dictionary";

interface SelectionTranslationOptions<TargetLang extends string> {
  text: string;
  targetLang: TargetLang;
  loadDictionary: () => Promise<WordWiseDictionary>;
  translateRemote: (input: string, targetLang: TargetLang) => Promise<string>;
}

export function useSelectionTranslation<TargetLang extends string>({
  text,
  targetLang,
  loadDictionary,
  translateRemote,
}: SelectionTranslationOptions<TargetLang>) {
  const [dictResult, setDictResult] = useState<WordDictionaryResult | null>(null);
  const [dictChecking, setDictChecking] = useState(false);
  const [remoteRequested, setRemoteRequested] = useState(false);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteTranslation, setRemoteTranslation] = useState<string | null>(null);

  const selectionSeqRef = useRef(0);
  const remoteSeqRef = useRef(0);
  const remoteStartedForSelectionRef = useRef(false);
  const mountedRef = useRef(false);
  const adaptersRef = useRef({ loadDictionary, translateRemote });

  useLayoutEffect(() => {
    adaptersRef.current = { loadDictionary, translateRemote };
  }, [loadDictionary, translateRemote]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      remoteSeqRef.current++;
    };
  }, []);

  const triggerRemote = useCallback(async () => {
    if (!mountedRef.current) return;
    remoteStartedForSelectionRef.current = true;
    const seq = ++remoteSeqRef.current;
    setRemoteRequested(true);
    setRemoteLoading(true);
    setRemoteError(null);
    setRemoteTranslation(null);

    const isCurrent = () => mountedRef.current && seq === remoteSeqRef.current;
    try {
      const input = text.replace(/\n/g, " ").trim();
      const translation = await adaptersRef.current.translateRemote(input, targetLang);
      if (isCurrent()) setRemoteTranslation(translation);
    } catch (error) {
      if (isCurrent()) setRemoteError(error instanceof Error ? error.message : String(error));
    } finally {
      if (isCurrent()) setRemoteLoading(false);
    }
  }, [text, targetLang]);

  useLayoutEffect(() => {
    const selSeq = ++selectionSeqRef.current;
    remoteSeqRef.current++;
    remoteStartedForSelectionRef.current = false;
    setDictResult(null);
    setRemoteRequested(false);
    setRemoteLoading(false);
    setRemoteError(null);
    setRemoteTranslation(null);

    const word = canUseWordWiseDictionary(text, targetLang);
    setDictChecking(word !== null);
    const isCurrent = () => mountedRef.current && selSeq === selectionSeqRef.current;

    async function checkSelection() {
      // Wait until the commit settles so Strict Mode's effect replay starts just one lookup.
      await Promise.resolve();
      if (!isCurrent()) return;

      let hit: WordDictionaryResult | null = null;
      if (word) {
        try {
          const dictionary = await adaptersRef.current.loadDictionary();
          hit = lookupSelectionWord(dictionary, text, targetLang);
        } catch (error) {
          // A dictionary load failure follows the same fallback path as a miss.
          console.warn("[useSelectionTranslation] Failed to load offline dictionary:", error);
        }
        if (!isCurrent()) return;
        setDictChecking(false);
      }

      if (hit) setDictResult(hit);
      else if (!remoteStartedForSelectionRef.current) void triggerRemote();
    }

    void checkSelection();
  }, [text, targetLang, triggerRemote]);

  return {
    dictResult,
    dictChecking,
    remoteRequested,
    remoteLoading,
    remoteError,
    remoteTranslation,
    triggerRemote,
  };
}
