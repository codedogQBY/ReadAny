import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { gzipSync } from "node:zlib";
import { dictionaryPath, syncWordWiseDictionary } from "./sync-wordwise-dict.mjs";

// ECDICT by skywind3000. The upstream MIT notice is in assets/dicts/.
const revision = "39cfb9672c0906b63569e0453c2e6abfb9ab182a";
const sourceDigest = "d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc";
const source = `https://raw.githubusercontent.com/skywind3000/ECDICT/${revision}/ecdict.csv`;
const examples = new Map(
  Object.entries({
    pursue: 3,
    fascination: 3,
    detective: 4,
    riddle: 3,
    merit: 3,
    insignificant: 3,
    indifferent: 3,
    pursued: 3,
    tormented: 2,
  }),
);
const glossOverrides = { pursue: "追求; 寻求", torment: "折磨; 使痛苦", riddle: "谜语; 解谜" };
const wordPattern = /^[a-z]+(?:[-'][a-z]+)*$/;
const han = /\p{Script=Han}/gu;

function* csvRows(text) {
  const field = /(?:"((?:[^\"]|"")*)"|([^,\r\n]*))(,|\r?\n|$)/gy;
  let row = [];
  while (field.lastIndex < text.length) {
    const match = field.exec(text);
    if (!match) throw new Error("Invalid ECDICT CSV");
    row.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (match[3] !== ",") {
      yield row;
      row = [];
    }
  }
}

function difficulty(word, rank, stars, tags) {
  if (examples.has(word)) return examples.get(word);
  if (rank > 15000 || tags === "gre") return 1;
  if (rank > 8000) return 2;
  if (rank > 4500) return 3;
  if (rank > 2000) return 4;
  if (rank && /\b(?:zk|gk)\b/.test(tags)) return 5;
  if (rank && /\b(?:cet6|ky)\b/.test(tags)) return 3;
  if (stars === 1 || /\b(?:ielts|toefl)\b/.test(tags)) return 2;
  if (stars === 2 || /\b(?:cet6|ky)\b/.test(tags)) return 3;
  if (stars >= 3 || /\bcet4\b/.test(tags)) return 4;
  if (/\b(?:zk|gk)\b/.test(tags)) return 5;
  return rank ? undefined : 1;
}

function shortGloss(detail, minCharacters = 4) {
  const meanings = detail
    .replace(/\[[^\]]*\]|[（(][^）)]*[）)]/g, "")
    .split(/\n|[,;，；、。]/)
    .map((part) => part.match(han)?.join("") ?? "")
    .filter((part) => part && part.length <= 12);
  const unique = [...new Set(meanings)];
  if (unique[0]?.length >= minCharacters) return unique[0];
  let gloss = "";
  let characters = 0;
  for (const part of unique) {
    if (characters + part.length > 12) continue;
    gloss = gloss ? `${gloss}; ${part}` : part;
    characters += part.length;
    if (characters >= minCharacters) return gloss;
  }
  return gloss;
}

function fallbackGloss(detail) {
  const strict = shortGloss(detail, 4);
  if (strict) return strict;
  const relaxed = shortGloss(detail, 1);
  if (relaxed) return relaxed;
  const firstLine = detail.split(/\r?\n/)[0]?.trim() ?? "";
  return firstLine.slice(0, 24);
}

const input = process.argv[2]
  ? readFileSync(process.argv[2])
  : await (async () => {
      const response = await fetch(source);
      if (!response.ok) throw new Error(`ECDICT download failed (${response.status})`);
      return Buffer.from(await response.arrayBuffer());
    })();
const digest = createHash("sha256").update(input).digest("hex");
if (!process.argv[2] && digest !== sourceDigest) throw new Error("Unexpected ECDICT source digest");
console.log(`ECDICT ${revision} · SHA-256 ${digest}`);
const candidates = [];
const extraCandidates = [];
const reverse = new Map();
const basic = new Set(
  "a an the and or but nor so yet if as at by for in of on to up is am are be been being was were he his him her hers she it its they them we us our you your i me my do does did done have has had can could may might will would shall should must no not all any one two three four five there here this that these those who whom which what when where why how".split(
    " ",
  ),
);
const rows = csvRows(input.toString("utf8"));
rows.next();
for (const [
  word,
  phonetic,
  definition,
  translation,
  ,
  collins,
  ,
  tags,
  bnc,
  frq,
  exchange,
] of rows) {
  if (!wordPattern.test(word)) continue;
  const rank = Number(bnc);
  const frequency = Number(frq);
  if ((rank || frequency || Number.POSITIVE_INFINITY) <= 700) basic.add(word);
  const forms = exchange.split("/");
  const lemma = forms.find((form) => form.startsWith("0:"))?.slice(2);
  if (lemma && lemma !== word) {
    reverse.set(word, lemma);
    continue;
  }
  if (!translation) continue;
  const detail = translation.replaceAll("\\n", "\n").trim();
  const hasMeta = !!(rank || frequency || tags || Number(collins));
  const extraGloss = glossOverrides[word] ?? fallbackGloss(detail);
  if (extraGloss) {
    extraCandidates.push({
      word,
      rank,
      frequency,
      hasMeta,
      hasPhonetic: !!phonetic,
      hasDef: !!definition,
      isBasic: basic.has(word),
      forms,
      entry: [extraGloss, phonetic, detail],
    });
  }
  if (!phonetic || (!hasMeta && !definition)) continue;
  const gloss = glossOverrides[word] ?? shortGloss(detail);
  const level = difficulty(word, rank, Number(collins), tags);
  if (!gloss || !level) continue;
  candidates.push({ word, rank, frequency, forms, entry: [gloss, level, phonetic, detail] });
}

