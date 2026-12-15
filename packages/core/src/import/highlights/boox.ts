/**
 * Onyx Boox NeoReader annotation export (Contents -> Annotations -> Export -> TXT).
 *
 *   Reading Notes | <<Book Title>>Author
 *   Chapter title (optional)
 *   2025-12-08 16:57  |  Page No.: 7
 *   Highlighted text, possibly
 *   over several lines
 *   【Annotation】My note
 *   -------------------
 *
 * The header and the note marker are translated on non-English firmware
 * (e.g. "阅读笔记", "【批注】"), so we key on structure: the <<title>> header,
 * the date | page line, and any 【...】 marker.
 */

import type { ExternalBook, ExternalHighlight } from "./types";

const HEADER = /^[^\n|]*\|\s*<<(.+?)>>(.*)$/;
const ENTRY_LINE = /^\s*(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*\|/;
const SEPARATOR = /^-{10,}\s*$/;
const NOTE_MARKER = /【[^】]{1,20}】/;

export function looksLikeBoox(content: string): boolean {
  const firstLine = content.replace(/^﻿/, "").split(/\r?\n/, 1)[0] ?? "";
  return HEADER.test(firstLine) && /^\s*\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}.*\|/m.test(content);
}

export function parseBoox(content: string): ExternalBook[] {
  const lines = content.replace(/^﻿/, "").split(/\r?\n/);
  const header = lines[0]?.match(HEADER);
  if (!header) return [];
  const title = header[1].trim();
  const author = header[2].trim() || undefined;

  const highlights: ExternalHighlight[] = [];
  let block: string[] = [];
  const flush = () => {
    const entryIndex = block.findIndex((line) => ENTRY_LINE.test(line));
    if (entryIndex >= 0) {
      const [, date, time] = block[entryIndex].match(ENTRY_LINE) ?? [];
      const body = block.slice(entryIndex + 1).join("\n");
      const marker = body.match(NOTE_MARKER);
      const text = (marker ? body.slice(0, marker.index) : body).trim();
      const note = marker ? body.slice((marker.index ?? 0) + marker[0].length).trim() : "";
      const createdAt = Date.parse(`${date}T${time.length === 5 ? `${time}:00` : time}`);
      if (text) {
        highlights.push({
          text,
          note: note || undefined,
          createdAt: Number.isFinite(createdAt) ? createdAt : undefined,
        });
      }
    }
    block = [];
  };

  for (const line of lines.slice(1)) {
    if (SEPARATOR.test(line)) flush();
    else block.push(line);
  }
  flush();

  return highlights.length > 0 ? [{ title, author, highlights }] : [];
}
