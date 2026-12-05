import {
  type WordWiseDictionary,
  type WordWiseLevel,
  type WordWiseOccurrence,
  type WordWiseTap,
  lookupWordWise,
} from "./dictionary";

const RUBY = ".readany-wordwise";
const STYLE_ID = "readany-wordwise-style";
const BLOCK =
  "p, li, dd, dt, blockquote, div, section, article, main, h1, h2, h3, h4, h5, h6, figcaption, td, th, body";
const IGNORE =
  "ruby, rt, rp, script, style, pre, code, kbd, samp, svg, math, textarea, .readany-translation, .readany-wordwise, .readany-wordwise-rt, [hidden]";
const WORDS = /[A-Za-z]+(?:['’\u00ad][A-Za-z]+)*/g;
const XHTML = "http://www.w3.org/1999/xhtml";
const states = new WeakMap<
  Document,
  { occurrences: Map<string, WordWiseOccurrence>; cleanup: () => void }
>();
const scheduled = new WeakSet<Document>();

const styles = `
:root[data-readany-wordwise="on"]:not(.vrtl):not(.vltr) body {
  line-height: max(2.55, var(--ww-reader-line-height, 2.55)) !important;
}
:root[data-readany-wordwise="on"]:not(.vrtl):not(.vltr):not([data-ww-column-layout]) body { padding-top: 1em !important; }
:root[data-ww-column-layout]:not(.vrtl):not(.vltr) { padding-top: max(.55em, var(--page-margin-top, 0px)) !important; }
:root[data-readany-wordwise="on"]:not(.vrtl):not(.vltr) body :is(p, div, section, article, main, blockquote, dd, dt, li, span, h1, h2, h3, h4, h5, h6, figcaption, td, th):not(.readany-wordwise-rt):not(rt):not(rt *) {
  line-height: max(2.55, var(--ww-reader-line-height, 2.55)) !important;
}
.readany-wordwise { display: inline; position: relative; cursor: pointer; }
.readany-wordwise::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: var(--ww-caret-top, 2px);
  height: 1px;
  opacity: .36;
  pointer-events: none;
  background:
    linear-gradient(currentColor, currentColor) left center / calc(50% - 3px) 1px no-repeat,
    linear-gradient(currentColor, currentColor) right center / calc(50% - 3px) 1px no-repeat;
}
.readany-wordwise::after {
  content: "";
  position: absolute;
  left: 50%;
  top: calc(var(--ww-caret-top, 2px) - 2px);
  width: 5px;
  height: 5px;
  box-sizing: border-box;
  border-top: 1px solid currentColor;
  border-left: 1px solid currentColor;
  opacity: .36;
  pointer-events: none;
  transform: translateX(-50%) rotate(45deg);
}
:root[data-readany-wordwise="on"] .readany-wordwise-rt {
  display: block;
  position: absolute;
  bottom: calc(100% + 2px);
  left: 50%;
  width: max-content;
  transform: translate(calc(-50% + var(--ww-shift, 0px)), var(--ww-y, 0px));
  white-space: nowrap;
  font-size: .52em !important;
  line-height: 1.05 !important;
  font-weight: 400 !important;
  pointer-events: auto;
  user-select: none !important;
  -webkit-user-select: none !important;
  opacity: .78;
}
.readany-wordwise-rt::after { content: attr(data-ww-gloss); }
/* Position above the text via a transform in columns. A negative positioned
   offset alone can fragment the first line's gloss into the previous column. */
:root[data-readany-wordwise="on"][data-ww-column-layout] .readany-wordwise-rt { top: 0; bottom: auto; }
:root[data-ww-column-layout]:not([data-ww-ready]) .readany-wordwise-rt { visibility: hidden; }
.readany-wordwise[data-ww-hidden]::before, .readany-wordwise[data-ww-hidden]::after, .readany-wordwise[data-ww-split]::before, .readany-wordwise[data-ww-split]::after { visibility: hidden; }
.readany-wordwise[data-ww-hidden] { cursor: inherit; }
.readany-wordwise[data-ww-hidden] > .readany-wordwise-rt { visibility: hidden; pointer-events: none; }
`;

export function syncWordWiseStyle(doc: Document, lineHeight?: number) {
  const style = doc.getElementById(STYLE_ID);
  if (!style) return;
  const override = doc.getElementById("readany-reader-override-style");
  if (override && !(override.compareDocumentPosition(style) & 4)) {
    override.parentNode?.appendChild(style);
  }
  if (lineHeight && Number.isFinite(lineHeight))
    style.textContent = `${styles}\nhtml[data-readany-wordwise="on"] { --ww-reader-line-height: ${lineHeight}; }`;
  scheduleWordWiseLayout(doc);
}

export function injectWordWise(
  doc: Document,
  dictionary: WordWiseDictionary,
  level: WordWiseLevel,
  knownWords: Iterable<string>,
  lineHeight?: number,
) {
  removeWordWise(doc);
  if (!doc.body) return [];
  const known = new Set(knownWords);
  const occurrences: WordWiseOccurrence[] = [];
  const blocks = new Map<Element, Text[]>();
  const walker = doc.createTreeWalker(doc.body, 4);
  for (let next = walker.nextNode(); next; next = walker.nextNode()) {
    if (next.parentElement?.closest(IGNORE)) continue;
    const block = next.parentElement?.closest(BLOCK);
    if (!block) continue;
    const nodes = blocks.get(block) ?? [];
    nodes.push(next as Text);
    blocks.set(block, nodes);
  }
  for (const [block, nodes] of blocks) {
    const source = nodes.map((node) => node.data).join("");
    const allCapsHeading =
      /^H[1-6]$/i.test(block.tagName) && /[A-Z]/.test(source) && !/[a-z]/.test(source);
    const sentences = Array.from(source.matchAll(/[^.!?]+(?:[.!?]+|$)/g));
    let sentenceIndex = 0;
    let offset = 0;
    for (const node of nodes) {
      const fragment = doc.createDocumentFragment();
      let cursor = 0;
      for (const match of node.data.matchAll(WORDS)) {
        const word = match[0];
        const at = match.index ?? 0;
        const absolute = offset + at;
        if (
          /[A-Za-z]/.test(source[absolute - 1] ?? "") ||
          /[A-Za-z]/.test(source[absolute + word.length] ?? "")
        )
          continue;
        while (
          sentenceIndex + 1 < sentences.length &&
          (sentences[sentenceIndex + 1].index ?? 0) <= absolute
        )
          sentenceIndex++;
        const sentence = sentences[sentenceIndex];
        const before = source.slice(sentence?.index ?? 0, absolute);
        const found = lookupWordWise(dictionary, word);
        if (!found || found.entry[1] > level || known.has(found.lemma)) continue;
        if (!allCapsHeading && /^[A-Z][a-z]/.test(word) && /[A-Za-z]/.test(before)) continue;
        const id = String(occurrences.length);
        const [gloss] = found.entry;
        occurrences.push({
          id,
          word,
          lemma: found.lemma,
          gloss,
          sentence: (sentence?.[0] ?? source).trim(),
        });
        const ruby = doc.createElementNS(XHTML, "span");
        ruby.setAttribute("class", "readany-wordwise");
        ruby.setAttribute("data-ww-lemma", found.lemma);
        ruby.setAttribute("data-ww-surface", word);
        ruby.setAttribute("data-ww-occ", id);
        const rt = doc.createElementNS(XHTML, "span");
        rt.setAttribute("class", "readany-wordwise-rt");
        rt.setAttribute("aria-hidden", "true");
        rt.setAttribute("data-ww-gloss", gloss);
        if (at > cursor) fragment.append(node.data.slice(cursor, at));
        fragment.append(ruby);
        ruby.append(word, rt);
        cursor = at + word.length;
      }
      offset += node.data.length;
      if (cursor) {
        if (cursor < node.data.length) fragment.append(node.data.slice(cursor));
        node.replaceWith(fragment);
      }
    }
  }
  if (occurrences.length) {
    doc.documentElement.setAttribute("data-readany-wordwise", "on");
    const style = doc.createElementNS(XHTML, "style");
    style.id = STYLE_ID;
    style.textContent = styles;
    (doc.head ?? doc.documentElement).appendChild(style);
    const resize = () => scheduleWordWiseLayout(doc);
    doc.defaultView?.addEventListener("resize", resize);
    doc.fonts?.addEventListener("loadingdone", resize);
    states.set(doc, {
      occurrences: new Map(occurrences.map((item) => [item.id, item])),
      cleanup: () => {
        doc.defaultView?.removeEventListener("resize", resize);
        doc.fonts?.removeEventListener("loadingdone", resize);
      },
    });
    syncWordWiseStyle(doc, lineHeight);
  }
  return occurrences;
}

function unwrapWordWise(ruby: Element) {
  const parent = ruby.parentNode;
  ruby.querySelector(".readany-wordwise-rt")?.remove();
  ruby.replaceWith(...Array.from(ruby.childNodes));
  parent?.normalize();
}

export function hideWordWiseLemma(doc: Document, lemma: string) {
  for (const ruby of Array.from(doc.querySelectorAll(RUBY))) {
    if (ruby.getAttribute("data-ww-lemma") !== lemma) continue;
    states.get(doc)?.occurrences.delete(ruby.getAttribute("data-ww-occ") ?? "");
    unwrapWordWise(ruby);
  }
  if (!doc.querySelector(RUBY)) removeWordWise(doc);
  else scheduleWordWiseLayout(doc);
}

export function removeWordWise(doc: Document) {
  states.get(doc)?.cleanup();
  states.delete(doc);
  for (const ruby of Array.from(doc.querySelectorAll(RUBY))) unwrapWordWise(ruby);
  doc.documentElement.removeAttribute("data-readany-wordwise");
  doc.documentElement.removeAttribute("data-ww-column-layout");
  doc.documentElement.removeAttribute("data-ww-ready");
  doc.getElementById(STYLE_ID)?.remove();
}

export function updateWordWiseGlosses(doc: Document, glosses: Record<string, string>) {
  for (const ruby of Array.from(doc.querySelectorAll<HTMLElement>(RUBY))) {
    const id = ruby.dataset.wwOcc;
    if (id === undefined || !Object.prototype.hasOwnProperty.call(glosses, id)) continue;
    if (glosses[id]) ruby.dataset.wwAi = glosses[id];
    else delete ruby.dataset.wwAi;
    const rt = ruby.querySelector(".readany-wordwise-rt");
    if (rt)
      rt.setAttribute(
        "data-ww-gloss",
        glosses[id] || states.get(doc)?.occurrences.get(id)?.gloss || "",
      );
  }
  scheduleWordWiseLayout(doc);
}

export function getWordWiseTap(
  doc: Document,
  target: EventTarget | null,
  dictionary: WordWiseDictionary,
): WordWiseTap | undefined {
  const node = target as Node | null;
  const element = node?.nodeType === 1 ? (node as Element) : (node?.parentElement ?? null);
  const ruby = element?.closest<HTMLElement>(RUBY);
  if (!ruby || ruby.hasAttribute("data-ww-hidden")) return;
  if (
    element?.closest("a[href], button, input, select, textarea") &&
    !element.closest(".readany-wordwise-rt")
  )
    return;
  const item = states.get(doc)?.occurrences.get(ruby.dataset.wwOcc ?? "");
  const entry = item && dictionary.w[item.lemma];
  if (!item || !entry) return;
  const { word, lemma, gloss, sentence } = item;
  const { x, y, width, height } =
    Array.from(ruby.getClientRects()).find((rect) => rect.width > 0) ??
    ruby.getBoundingClientRect();
  return {
    word,
    lemma,
    gloss,
    sentence,
    aiGloss: ruby.dataset.wwAi,
    level: entry[1],
    phonetic: entry[2],
    detail: entry[3],
    rect: { x, y, width, height },
  };
}

export function scheduleWordWiseLayout(doc: Document) {
  if (!doc.defaultView?.requestAnimationFrame || !states.has(doc) || scheduled.has(doc)) return;
  scheduled.add(doc);
  doc.defaultView.requestAnimationFrame(() => {
    scheduled.delete(doc);
    layoutWordWiseGlosses(doc);
  });
}

export function layoutWordWiseGlosses(doc: Document) {
  const state = states.get(doc);
  const win = doc.defaultView;
  if (!state || !win || !doc.createRange().getClientRects) return;
  const rubies = Array.from(doc.querySelectorAll<HTMLElement>(RUBY));
  for (const ruby of rubies) {
    const rt = ruby.querySelector<HTMLElement>(".readany-wordwise-rt");
    if (!rt) continue;
    rt.setAttribute(
      "data-ww-gloss",
      ruby.dataset.wwAi || state.occurrences.get(ruby.dataset.wwOcc ?? "")?.gloss || "",
    );
    rt.style.removeProperty("--ww-shift");
    rt.style.removeProperty("--ww-y");
    ruby.style.removeProperty("--ww-caret-top");
    ruby.removeAttribute("data-ww-hidden");
    ruby.removeAttribute("data-ww-split");
  }
  const root = doc.documentElement;
  const css = win.getComputedStyle(root);
  const padding = Number.parseFloat(css.paddingLeft) || 0;
  const paddingTop = Number.parseFloat(css.paddingTop) || 0;
  const columnGap = Number.parseFloat(css.columnGap) || 0;
  const requestedWidth = Number.parseFloat(css.columnWidth);
  const columnLayout = Number.isFinite(requestedWidth);
  root.toggleAttribute("data-ww-column-layout", columnLayout);
  const rootBounds = root.getBoundingClientRect();
  const columnTop = rootBounds.top + paddingTop;
  const inner = rootBounds.width - padding - (Number.parseFloat(css.paddingRight) || 0);
  const columns = Math.max(1, Math.floor((inner + columnGap + 1) / (requestedWidth + columnGap)));
  const width = columnLayout ? (inner + columnGap) / columns - columnGap : inner;
  const origin = rootBounds.left + padding;
  const range = doc.createRange();
  const placed = new Map<string, { rt: HTMLElement; left: number; right: number }>();
  const blockRects = new Map<Element, DOMRect[]>();
  for (const ruby of rubies) {
    const rt = ruby.querySelector<HTMLElement>(".readany-wordwise-rt");
    const base = ruby.firstChild;
    if (!rt || base?.nodeType !== 3) continue;
    range.selectNodeContents(base);
    const fragments = range.getClientRects();
    const anchor = Array.from(fragments).find((fragment) => fragment.width > 0);
    if (!anchor?.width) continue;
    const bounds = rt.getBoundingClientRect();
    const center = (anchor.left + anchor.right) / 2;
    const pitch = width + columnGap;
    const col = pitch > 0 ? Math.floor((center - origin) / pitch) : 0;
    const columnLeft = origin + col * pitch;
    let left = columnLeft;
    let right = columnLeft + width;
    const block = ruby.closest(BLOCK);
    if (block) {
      const rects = blockRects.get(block) ?? Array.from(block.getClientRects());
      blockRects.set(block, rects);
      const rect = rects.find(
        (r) =>
          center >= r.left && center <= r.right && anchor.top < r.bottom && anchor.bottom > r.top,
      );
      if (rect) {
        left = Math.max(left, rect.left);
        right = Math.min(right, rect.right);
      }
    }
    const band = Math.round(anchor.bottom / Math.max(4, anchor.height * 0.5));
    const line = `${col}:${band}`;
    const previous = placed.get(line);
    const afterLast = () => (previous?.right ?? Number.NEGATIVE_INFINITY) + 2;
    let measure = bounds.width;
    const clamped = () => Math.max(left, Math.min(center - measure / 2, right - measure));
    let desired = Math.max(afterLast(), clamped());
    if (desired + measure > right + 0.5 || desired - clamped() > Math.max(12, anchor.width)) {
      for (const candidate of previous && previous.right - previous.left > measure
        ? [previous.rt, rt]
        : [rt]) {
        const text = candidate.getAttribute("data-ww-gloss") ?? "";
        const firstMeaning = text.split(/[;；，、]/)[0].trim();
        if (firstMeaning === text) continue;
        candidate.setAttribute("data-ww-gloss", firstMeaning);
        const shortened = candidate.getBoundingClientRect();
        if (previous?.rt === candidate) {
          const oldShift = Number.parseFloat(candidate.style.getPropertyValue("--ww-shift")) || 0;
          candidate.style.setProperty(
            "--ww-shift",
            `${oldShift + previous.left - shortened.left}px`,
          );
          previous.right = previous.left + shortened.width;
        } else {
          measure = shortened.width;
        }
        desired = Math.max(afterLast(), clamped());
        if (desired + measure <= right + 0.5 && desired - clamped() <= Math.max(12, anchor.width))
          break;
      }
    }
    if (desired + measure > right + 0.5 || desired - clamped() > Math.max(18, anchor.width)) {
      ruby.setAttribute("data-ww-hidden", "");
      continue;
    }
    const current = rt.getBoundingClientRect();
    rt.style.setProperty("--ww-shift", `${desired - current.left}px`);
    if (columnLayout || fragments.length > 1) {
      const idealTop = anchor.top - 3 - current.height;
      const minTop = columnLayout
        ? col > 0
          ? columnTop + 1
          : rootBounds.top + 1
        : Number.NEGATIVE_INFINITY;
      const desiredTop = Math.max(minTop, idealTop);
      rt.style.setProperty("--ww-y", `${desiredTop - current.top}px`);
      if (desiredTop > idealTop) {
        ruby.style.setProperty("--ww-caret-top", `${2 + Math.min(desiredTop - idealTop, 2)}px`);
      }
    }
    if (fragments.length > 1) ruby.setAttribute("data-ww-split", "");
    placed.set(line, { rt, left: desired, right: desired + measure });
  }
  root.setAttribute("data-ww-ready", "");
}
