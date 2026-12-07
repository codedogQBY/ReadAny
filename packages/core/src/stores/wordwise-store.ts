import { create } from "zustand";
import type { WordWiseLevel } from "../wordwise/dictionary";
import { withPersist } from "./persist";

interface WordWiseStore {
  bookWordWiseEnabled: Record<string, boolean>;
  hintLevel: WordWiseLevel;
  aiRefineEnabled: boolean;
  knownWords: string[];
  setBookWordWise: (bookId: string, enabled: boolean) => void;
  setHintLevel: (level: WordWiseLevel) => void;
  setAIRefineEnabled: (enabled: boolean) => void;
  markWordKnown: (lemma: string) => void;
  removeKnownWord: (lemma: string) => void;
  clearKnownWords: () => void;
}

export const useWordWiseStore = create<WordWiseStore>()(
  withPersist<WordWiseStore>("wordwise-store", (set) => ({
    bookWordWiseEnabled: {},
    hintLevel: 3,
    aiRefineEnabled: false,
    knownWords: [],
    setBookWordWise: (bookId, enabled) =>
      set((state) => ({
        bookWordWiseEnabled: { ...state.bookWordWiseEnabled, [bookId]: enabled },
      })),
    setHintLevel: (hintLevel) => set({ hintLevel }),
    setAIRefineEnabled: (aiRefineEnabled) => set({ aiRefineEnabled }),
    markWordKnown: (word) =>
      set((state) => {
        const lemma = word.trim().toLowerCase();
        return lemma && !state.knownWords.includes(lemma)
          ? { knownWords: [...state.knownWords, lemma] }
          : state;
      }),
    removeKnownWord: (lemma) =>
      set((state) => ({
        knownWords: state.knownWords.filter((word) => word !== lemma.toLowerCase()),
      })),
    clearKnownWords: () => set({ knownWords: [] }),
  })),
);
