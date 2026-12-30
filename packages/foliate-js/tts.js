const NS = {
  XML: "http://www.w3.org/XML/1998/namespace",
  SSML: "http://www.w3.org/2001/10/synthesis",
};

const blockTags = new Set([
  "article",
  "aside",
  "audio",
  "blockquote",
  "caption",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "dd",
  "figure",
  "footer",
  "form",
  "figcaption",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "math",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "tr",
]);

const getLang = (el) => {
  const x = el.lang || el?.getAttributeNS?.(NS.XML, "lang");
  return x ? x : el.parentElement ? getLang(el.parentElement) : null;
};

const getAlphabet = (el) => {
  const x = el?.getAttributeNS?.(NS.XML, "lang");
  return x ? x : el.parentElement ? getAlphabet(el.parentElement) : null;
};

const getSegmenter = (lang = "en", granularity = "word") => {
  const segmenter = new Intl.Segmenter(lang, { granularity });
  const granularityIsWord = granularity === "word";
  return function* (strs, makeRange) {
    const str = strs.join("");
    let name = 0;
    let strIndex = -1;
    let sum = 0;
    for (const { index, segment, isWordLike } of segmenter.segment(str)) {
      if (granularityIsWord && !isWordLike) continue;
      while (sum <= index) sum += strs[++strIndex].length;
      const startIndex = strIndex;
      const startOffset = index - (sum - strs[strIndex].length);
      const end = index + segment.length - 1;
      if (end < str.length) while (sum <= end) sum += strs[++strIndex].length;
      const endIndex = strIndex;
      const endOffset = end - (sum - strs[strIndex].length) + 1;
      yield [(name++).toString(), makeRange(startIndex, startOffset, endIndex, endOffset)];
    }
  };
};

const fragmentToSSML = (fragment, inherited) => {
  const ssml = document.implementation.createDocument(NS.SSML, "speak");
  const { lang } = inherited;
  if (lang) ssml.documentElement.setAttributeNS(NS.XML, "lang", lang);

  const convert = (node, parent, inheritedAlphabet) => {
    if (!node) return;
    if (node.nodeType === 3) return ssml.createTextNode(node.textContent);
    if (node.nodeType === 4) return ssml.createCDATASection(node.textContent);
    if (node.nodeType !== 1) return;

    let el;
    const nodeName = node.nodeName.toLowerCase();
    if (nodeName === "rt" || nodeName === "rp") return;
    if (nodeName === "foliate-mark") {
      el = ssml.createElementNS(NS.SSML, "mark");
      el.setAttribute("name", node.dataset.name);
    } else if (nodeName === "br") el = ssml.createElementNS(NS.SSML, "break");
    else if (nodeName === "em" || nodeName === "strong")
      el = ssml.createElementNS(NS.SSML, "emphasis");

    const lang = node.lang || node.getAttributeNS(NS.XML, "lang");
    if (lang) {
      if (!el) el = ssml.createElementNS(NS.SSML, "lang");
      el.setAttributeNS(NS.XML, "lang", lang);
    }

    const alphabet = node.getAttributeNS(NS.SSML, "alphabet") || inheritedAlphabet;
    if (!el) {
      const ph = node.getAttributeNS(NS.SSML, "ph");
      if (ph) {
        el = ssml.createElementNS(NS.SSML, "phoneme");
        if (alphabet) el.setAttribute("alphabet", alphabet);
        el.setAttribute("ph", ph);
      }
    }

    if (!el) el = parent;

    let child = node.firstChild;
    while (child) {
      const childEl = convert(child, el, alphabet);
      if (childEl && el !== childEl) el.append(childEl);
      child = child.nextSibling;
    }
    return el;
  };
  convert(fragment.firstChild, ssml.documentElement, inherited.alphabet);
  return ssml;
};

const getFragmentWithMarks = (range, textWalker, granularity, filterFunc) => {
  const lang = getLang(range.commonAncestorContainer);
  const alphabet = getAlphabet(range.commonAncestorContainer);

  const segmenter = getSegmenter(lang, granularity);
  const fragment = range.cloneContents();

  // we need ranges on both the original document (for highlighting)
  // and the document fragment (for inserting marks)
  // so unfortunately need to do it twice, as you can't copy the ranges
  const entries = [...textWalker(range, segmenter, filterFunc)];
  const fragmentEntries = [...textWalker(fragment, segmenter, filterFunc)];

  for (const [name, range] of fragmentEntries) {
    const mark = document.createElement("foliate-mark");
    mark.dataset.name = name;
    range.insertNode(mark);
  }
  const ssml = fragmentToSSML(fragment, { lang, alphabet });
  return { entries, ssml };
};

