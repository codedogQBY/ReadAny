export { bookMatchScore, findBestBookMatch } from "./book-match";
export type { MatchableBook } from "./book-match";
export { argbToHighlightColor, namedColorToHighlightColor, rgbToHighlightColor } from "./colors";
export { HIGHLIGHT_EXPORT_EXTENSIONS, parseHighlightExport } from "./detect";
export { parseMrexpt } from "./moonreader";
export type { MoonReaderHighlight } from "./moonreader";
export { findHighlightSpan, normalizeForMatch, normalizeWithMap } from "./text-match";
export type { NormalizedText, TextSpan } from "./text-match";
export type {
  ExternalBook,
  ExternalHighlight,
  HighlightSource,
  ParsedHighlightExport,
} from "./types";
