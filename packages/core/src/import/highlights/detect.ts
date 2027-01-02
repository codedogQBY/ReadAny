import { looksLikeBoox, parseBoox } from "./boox";
import { looksLikeKindleClippings, parseKindleClippings } from "./kindle-clippings";
import { looksLikeKindleNotebook, parseKindleNotebook } from "./kindle-notebook";
import { looksLikeMrexpt, parseMoonReaderExport } from "./moonreader";
import { looksLikeReadwiseCsv, parseReadwiseCsv } from "./readwise-csv";
import type { ExternalBook, HighlightSource, ParsedHighlightExport } from "./types";

interface Format {
  source: HighlightSource;
  extensions: string[];
  sniff: (content: string) => boolean;
  parse: (content: string) => ExternalBook[];
}

// Order matters: the most specific signatures first.
const FORMATS: Format[] = [
  {
    source: "moonreader",
    extensions: ["mrexpt"],
    sniff: looksLikeMrexpt,
    parse: parseMoonReaderExport,
  },
  {
    source: "kindle-notebook",
    extensions: ["html", "htm"],
    sniff: looksLikeKindleNotebook,
    parse: parseKindleNotebook,
  },
  { source: "boox", extensions: ["txt"], sniff: looksLikeBoox, parse: parseBoox },
  {
    source: "kindle-clippings",
    extensions: ["txt"],
    sniff: looksLikeKindleClippings,
    parse: parseKindleClippings,
  },
  { source: "readwise", extensions: ["csv"], sniff: looksLikeReadwiseCsv, parse: parseReadwiseCsv },
];

/** File extensions the importer accepts (for file pickers). */
export const HIGHLIGHT_EXPORT_EXTENSIONS = ["mrexpt", "txt", "html", "htm", "csv"];

/**
 * Recognise a highlight export by content (the extension only decides
 * between formats that both match) and parse it. Returns null when the file
 * isn't a format we know.
 */
export function parseHighlightExport(
  fileName: string,
  content: string,
): ParsedHighlightExport | null {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  const candidates = FORMATS.filter((format) => format.sniff(content));
  const format =
    candidates.find((candidate) => candidate.extensions.includes(extension)) ??
    candidates[0] ??
    (extension === "mrexpt" ? FORMATS[0] : undefined);
  if (!format) return null;
  return { source: format.source, books: format.parse(content) };
}
