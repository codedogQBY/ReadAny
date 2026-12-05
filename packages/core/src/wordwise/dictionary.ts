export type WordWiseLevel = 1 | 2 | 3 | 4 | 5;
export type WordWiseEntry = [gloss: string, level: WordWiseLevel, phonetic: string, detail: string];

export interface WordWiseDictionary {
  v: 1;
  w: Record<string, WordWiseEntry>;
  i: Record<string, string>;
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

export function lookupWordWise(dictionary: WordWiseDictionary, word: string) {
  const surface = word
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\u00ad/g, "");
  for (const form of [surface, surface.replace(/'s$/, "")]) {
    const lemma = Object.prototype.hasOwnProperty.call(dictionary.i, form)
      ? dictionary.i[form]
      : form;
    if (Object.prototype.hasOwnProperty.call(dictionary.w, lemma)) {
      return { lemma, entry: dictionary.w[lemma] };
    }
  }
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
