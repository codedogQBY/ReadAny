export type WordWiseLevel = 1 | 2 | 3 | 4 | 5;
export type WordWiseEntry = [gloss: string, level: WordWiseLevel, phonetic: string, detail: string];
export type LookupOnlyEntry = [gloss: string, phonetic: string, detail: string];

export interface WordWiseDictionary {
  v: 1;
  w: Record<string, WordWiseEntry>;
  i: Record<string, string>;
  b?: Record<string, LookupOnlyEntry>;
  bi?: Record<string, string>;
}

export interface WordDictionaryResult {
  word: string;
  lemma: string;
  gloss: string;
  phonetic: string;
  detail: string;
  level?: WordWiseLevel;
}

export interface WordWiseOccurrence {
  id: string;
  word: string;
  lemma: string;
  gloss: string;
  sentence: string;
}

export interface WordWiseTap extends Omit<WordWiseOccurrence, "id"> {
  aiGloss?: string;
  phonetic: string;
  detail: string;
  level: WordWiseLevel;
  rect: { x: number; y: number; width: number; height: number };
}

function hasOwn(table: object, key: string) {
  return Object.prototype.hasOwnProperty.call(table, key);
}

function normalizeWord(word: string) {
  return word
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\u00ad/g, "");
}

function candidateForms(surface: string) {
  const base = surface.replace(/'s$/, "");
  return base === surface ? [surface] : [surface, base];
}

export function lookupWordWise(dictionary: WordWiseDictionary, word: string) {
  for (const form of candidateForms(normalizeWord(word))) {
    const lemma = hasOwn(dictionary.i, form) ? dictionary.i[form] : form;
    if (hasOwn(dictionary.w, lemma)) {
      return { lemma, entry: dictionary.w[lemma] };
    }
  }
}

export function extractLookupWord(text: string): string | null {
  const word = text
    .replace(/\u00ad/g, "")
    .replace(/[’‘]/g, "'")
    .replace(/[‐‑‒–—―﹘﹣－]/g, "-")
    .replace(
      /^[\s.,!?;:"'()[\]{}<>…“”«»‹›，。！？；：、（）［］｛｝【】《》〈〉「」『』-]+|[\s.,!?;:"'()[\]{}<>…“”«»‹›，。！？；：、（）［］｛｝【】《》〈〉「」『』-]+$/g,
      "",
    );
  return /^[A-Za-z]+(?:['-][A-Za-z]+)*$/.test(word) ? word : null;
}

export function canUseWordWiseDictionary(text: string, targetLang: string): string | null {
  return targetLang === "zh-CN" ? extractLookupWord(text) : null;
}

export function lookupSelectionWord(
  dictionary: WordWiseDictionary,
  text: string,
  targetLang: string,
): WordDictionaryResult | null {
  const word = canUseWordWiseDictionary(text, targetLang);
  if (!word) return null;
  const match = lookupWordWise(dictionary, word);
  if (match) {
    const [gloss, level, phonetic, detail] = match.entry;
    return { word, lemma: match.lemma, gloss, phonetic, detail, level };
  }

  for (const form of candidateForms(word.toLowerCase())) {
    const lemma =
      dictionary.bi && hasOwn(dictionary.bi, form)
        ? dictionary.bi[form]
        : hasOwn(dictionary.i, form)
          ? dictionary.i[form]
          : form;
    if (dictionary.b && hasOwn(dictionary.b, lemma)) {
      const [gloss, phonetic, detail] = dictionary.b[lemma];
      return { word, lemma, gloss, phonetic, detail };
    }
    if (hasOwn(dictionary.w, lemma)) {
      const [gloss, level, phonetic, detail] = dictionary.w[lemma];
      return { word, lemma, gloss, phonetic, detail, level };
    }
  }
  return null;
}

let dictionaries = new Map<string, Promise<WordWiseDictionary>>();

export function loadWordWiseDictionary(url: string): Promise<WordWiseDictionary> {
  let pending = dictionaries.get(url);
  if (!pending) {
    // The localhost port may change between reader sessions.
    dictionaries = new Map();
    pending = (async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Word Wise dictionary HTTP ${response.status}`);
      let json: string;
      if (typeof DecompressionStream === "function" && response.body) {
        const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
        json = await new Response(stream).text();
      } else {
        const { gunzipSync, strFromU8 } = await import("fflate");
        json = strFromU8(gunzipSync(new Uint8Array(await response.arrayBuffer())));
      }
      const dictionary = JSON.parse(json) as WordWiseDictionary;
      if (dictionary.v !== 1 || !dictionary.w || !dictionary.i)
        throw new Error("Invalid Word Wise dictionary");
      return dictionary;
    })();
    dictionaries.set(url, pending);
    void pending.catch(() => {
      if (dictionaries.get(url) === pending) dictionaries.delete(url);
    });
  }
  return pending;
}
