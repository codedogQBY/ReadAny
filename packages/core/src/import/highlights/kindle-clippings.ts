/**
 * Kindle "My Clippings.txt" (documents/My Clippings.txt on the device).
 *
 *   Book Title (Author Name)
 *   - Your Highlight on page 11 | Location 166-169 | Added on Tuesday, November 10, 2020 9:38:42 PM
 *
 *   The highlighted text
 *   ==========
 *
 * Notes are separate entries at the end location of their highlight; we
 * attach them to that highlight. Bookmarks are skipped. When a highlight is
 * edited Kindle appends a new entry, so overlapping entries for the same
 * passage are collapsed to the latest one. Non-English devices translate the
 * metadata line, so entry types are recognised by keyword in several languages.
 */

import { BookCollector, type ExternalBook, type ExternalHighlight, parseLooseDate } from "./types";

const SEPARATOR = /^={10}\s*$/m;

const BOOKMARK_WORDS = [
  "bookmark",
  "signet",
  "lesezeichen",
  "marcador",
  "segnalibro",
  "bladwijzer",
  "закладка",
  "书签",
  "書籤",
  "ブックマーク",
  "북마크",
];
const NOTE_WORDS = ["note", "notiz", "nota", "notitie", "заметка", "笔记", "筆記", "メモ", "메모"];

type EntryType = "highlight" | "note" | "bookmark";

interface Entry {
  title: string;
  author?: string;
  type: EntryType;
  start: number;
  end: number;
  createdAt?: number;
  text: string;
}

function entryType(meta: string): EntryType {
  const lower = meta.toLowerCase();
  if (BOOKMARK_WORDS.some((w) => lower.includes(w))) return "bookmark";
  // "Your Highlight" never contains "note"; check notes after bookmarks
  if (NOTE_WORDS.some((w) => lower.includes(w))) return "note";
  return "highlight";
}

function splitTitleAuthor(line: string): { title: string; author?: string } {
  const match = line.match(/^(.*)\(([^()]*)\)\s*$/);
  if (match?.[1].trim()) return { title: match[1].trim(), author: match[2].trim() };
  return { title: line.trim() };
}

function locationRange(meta: string): [number, number] {
  // The location sits in the segment just before the trailing "Added on ..." segment.
  const segments = meta.split("|");
  const segment = segments.length >= 2 ? segments[segments.length - 2] : segments[0];
  const match =
    segment.match(/(\d+)(?:\s*-\s*(\d+))?\s*$/) ?? segment.match(/(\d+)(?:\s*-\s*(\d+))?/);
  if (!match) return [0, 0];
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : start;
  return [start, Math.max(start, end)];
}

function parseEntry(block: string): Entry | null {
  const lines = block
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^﻿/, ""));
  while (lines.length > 0 && !lines[0].trim()) lines.shift();
  if (lines.length < 2) return null;

  const { title, author } = splitTitleAuthor(lines[0]);
  const meta = lines[1].trim();
  if (!meta.startsWith("-")) return null;
  const text = lines.slice(2).join("\n").trim();
  const [start, end] = locationRange(meta);
  const segments = meta.split("|");
  const dateSegment = segments.length > 1 ? segments[segments.length - 1] : "";
  const createdAt = parseLooseDate(dateSegment);
  return { title, author, type: entryType(meta), start, end, createdAt, text };
}

export function looksLikeKindleClippings(content: string): boolean {
  const head = content.slice(0, 2000);
  return SEPARATOR.test(head) && /\r?\n- .+\|/.test(head);
}

export function parseKindleClippings(content: string): ExternalBook[] {
  const entries = content
    .split(SEPARATOR)
    .map(parseEntry)
    .filter((e): e is Entry => e !== null);

  // Highlights per book, in file order, collapsing re-saved edits of the same passage.
  const perBook = new Map<string, { title: string; author?: string; items: Entry[] }>();
  const notes: Entry[] = [];
  for (const entry of entries) {
    if (entry.type === "bookmark") continue;
    if (entry.type === "note") {
      if (entry.text) notes.push(entry);
      continue;
    }
    // "<You have reached the clipping limit for this item>"
    if (!entry.text || /^<[^>]*>$/.test(entry.text)) continue;

    const key = `${entry.title}\u0000${entry.author ?? ""}`;
    let book = perBook.get(key);
    if (!book) {
      book = { title: entry.title, author: entry.author, items: [] };
      perBook.set(key, book);
    }
    const overlapping = book.items.findIndex(
      (item) =>
        item.start <= entry.end &&
        entry.start <= item.end &&
        (item.text.includes(entry.text) || entry.text.includes(item.text)),
    );
    if (overlapping >= 0) book.items.splice(overlapping, 1);
    book.items.push(entry);
  }

  const noteFor = new Map<Entry, string[]>();
  for (const note of notes) {
    const book = perBook.get(`${note.title}\u0000${note.author ?? ""}`);
    const target = book?.items
      .filter((item) => item.start <= note.start && note.start <= item.end)
      .pop();
    if (!target) continue;
    const list = noteFor.get(target) ?? [];
    list.push(note.text);
    noteFor.set(target, list);
  }

  const collector = new BookCollector();
  for (const book of perBook.values()) {
    for (const item of book.items) {
      const highlight: ExternalHighlight = {
        text: item.text,
        note: noteFor.get(item)?.join("\n\n"),
        createdAt: item.createdAt,
      };
      collector.add(book.title, book.author, highlight);
    }
  }
  return collector.result();
}
