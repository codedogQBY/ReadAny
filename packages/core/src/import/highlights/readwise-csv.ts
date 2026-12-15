/**
 * Readwise CSV export (readwise.io/export -> CSV). Readwise collects
 * highlights from Apple Books, Kobo, Google Play Books, Kindle and others, so
 * this covers readers that have no export of their own.
 *
 * Columns used: Highlight, Book Title, Book Author, Note, Color, Highlighted at.
 */

import { namedColorToHighlightColor } from "./colors";
import { BookCollector, type ExternalBook, parseLooseDate } from "./types";

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const text = content.replace(/^﻿/, "");

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim()));
}

function headerIndex(header: string[], name: string): number {
  return header.findIndex((cell) => cell.trim().toLowerCase() === name);
}

export function looksLikeReadwiseCsv(content: string): boolean {
  const firstLine = content.replace(/^﻿/, "").split(/\r?\n/, 1)[0]?.toLowerCase() ?? "";
  return firstLine.includes("highlight") && firstLine.includes("book title");
}

export function parseReadwiseCsv(content: string): ExternalBook[] {
  const [header, ...rows] = parseCsv(content);
  if (!header) return [];
  const col = {
    text: headerIndex(header, "highlight"),
    title: headerIndex(header, "book title"),
    author: headerIndex(header, "book author"),
    note: headerIndex(header, "note"),
    color: headerIndex(header, "color"),
    date: headerIndex(header, "highlighted at"),
  };
  if (col.text < 0 || col.title < 0) return [];

  const collector = new BookCollector();
  for (const row of rows) {
    const cell = (i: number) => (i >= 0 ? (row[i] ?? "").trim() : "");
    collector.add(cell(col.title), cell(col.author) || undefined, {
      text: cell(col.text),
      note: cell(col.note) || undefined,
      color: namedColorToHighlightColor(cell(col.color)),
      createdAt: parseLooseDate(cell(col.date)),
    });
  }
  return collector.result();
}
