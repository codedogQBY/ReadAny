/**
 * Moon+ Reader highlight export (.mrexpt) parser.
 *
 * Moon+ Reader writes one plain-text file per book when you export highlights
 * ("Export to file" in the bookmarks / highlights list). Layout:
 *
 *   <header line 1>        e.g. "1116625"
 *   indent:true            (header lines until the first lone "#")
 *   trim:false
 *   #
 *   <id>
 *   <book title>
 *   <book path>
 *   <book path, lower-cased>
 *   <spine index>          0-based chapter / section index
 *   <unused>               always 0
 *   <char offset>          offset of the highlight in the chapter text (Moon+'s own text model)
 *   <length>               highlighted character count (0 = plain bookmark)
 *   <color>                signed 32-bit ARGB int
 *   <timestamp>            ms since epoch
 *   <bookmark text>
 *   <note>                 newlines encoded as "<BR>"
 *   <highlighted text>     newlines encoded as "<BR>"
 *   <underline flag>
 *   <strikethrough flag>
 *   <squiggly flag>
 *   #
 *   ...
 *
 * Every field sits on exactly one line, so records are parsed by line count
 * rather than by splitting on "#": notes may legitimately contain "#".
 */

import { argbToHighlightColor } from "./colors";
import { BookCollector, type ExternalBook } from "./types";

export interface MoonReaderHighlight {
  id: string;
  bookTitle: string;
  bookPath: string;
  /** 0-based spine index of the section the highlight is in */
  sectionIndex: number;
  /** Moon+ character offset inside the section (a hint, not a DOM offset) */
  offset: number;
  length: number;
  /** Signed 32-bit ARGB color as stored by Moon+ */
  color: number;
  /** ms since epoch; 0 when missing */
  timestamp: number;
  note: string;
  text: string;
}

const FIELDS_PER_RECORD = 16;

function toInt(value: string | undefined, fallback = 0): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function decodeField(value: string | undefined): string {
  return (value ?? "").replace(/<BR>/gi, "\n").trim();
}

/** Parse the contents of a .mrexpt file. Bookmarks without text are dropped. */
export function parseMrexpt(content: string): MoonReaderHighlight[] {
  const lines = content.replace(/^﻿/, "").split(/\r?\n/);
  const highlights: MoonReaderHighlight[] = [];

  let i = lines.indexOf("#");
  if (i < 0) return highlights;

  while (i < lines.length) {
    if (lines[i] !== "#") {
      i++;
      continue;
    }
    const fields = lines.slice(i + 1, i + 1 + FIELDS_PER_RECORD);
    i += 1 + FIELDS_PER_RECORD;
    // id, title, path, lpath, section, unused, offset, length, color, timestamp, bookmark, note, text
    if (fields.length < 13) break;

    const text = decodeField(fields[12]);
    const length = toInt(fields[7]);
    if (!text || length === 0) continue;

    highlights.push({
      id: fields[0].trim(),
      bookTitle: fields[1].trim(),
      bookPath: fields[2].trim(),
      sectionIndex: toInt(fields[4]),
      offset: toInt(fields[6]),
      length,
      color: toInt(fields[8]),
      timestamp: toInt(fields[9]),
      note: decodeField(fields[11]),
      text,
    });
  }

  return highlights;
}

/** Moon+ Reader export -> books. */
export function parseMoonReaderExport(content: string): ExternalBook[] {
  const collector = new BookCollector();
  for (const h of parseMrexpt(content)) {
    collector.add(h.bookTitle, undefined, {
      text: h.text,
      note: h.note || undefined,
      color: argbToHighlightColor(h.color),
      createdAt: h.timestamp > 0 ? h.timestamp : undefined,
      sectionIndex: h.sectionIndex,
      offsetHint: h.offset,
    });
  }
  return collector.result();
}

/** Cheap check used by format detection. */
export function looksLikeMrexpt(content: string): boolean {
  const head = content.slice(0, 400);
  return /^#\r?$/m.test(head) && /(^|\n)(indent|trim):(true|false)/.test(head);
}
