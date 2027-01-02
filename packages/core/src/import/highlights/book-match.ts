/**
 * Decide which library book an exported book belongs to.
 *
 * Exports name books in different ways: Kindle uses the store title with a
 * subtitle, Boox often uses the file name ("Author - 1998 - Title"), Moon+
 * uses the book's metadata title. We compare normalised word sets and accept
 * a match only when the library title is fully (or almost fully) present.
 * Picking the wrong book is harmless in the end (its highlights simply won't
 * be found in the text) but we still want to be conservative.
 */

export interface MatchableBook {
  id: string;
  title: string;
  author?: string;
}

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "of",
  "and",
  "le",
  "la",
  "les",
  "de",
  "der",
  "die",
  "das",
]);

export function words(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .normalize("NFKD")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replace(/\.(epub|pdf|mobi|azw3?|fb2|txt)$/i, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function significant(list: string[]): string[] {
  const filtered = list.filter((w) => !STOP_WORDS.has(w));
  return filtered.length > 0 ? filtered : list;
}

/** Title without subtitle: "Thinking, Fast and Slow: A Guide" -> "Thinking, Fast and Slow". */
function mainTitle(title: string): string {
  return title.split(/\s[:(\[|]|:\s|\s[-–—]\s/)[0] || title;
}

function coverage(needles: string[], haystack: Set<string>): number {
  if (needles.length === 0) return 0;
  return needles.filter((w) => haystack.has(w)).length / needles.length;
}

/** 0..1, how confident we are that `external` is `book`. */
export function bookMatchScore(
  external: { title: string; author?: string },
  book: MatchableBook,
): number {
  const extTitle = words(external.title).join(" ");
  const libTitle = words(book.title).join(" ");
  if (!extTitle || !libTitle) return 0;
  if (extTitle === libTitle) return 1;

  const extMain = words(mainTitle(external.title)).join(" ");
  const libMain = words(mainTitle(book.title)).join(" ");
  if (extMain && extMain === libMain && extMain.length >= 3) return 0.95;

  const libWords = significant(words(mainTitle(book.title)));
  const extWords = significant(words(mainTitle(external.title)));
  const extPool = new Set([...words(external.title), ...words(external.author)]);
  const libTitlePool = new Set(words(book.title));

  const authorWords = significant(words(book.author));
  const authorMatches = authorWords.length > 0 && coverage(authorWords, extPool) > 0;

  // One-word library titles ("It", "Dune") are too easy to find by accident:
  // beyond an exact match, accept them only when the author is named as well,
  // and score them below any longer title that also matches.
  if (libWords.length < 2) {
    return libWords.length === 1 && extPool.has(libWords[0]) && authorMatches ? 0.7 : 0;
  }

  const forward = coverage(libWords, extPool); // library title inside the export's title/file name
  const backward = coverage(extWords, libTitlePool); // export title inside library title
  const best = Math.max(forward, backward);
  if (best < 0.8) return 0;

  const authorBonus = authorMatches ? 0.1 : 0;
  return Math.min(0.9, best * 0.8 + authorBonus);
}

export function findBestBookMatch<T extends MatchableBook>(
  external: { title: string; author?: string },
  books: T[],
  threshold = 0.6,
): T | null {
  let best: T | null = null;
  let bestScore = threshold;
  for (const book of books) {
    const score = bookMatchScore(external, book);
    if (score > bestScore) {
      best = book;
      bestScore = score;
    }
  }
  return best;
}
