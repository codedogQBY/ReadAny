export { bookMatchScore, findBestBookMatch } from "./book-match";
export type { MatchableBook } from "./book-match";
export { argbToHighlightColor, namedColorToHighlightColor, rgbToHighlightColor } from "./colors";
export { HIGHLIGHT_EXPORT_EXTENSIONS, parseHighlightExport } from "./detect";
export { describeHighlightImport, importHighlightExports } from "./importer";
export type {
  HighlightImportFile,
  HighlightImportSummary,
  HighlightLocator,
  ImportMessage,
} from "./importer";
export { installHighlightLocator, locateHighlights, locateHighlightsInBook } from "./locate";
export type {
  CfiModule,
  HighlightToLocate,
  LocatableBook,
  LocatableSection,
  LocatedHighlight,
} from "./locate";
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