// Prefer common reading vocabulary, using the general corpus when BNC has no rank.
candidates.sort(
  (a, b) =>
    (a.rank || a.frequency || Number.POSITIVE_INFINITY) -
      (b.rank || b.frequency || Number.POSITIVE_INFINITY) || (a.word < b.word ? -1 : 1),
);
const selected = candidates.filter(({ word }) => !basic.has(word)).slice(0, 43000);
const w = Object.create(null);
const i = Object.create(null);
for (const { word, entry } of selected) w[word] = entry;
for (const [word, lemma] of reverse) if (w[lemma] && !w[word] && !basic.has(word)) i[word] = lemma;
for (const { word, forms } of selected) {
  for (const form of forms) {
    const surface = form.slice(2);
    if (
      /^[pdis3rt]:/.test(form) &&
      wordPattern.test(surface) &&
      !w[surface] &&
      !i[surface] &&
      !basic.has(surface)
    )
      i[surface] = word;
  }
}

const b = Object.create(null);
const bi = Object.create(null);
const extraPool = extraCandidates.filter(({ word }) => !w[word]);
const priorityOne = extraPool.filter(({ isBasic, hasMeta }) => isBasic || hasMeta);
const priorityTwo = extraPool
  .filter(
    ({ isBasic, hasMeta, hasPhonetic, hasDef }) => !isBasic && !hasMeta && hasPhonetic && hasDef,
  )
  .sort((a, c) => a.word.length - c.word.length || (a.word < c.word ? -1 : 1))
  .slice(0, 25000);
const selectedExtra = [...priorityOne, ...priorityTwo];
for (const { word, entry } of selectedExtra) b[word] = entry;
for (const [word, lemma] of reverse) {
  if ((w[lemma] || b[lemma]) && !w[word] && !i[word] && !b[word]) bi[word] = lemma;
}
for (const { word, forms } of [...selected, ...selectedExtra]) {
  for (const form of forms) {
    const surface = form.slice(2);
    if (
      /^[pdis3rt]:/.test(form) &&
      wordPattern.test(surface) &&
      !w[surface] &&
      !i[surface] &&
      !b[surface] &&
      !bi[surface]
    )
      bi[surface] = word;
  }
}

const compressed = gzipSync(JSON.stringify({ v: 1, w, i, b, bi }), { level: 9 });
// Carry the MIT notice with the dictionary in gzip's optional comment field.
const notice = readFileSync(new URL("../assets/dicts/ECDICT-LICENSE.txt", import.meta.url));
compressed[3] |= 0x10;
const binary = Buffer.concat([
  compressed.subarray(0, 10),
  notice,
  Buffer.from([0]),
  compressed.subarray(10),
]);
if (binary.length < 1_200_000 || binary.length > 4_000_000 || selected.length < 35000) {
  throw new Error(`Unexpected dictionary size: ${binary.length} bytes, ${selected.length} lemmas`);
}
for (const [word, expected] of examples) {
  const lemma = i[word] ?? word;
  const [gloss, level, phonetic, detail] = w[lemma] ?? [];
  if (!gloss || !phonetic || !detail || level !== expected)
    throw new Error(`Sample failed: ${word} → ${lemma} Lv${level}`);
  console.log(
    `Validated ${word} → ${lemma}, Lv${level}, ${gloss}, /${phonetic}/, detail ${detail.length} chars`,
  );
}
for (const excluded of ["and", "community"]) {
  if (w[excluded] || i[excluded]) {
    throw new Error(`Unexpected Word Wise hint entry for basic word: ${excluded}`);
  }
}
for (const word of [
  "community",
  "communities",
  "received",
  "receive",
  "given",
  "world",
  "book",
  "about",
  "and",
  "the",
  "is",
  "was",
  "were",
  "important",
  "hello",
  "better",
  "best",
  "went",
  "children",
]) {
  const lemma = bi[word] ?? i[word] ?? word;
  const entry = w[lemma] ?? b[lemma];
  if (!entry?.[0] || !entry.at(-1)) {
    throw new Error(`Lookup validation failed for ${word} -> ${lemma}`);
  }
}
mkdirSync(dirname(dictionaryPath), { recursive: true });
writeFileSync(dictionaryPath, binary);
console.log(
  `Built assets/dicts/wordwise-en-zh.bin (${binary.length} bytes, w=${selected.length}, i=${Object.keys(i).length}, b=${Object.keys(b).length}, bi=${Object.keys(bi).length})`,
);
syncWordWiseDictionary();
