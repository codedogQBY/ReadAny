import assert from "node:assert/strict";
import test from "node:test";
import {
  cfiMatchesPosition,
  cfiPosition,
  comparePositions,
  shouldSkipContextDetail,
} from "../tts.js";

test("parses the same start from text-node and block-anchored CFIs", () => {
  const textAnchored = "epubcfi(/6/12!/4/2[chapters]/4/140,/1:0,/1:16)";
  const blockAnchored = "epubcfi(/6/12!/4/2[chapters]/4,/140/1:0,/141:1)";
  assert.deepEqual(cfiPosition(textAnchored).start, [6, 12, 4, 2, 4, 140, 1, 0]);
  assert.equal(cfiPosition(blockAnchored).start.join("/"), "6/12/4/2/4/140/1/0");
  assert.equal(cfiMatchesPosition(blockAnchored, textAnchored), true);
  assert.equal(cfiMatchesPosition(textAnchored, blockAnchored), true);
});

test("treats a target inside a candidate sentence range as a match", () => {
  const sentence = "epubcfi(/6/4!/4/10,/1:33,/1:64)";
  const inner = "epubcfi(/6/4!/4/10/1:40,/1:50)";
  assert.equal(cfiMatchesPosition(sentence, inner), true);
  assert.equal(cfiMatchesPosition(sentence, "epubcfi(/6/4!/4/10,/1:65,/1:80)"), false);
  assert.equal(cfiMatchesPosition(sentence, ""), false);
});

test("orders CFIs across spine sections so cross-document anchors can move forward", () => {
  const chapterOne = cfiPosition("epubcfi(/6/2!/4,/4/1:31,/5:1)").start;
  const chapterTwo = cfiPosition("epubcfi(/6/4!/4/10,/1:33,/1:64)").start;
  assert.equal(comparePositions(chapterOne, chapterTwo), -1);
  assert.equal(comparePositions(chapterTwo, chapterOne), 1);
  assert.equal(comparePositions(chapterOne, chapterOne), 0);
});

test("rejects CFIs from different spine sections when positions differ", () => {
  const chapterOne = "epubcfi(/6/2!/4/2,/1:0,/1:11)";
  const chapterTwo = "epubcfi(/6/4!/4/10,/1:33,/1:64)";
  assert.equal(cfiMatchesPosition(chapterOne, chapterTwo), false);
  assert.equal(cfiMatchesPosition(chapterTwo, chapterOne), false);
});

test("keeps sentences before the anchor when collecting backward context", () => {
  const anchor = cfiPosition("epubcfi(/6/4!/4/10,/1:33,/1:64)").start;
  const earlier = "epubcfi(/6/4!/4/10,/1:0,/1:32)";
  const later = "epubcfi(/6/4!/4/10,/1:65,/1:90)";
  // Negative offsets collect `before` context; they must not be anchor-filtered.
  assert.equal(shouldSkipContextDetail(earlier, anchor, -3), false);
  assert.equal(shouldSkipContextDetail(later, anchor, -3), false);
  // Forward collection still drops stale sentences behind the anchor.
  assert.equal(shouldSkipContextDetail(earlier, anchor), true);
  assert.equal(shouldSkipContextDetail(earlier, anchor, 1), true);
  assert.equal(shouldSkipContextDetail(later, anchor, 1), false);
});
