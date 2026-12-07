// Whole notes on the clipboard (editor/blockClipboard.js): Markdown for
// other apps beside the notes as they are for Gamma, read back as
// untrusted, and landing by where the paste is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCKS_TYPE, encodeBlocks, landingBlocks, noteText, placeOf, readBlocks, validateBlocks } from "../src/editor/blockClipboard.js";
import { copiedBlocks, sourceCopied } from "../src/editor/sourceCopy.js";

const b = (id, content, properties = {}, children = []) => ({ id, content, properties, children });
const HERE = { origin: "http://gamma.test", ws: "W1", page: "P1", doc: "f00d" };
const shape = (list) => list.map((x) => (x.children.length ? [x.content, shape(x.children)] : x.content));
const clip = (types) => ({ getData: (t) => types[t] || "" });
// The study's tree: a note whose own text is a list, with a child, which
// Markdown alone writes as a list of three.
const STUDY = [b("a", "alpha", {}, [b("a1", "alpha kid")]), b("l", "- item1\n- item2", { t0: 3 }, [b("k", "bee kid")])];

test("a copy is an outline for other apps, one plain note its own text", () => {
  assert.equal(encodeBlocks(STUDY, placeOf(HERE)).text, "- alpha\n  - alpha kid\n- - item1\n  - item2\n  - bee kid");
  assert.equal(encodeBlocks([b("x", "line one\nline two")], placeOf(HERE)).text, "line one\nline two");
});

test("its notes go back as they were, the list note whole, without an id on the clipboard", () => {
  const { json } = encodeBlocks(STUDY, placeOf(HERE));
  assert.ok(!/"(a|a1|l|k)"/.test(json), "no block id");
  assert.ok(!json.includes("W1") && !json.includes("P1"), "the place only as tokens");
  const payload = validateBlocks(json);
  const { blocks } = landingBlocks(payload, { ...placeOf(HERE), underSheet: false });
  assert.deepEqual(shape(blocks), [["alpha", ["alpha kid"]], ["- item1\n- item2", ["bee kid"]]]);
  assert.equal(blocks[1].properties.t0, 3);
  assert.ok(blocks.every((x) => x.id && !["a", "l"].includes(x.id)));
});

test("the paste knows where it is: a highlight keeps its place on another page of its PDF only", () => {
  const pos = { pageNumber: 2, boundingRect: {}, rects: [] };
  const { json } = encodeBlocks([b("h", "", { pdf_position: pos, quote: "q" })], placeOf(HERE));
  const payload = validateBlocks(json);
  const land = (over) => landingBlocks(payload, { ...placeOf({ ...HERE, ...over }), underSheet: false }).blocks[0].properties;
  assert.deepEqual(land({ page: "P2" }).pdf_position, pos, "another page of the same file");
  assert.equal(land({}).pdf_position, undefined, "its own page: the mark would show twice");
  assert.equal(land({ page: "P2", doc: "beef" }).pdf_position, undefined, "another file");
  assert.equal(land({ page: "P2", ws: "W2" }).pdf_position, undefined, "another workspace");
});

test("a payload is untrusted: wrong kind, version, shape or size is no payload; keys and values are read", () => {
  const good = (blocks) => JSON.stringify({ type: "gamma/blocks", v: 1, blocks });
  for (const raw of ["", "{", "[]", JSON.stringify({ type: "x", v: 1, blocks: [{ content: "a" }] }),
    JSON.stringify({ type: "gamma/blocks", v: 2, blocks: [{ content: "a" }] }), good([]), good([{ content: 5 }]),
    good([{ content: "a", children: "b" }]), good([{ content: "x".repeat(200_001) }])]) {
    assert.equal(validateBlocks(raw), null, raw.slice(0, 40));
  }
  let deep = { content: "leaf" };
  for (let i = 0; i < 100; i++) deep = { content: `d${i}`, children: [deep] };
  assert.equal(validateBlocks(good([deep])), null, "past 100 deep");
  assert.equal(validateBlocks(good(Array.from({ length: 5001 }, () => ({ content: "n" })))), null, "past 5,000 notes");
  const read = validateBlocks(JSON.stringify({ type: "gamma/blocks", v: 1, from: "not a token", blocks: [
    { content: "a", props: { agent: { id: "x" }, link_url: "javascript:alert(1)", collapsed: true, id: "own" } }] }));
  assert.deepEqual([read.from, read.blocks[0].properties], [null, { collapsed: true }]);
});

test("a paste reads notes from Gamma's own type only; the same text alone is text, its notes left to the chooser", () => {
  const { text, json } = encodeBlocks(STUDY, placeOf(HERE));
  assert.equal(readBlocks(clip({ [BLOCKS_TYPE]: json, "text/plain": "other" })).blocks.length, 2);
  sourceCopied(text, { blocks: json });
  assert.equal(readBlocks(clip({ "text/plain": text })), null, "this tab's own copy, without the type");
  assert.equal(copiedBlocks(text.replace(/\n/g, "\r\n").replace(/\r\n?/g, "\n")), json, "which the chooser's Blocks row can still rebuild");
  assert.equal(readBlocks(null), null);
});

test("a share link's page has no workspace, so no paste counts as the same one", () => {
  const share = placeOf({ ...HERE, ws: "" });
  assert.equal(share.from, null);
  const { json } = encodeBlocks([b("l", "", { link_page_id: "P9" })], share);
  const land = landingBlocks(validateBlocks(json), { ...share, underSheet: false });
  assert.deepEqual(land.blocks[0].properties, {});
});

test("one plain note pastes as its text; anything more as notes", () => {
  const one = (x) => validateBlocks(encodeBlocks([x], placeOf(HERE)).json);
  assert.equal(noteText(one(b("x", "a $x$ note", { t0: 1, collapsed: true }))), "a $x$ note");
  assert.equal(noteText(one(b("h", "marked", { quote: "q" }))), null, "a highlight is more than its text");
  assert.equal(noteText(one(b("p", "parent", {}, [b("c", "child")]))), null);
  assert.equal(noteText(validateBlocks(encodeBlocks(STUDY, placeOf(HERE)).json)), null);
});