const getRangeTextWithoutRuby = (range) => {
  const fragment = range.cloneContents();
  const doc = fragment.ownerDocument || document;
  const walker = doc.createTreeWalker(
    fragment,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_CDATA_SECTION,
    {
      acceptNode: (node) => {
        if (node.nodeType === 1) {
          const name = node.nodeName.toLowerCase();
          if (name === "rt" || name === "rp" || name === "script" || name === "style")
            return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    },
  );
  let text = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) text += n.nodeValue || "";
  return text;
};

const rangeIsEmpty = (range) => !getRangeTextWithoutRuby(range).trim();
const normalizeRangeText = (range) => getRangeTextWithoutRuby(range).replace(/\s+/g, " ").trim();

// --- EPUB CFI positions ---------------------------------------------------
// The same text position can be written as different CFI strings depending on
// where the range is anchored:
//   epubcfi(/6/12!/4/2[chapters]/4/140,/1:0,/1:16)   (anchored at the text node)
//   epubcfi(/6/12!/4/2[chapters]/4,/140/1:0,/141:1)  (anchored at the block)
// Both describe the same starting point, so compare the position they encode
// rather than the strings.

const cfiSteps = (part) =>
  part
    .split("/")
    .filter(Boolean)
    .map((step) => step.replace(/\[[^\]]*\]/g, ""))
    .filter(Boolean)
    .flatMap((step) => {
      const match = /^(\d+)(?::(\d+))?!?$/.exec(step);
      if (!match) return [];
      const steps = [Number(match[1])];
      if (match[2] != null) steps.push(Number(match[2]));
      return steps;
    });

export const cfiPosition = (cfi) => {
  const body = String(cfi ?? "")
    .replace(/^epubcfi\(/, "")
    .replace(/\)$/, "");
  const [path, start, end] = body.split(",");
  const base = cfiSteps(path ?? "");
  return {
    start: start ? base.concat(cfiSteps(start)) : base,
    end: end ? base.concat(cfiSteps(end)) : null,
  };
};

export const comparePositions = (a, b) => {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const left = a[i] ?? -1;
    const right = b[i] ?? -1;
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
};

// Whether a detail sentence CFI corresponds to the same text position as the
// target CFI. Accepts different anchor styles (text node vs block range) for
// the same spot and treats the target as covered by a candidate range when it
// falls between its start and end.
export const cfiMatchesPosition = (candidateCfi, targetCfi, targetPosition) => {
  if (!candidateCfi || !targetCfi) return false;
  if (candidateCfi === targetCfi) return true;
  const candidate = cfiPosition(candidateCfi);
  const target = targetPosition ?? cfiPosition(targetCfi);
  if (!candidate.start.length || !target.start.length) return false;
  if (comparePositions(candidate.start, target.start) === 0) return true;
  return (
    Boolean(candidate.end) &&
    comparePositions(candidate.start, target.start) <= 0 &&
    comparePositions(target.start, candidate.end) < 0
  );
};

// Forward context must never step back behind the last aligned sentence, or a
// stale cursor replays the same page and loops. Backward context (`offset < 0`)
// intentionally returns sentences before the anchor, so the guard only applies
// to forward collection.
export const shouldSkipContextDetail = (detailCfi, anchor, offset = 1) => {
  if (!(offset > 0) || !anchor || !detailCfi) return false;
  return comparePositions(cfiPosition(detailCfi).start, anchor) < 0;
};

function* getDetailRanges(doc, textWalker, filterFunc) {
  for (const blockRange of getBlocks(doc)) {
    const { entries } = getFragmentWithMarks(blockRange, textWalker, "sentence", filterFunc);
    for (const [, range] of entries) {
      if (!rangeIsEmpty(range)) yield range;
    }
  }
}

