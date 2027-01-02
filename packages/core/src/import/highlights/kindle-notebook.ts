/**
 * Kindle app notebook export (Kindle for iOS/Android/PC/Mac: Notebook -> Export -> HTML).
 *
 *   <div class="bookTitle">Title</div>
 *   <div class="authors">Author</div>
 *   <div class="noteHeading">Highlight (<span class="highlight_pink">pink</span>) - Chapter > Location 103</div>
 *   <div class="noteText">The highlighted text</div>
 *   <div class="noteHeading">Note - Chapter > Location 103</div>
 *   <div class="noteText">My note</div>
 *
 * The markup is not well formed (noteText divs are often closed with </h3>),
 * so instead of parsing a DOM we cut the file at each known class marker and
 * take everything up to the next marker. Headings are translated on
 * non-English apps; a heading carrying a highlight_<color> span is a highlight,
 * any other heading is a note that belongs to the highlight before it.
 */

import { namedColorToHighlightColor } from "./colors";
import { htmlToText } from "./html-text";
import type { ExternalBook, ExternalHighlight } from "./types";

const MARKER =
  /<(?:div|h\d|span)\s+class=["']?(bookTitle|authors|sectionHeading|noteHeading|noteText)["']?\s*>/gi;

export function looksLikeKindleNotebook(content: string): boolean {
  return /class=["']?noteHeading/i.test(content) && /class=["']?noteText/i.test(content);
}

export function parseKindleNotebook(content: string): ExternalBook[] {
  const parts: Array<{ kind: string; html: string }> = [];
  const matches = [...content.matchAll(MARKER)];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const start = (match.index ?? 0) + match[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? content.length) : content.length;
    parts.push({ kind: match[1], html: content.slice(start, end) });
  }

  let title = "";
  let author: string | undefined;
  const highlights: ExternalHighlight[] = [];
  let pendingHeading: { isHighlight: boolean; color?: string } | null = null;

  for (const part of parts) {
    switch (part.kind) {
      case "bookTitle":
        title ||= htmlToText(part.html);
        break;
      case "authors":
        author ||= htmlToText(part.html) || undefined;
        break;
      case "noteHeading": {
        const color = part.html.match(/highlight_(\w+)/i)?.[1];
        pendingHeading = { isHighlight: Boolean(color), color };
        break;
      }
      case "noteText": {
        const text = htmlToText(part.html);
        if (!pendingHeading || !text) break;
        if (pendingHeading.isHighlight) {
          highlights.push({ text, color: namedColorToHighlightColor(pendingHeading.color) });
        } else {
          const last = highlights[highlights.length - 1];
          if (last) last.note = last.note ? `${last.note}\n\n${text}` : text;
        }
        pendingHeading = null;
        break;
      }
    }
  }

  if (!title || highlights.length === 0) return [];
  return [{ title, author, highlights }];
}