function* getBlocks(doc) {
  let last;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const name = node.tagName.toLowerCase();
    if (blockTags.has(name)) {
      if (last) {
        last.setEndBefore(node);
        if (!rangeIsEmpty(last)) yield last;
      }
      last = doc.createRange();
      last.setStart(node, 0);
    }
  }
  if (!last) {
    last = doc.createRange();
    last.setStart(doc.body.firstChild ?? doc.body, 0);
  }
  last.setEndAfter(doc.body.lastChild ?? doc.body);
  if (!rangeIsEmpty(last)) yield last;
}

class ListIterator {
  #arr = [];
  #iter;
  #index = -1;
  #f;
  constructor(iter, f = (x) => x) {
    this.#iter = iter;
    this.#f = f;
  }
  current() {
    if (this.#arr[this.#index]) return this.#f(this.#arr[this.#index]);
  }
  first() {
    const newIndex = 0;
    if (this.#arr[newIndex]) {
      this.#index = newIndex;
      return this.#f(this.#arr[newIndex]);
    }
    return this.next();
  }
  last() {
    for (const value of this.#iter) this.#arr.push(value);
    const newIndex = this.#arr.length - 1;
    if (this.#arr[newIndex]) {
      this.#index = newIndex;
      return this.#f(this.#arr[newIndex]);
    }
  }
  prev() {
    const newIndex = this.#index - 1;
    if (this.#arr[newIndex]) {
      this.#index = newIndex;
      return this.#f(this.#arr[newIndex]);
    }
  }
  next() {
    const newIndex = this.#index + 1;
    if (this.#arr[newIndex]) {
      this.#index = newIndex;
      return this.#f(this.#arr[newIndex]);
    }
    while (true) {
      const { done, value } = this.#iter.next();
      if (done) break;
      this.#arr.push(value);
      if (this.#arr[newIndex]) {
        this.#index = newIndex;
        return this.#f(this.#arr[newIndex]);
      }
    }
  }
  #ensure(index) {
    while (this.#arr[index] == null) {
      const { done, value } = this.#iter.next();
      if (done) break;
      this.#arr.push(value);
      if (this.#arr.length - 1 >= index) break;
    }
    return this.#arr[index];
  }
  prepare() {
    const newIndex = this.#index + 1;
    if (this.#arr[newIndex]) return this.#f(this.#arr[newIndex]);
    while (true) {
      const { done, value } = this.#iter.next();
      if (done) break;
      this.#arr.push(value);
      if (this.#arr[newIndex]) return this.#f(this.#arr[newIndex]);
    }
  }
  peek(count = 1, offset = 1) {
    if (count <= 0) return [];
    const startIndex = Math.max(this.#index + offset, 0);
    const results = [];
    const endIndex = startIndex + count;
    for (let idx = startIndex; idx < endIndex; idx++) {
      const value = this.#arr[idx] ?? this.#ensure(idx);
      if (!value) break;
      results.push(this.#f(value));
    }
    return results;
  }
  find(f) {
    const index = this.#arr.findIndex((x) => f(x));
    if (index > -1) {
      this.#index = index;
      return this.#f(this.#arr[index]);
    }
    while (true) {
      const { done, value } = this.#iter.next();
      if (done) break;
      this.#arr.push(value);
      if (f(value)) {
        this.#index = this.#arr.length - 1;
        return this.#f(value);
      }
    }
  }
  // Move the cursor to the last entry satisfying `f`, materializing the list
  // if needed. When nothing matches, the cursor sits before the first entry.
  seekLast(f) {
    let index = -1;
    for (let i = 0; ; i++) {
      const value = this.#arr[i] ?? this.#ensure(i);
      if (!value) break;
      if (f(value)) index = i;
    }
    this.#index = index;
    return index >= 0 ? this.#f(this.#arr[index]) : undefined;
  }
}

export class TTS {
  #list;
  #detailList;
  #ranges;
  #lastMark;
  #lastRange;
  #getCfi;
  // Start of the sentence last aligned to, so collectDetails() never steps back.
  #anchor = null;
  #serializer = new XMLSerializer();
  constructor(
    doc,
    textWalker,
    maybeFilterOrHighlight,
    maybeHighlightOrGetCfi,
    maybeGetCfiOrGranularity,
    maybeGranularity,
  ) {
    this.doc = doc;
    let filterFunc = null;
    let highlight = null;
    let granularity = "word";

    if (typeof maybeFilterOrHighlight === "function") {
      highlight = maybeFilterOrHighlight;
      if (typeof maybeHighlightOrGetCfi === "function") {
        this.#getCfi = maybeHighlightOrGetCfi;
        granularity =
          typeof maybeGetCfiOrGranularity === "string" ? maybeGetCfiOrGranularity : "word";
      } else {
        granularity = typeof maybeHighlightOrGetCfi === "string" ? maybeHighlightOrGetCfi : "word";
      }
    } else {
      filterFunc = maybeFilterOrHighlight ?? null;
      highlight = typeof maybeHighlightOrGetCfi === "function" ? maybeHighlightOrGetCfi : null;
      if (typeof maybeGetCfiOrGranularity === "function") {
        this.#getCfi = maybeGetCfiOrGranularity;
      }
      granularity = typeof maybeGranularity === "string" ? maybeGranularity : "word";
    }

    this.highlight = highlight || (() => null);
    this.#list = new ListIterator(getBlocks(doc), (range) => {
      const { entries, ssml } = getFragmentWithMarks(range, textWalker, granularity, filterFunc);
      this.#ranges = new Map(entries);
      return [ssml, range];
    });
    this.#detailList = new ListIterator(getDetailRanges(doc, textWalker, filterFunc), (range) => [
      normalizeRangeText(range),
      range,
    ]);
  }
  #getMarkElement(doc, mark) {
    if (!mark) return null;
    return doc.querySelector(`mark[name="${CSS.escape(mark)}"]`);
  }
  #syncDetailByRange(range) {
    if (!range) return;
    if (this.#getCfi) {
      const targetCfi = this.#getCfi(range.cloneRange());
      if (targetCfi) {
        this.#detailList.find((candidate) =>
          cfiMatchesPosition(this.#getCfi(candidate.cloneRange()), targetCfi),
        );
        return;
      }
    }
    this.#detailList.find(
      (candidate) =>
        candidate.compareBoundaryPoints(Range.START_TO_START, range) === 0 &&
        candidate.compareBoundaryPoints(Range.END_TO_END, range) === 0,
    );
  }
  #ensureCurrentDetailEntry() {
    return this.#detailList.current() ?? this.#detailList.first() ?? this.#detailList.next();
  }
  #detailResultFrom(entry, { highlight = false } = {}) {
    if (!entry) return null;
    const [text, range] = entry;
    if (!text || !range) return null;
    let cfi = null;
    if (highlight && range.cloneRange) {
      const clonedRange = range.cloneRange();
      cfi = this.highlight(clonedRange) ?? null;
      this.#lastRange = clonedRange.cloneRange ? clonedRange.cloneRange() : clonedRange;
    }
    if (!cfi && this.#getCfi && range.cloneRange) {
      cfi = this.#getCfi(range.cloneRange());
    }
    if (!this.#lastRange && range.cloneRange) {
      this.#lastRange = range.cloneRange();
    }
    return { text, cfi };
  }
  #speak(doc, getNode) {
    if (!doc) return;
    if (!getNode) return this.#serializer.serializeToString(doc);
    const ssml = document.implementation.createDocument(NS.SSML, "speak");
    ssml.documentElement.replaceWith(ssml.importNode(doc.documentElement, true));
    let node = getNode(ssml)?.previousSibling;
    while (node) {
      const next = node.previousSibling ?? node.parentNode?.previousSibling;
      node.parentNode.removeChild(node);
      node = next;
    }
    return this.#serializer.serializeToString(ssml);
  }
  start() {
    this.#lastMark = null;
    const [doc, range] = this.#list.first() ?? [];
    this.#syncDetailByRange(range);
    if (!doc) return this.next();
    return this.#speak(doc, (ssml) => this.#getMarkElement(ssml, this.#lastMark));
  }
  resume() {
    const [doc] = this.#list.current() ?? [];
    if (!doc) return this.next();
    return this.#speak(doc, (ssml) => this.#getMarkElement(ssml, this.#lastMark));
  }
  prev(paused) {
    this.#lastMark = null;
    const [doc, range] = this.#list.prev() ?? [];
    this.#syncDetailByRange(range);
    if (paused && range) this.highlight(range.cloneRange());
    return this.#speak(doc);
  }
  next(paused) {
    this.#lastMark = null;
    const [doc, range] = this.#list.next() ?? [];
    this.#syncDetailByRange(range);
    if (paused && range) this.highlight(range.cloneRange());
    return this.#speak(doc);
  }
  end() {
    this.#lastMark = null;
    const [doc, range] = this.#list.last() ?? [];
    this.#syncDetailByRange(range);
    if (!doc) return this.next();
    return this.#speak(doc);
  }
  prepare() {
    const [doc] = this.#list.prepare() ?? [];
    return this.#speak(doc);
  }
  from(range) {
    this.#lastMark = null;
    const [doc] = this.#list.find(
      (range_) => range.compareBoundaryPoints(Range.END_TO_START, range_) <= 0,
    );
    this.#detailList.find(
      (detailRange) => range.compareBoundaryPoints(Range.END_TO_START, detailRange) <= 0,
    );
    let mark;
    for (const [name, range_] of this.#ranges.entries())
      if (range.compareBoundaryPoints(Range.START_TO_START, range_) <= 0) {
        mark = name;
        break;
      }
    return this.#speak(doc, (ssml) => this.#getMarkElement(ssml, mark));
  }
  setMark(mark) {
    const range = this.#ranges.get(mark);
    if (range) {
      this.#lastMark = mark;
      this.#lastRange = range.cloneRange();
      this.#syncDetailByRange(range);
      this.highlight(range.cloneRange());
    }
  }
  currentDetail() {
    return this.#detailResultFrom(this.#ensureCurrentDetailEntry());
  }
  collectDetails(count = 1, { includeCurrent = false, offset = 1 } = {}) {
    if (!Number.isFinite(count) || count <= 0) return [];
    const details = [];
    if (includeCurrent) {
      const detail = this.#detailResultFrom(this.#ensureCurrentDetailEntry());
      if (detail) details.push(detail);
    }
    const needed = count - details.length;
    if (needed <= 0) return details;
    // Ask for a few extra entries: some of them can be dropped below, and the
    // caller expects roughly `count` items to keep reading.
    const entries = this.#detailList.peek(needed + 12, offset);
    for (const entry of entries) {
      if (details.length >= count) break;
      const detail = this.#detailResultFrom(entry);
      if (!detail) continue;
      // Never return a forward sentence that starts before the last aligned
      // position. Handing back an earlier sentence is what made playback loop:
      // the queue was refilled from a stale cursor and repeated the same page
      // forever. Backward collection is exempt so `before` context still works.
      if (shouldSkipContextDetail(detail.cfi, this.#anchor, offset)) continue;
      details.push(detail);
    }
    return details;
  }
  #detailFromCfi(cfi, { highlight = false } = {}) {
    if (!cfi || !this.#getCfi) return null;
    // A CFI for the same text position is not always spelled the same way: the
    // reader anchors ranges at the text node (…/4/140,/1:0,/1:16) while this
    // list anchors them at the block (…/4,/140/1:0,/141:1). Compare positions
    // instead of strings, otherwise aligning silently fails and the player
    // keeps its cursor on whatever it aligned last.
    const target = cfiPosition(cfi);
    const matches = (range) => cfiMatchesPosition(this.#getCfi(range.cloneRange()), cfi, target);
    const entry = this.#detailList.find(matches);
    if (target.start.length) this.#anchor = target.start;
    if (entry) return this.#detailResultFrom(entry, { highlight });
    if (target.start.length) {
      // The target may belong to another section/document (e.g. the other
      // page of a spread) rather than any sentence in this TTS instance.
      // Even then the anchor must move: otherwise collectDetails() keeps
      // reading from its stale cursor and replays earlier text forever.
      // Park the cursor on the last sentence starting at or before the
      // target so forward reads start after it and backward reads stay
      // local instead of jumping to an old position.
      this.#detailList.seekLast((range) => {
        const candidate = this.#getCfi(range.cloneRange());
        if (!candidate) return false;
        return comparePositions(cfiPosition(candidate).start, target.start) <= 0;
      });
    }
    return null;
  }
  alignCfi(cfi) {
    return this.#detailFromCfi(cfi, { highlight: false });
  }
  highlightCfi(cfi) {
    return this.#detailFromCfi(cfi, { highlight: true });
  }
  getLastRange() {
    return this.#lastRange?.cloneRange?.() ?? null;
  }
}
