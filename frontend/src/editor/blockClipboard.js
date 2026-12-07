// Whole notes on the clipboard (docs/dev/ui-design.md "Copying and pasting
// notes"). A copy of notes writes two flavours at once: text/plain, the
// Markdown every other app pastes (one note's own text, or an outline of
// "- " lines, editor/blockSelection.js subtreeMarkdown), and BLOCKS_TYPE, a
// small versioned JSON tree of the notes with the properties a copy carries
// (shared/model/blockCopy.js), which Gamma pastes back as the notes they
// were. The text alone could not say it: a note whose own text is a list
// writes the same lines as a note with children, a plain note the same as a
// list note, and properties have no text at all. So Gamma reads Markdown
// (POST /api/markdown-blocks) only from other apps.
//
// The JSON holds no ids. Tokens of where it came from (`from` the server
// and workspace, `page`, `doc` the page's file: FNV-1a hashes, so no id
// reaches another app) only tell a paste whether a place still holds
// (landingBlocks), and every paste makes new ids. Any web page can write
// this type, so a paste reads it as untrusted (readBlocks): the caps, the
// keys a copy carries, each value as blockCopy's COPIED reads it.
// Pure but for the plain-paste key: tests/blockClipboard.test.mjs.
import { blockMarkdown, subtreeMarkdown } from "./blockSelection.js";
import { COPIED, copyFor, readCopied } from "../shared/model/blockCopy.js";
import { blocksFromNodes, isPlainNote, isRecord } from "../shared/model/blockModel.js";
import { sheetOfBlock } from "../notebook/notebook.js";
import { t, tn } from "../shared/i18n/i18n.js";

export const BLOCKS_TYPE = "application/x-gamma-blocks";
const KIND = "gamma/blocks";
const VERSION = 1;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_BLOCKS = 5000;
const MAX_DEPTH = 100;
const MAX_CONTENT = 200_000; // a block's text, the server's cap (gamma/ops.py)
const TOKEN = /^[0-9a-f]{16}$/;

// A token of `value` (FNV-1a, 64 bits, hex), null for none.
export function placeToken(value) {
  if (!value) return null;
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(String(value))) h = ((h ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return h.toString(16).padStart(16, "0");
}

// The tokens of a place: `origin` the server's, `ws` the workspace's id,
// `page` the page's, `doc` its file's hash ("" for none). No workspace (a
// share link's page) is no place a paste can match.
export const placeOf = ({ origin, ws, page, doc }) => ({
  from: ws ? placeToken(`${origin}|${ws}`) : null, page: placeToken(page), doc: placeToken(doc),
});

// What a copy of `roots` (whole blocks, in document order) puts on the
// clipboard: {text, json}, `json` "" past the caps (the text goes alone).
// One note without children is its own text, as its handle's copy was.
export function encodeBlocks(roots, place) {
  const text = roots.length === 1 && !roots[0].children?.length
    ? blockMarkdown(roots[0]) : roots.map((b) => subtreeMarkdown(b, 0)).join("\n");
  let count = 0;
  const node = (b) => {
    count += 1;
    const props = {};
    for (const [k, v] of Object.entries(b.properties || {})) if (Object.hasOwn(COPIED, k)) props[k] = v;
    const children = (b.children || []).map(node);
    return { content: b.content || "", ...(Object.keys(props).length ? { props } : {}), ...(children.length ? { children } : {}) };
  };
  const blocks = roots.map(node);
  const json = count > MAX_BLOCKS ? "" : JSON.stringify({ type: KIND, v: VERSION, ...place, blocks });
  return { text, json: json.length <= MAX_BYTES ? json : "" };
}

// A JSON payload as a paste takes it: {from, page, doc, blocks}, each block
// {content, properties, children} without an id; null when it is not one or
// passes a cap. Walked without recursion, so no depth overflows the stack.
export function validateBlocks(raw) {
  if (typeof raw !== "string" || !raw || raw.length > MAX_BYTES) return null;
  let data;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!isRecord(data) || data.type !== KIND || data.v !== VERSION || !Array.isArray(data.blocks) || !data.blocks.length) return null;
  const blocks = [];
  const stack = data.blocks.map((n) => [n, blocks, 1]).reverse();
  let count = 0;
  while (stack.length) {
    const [n, into, depth] = stack.pop();
    if (!isRecord(n) || typeof n.content !== "string" || n.content.length > MAX_CONTENT) return null;
    const kids = n.children ?? [];
    if (!Array.isArray(kids) || (kids.length && depth >= MAX_DEPTH) || ++count > MAX_BLOCKS) return null;
    const block = { content: n.content, properties: readCopied(n.props), children: [] };
    into.push(block);
    for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], block.children, depth + 1]);
  }
  const token = (v) => (typeof v === "string" && TOKEN.test(v) ? v : null);
  return { from: token(data.from), page: token(data.page), doc: token(data.doc), blocks };
}

// Ctrl/⌘+Shift+V (Safari's ⌘⌥⇧V too) asks for plain text. Chromium leaves
// the custom type off that paste itself; for the other engines the key (by
// its place, on any layout) is noted here and the paste that follows reads
// no notes.
let plainUntil = 0;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === "KeyV") plainUntil = performance.now() + 1000;
  }, true);
}

// The notes a paste brings: BLOCKS_TYPE, read as untrusted (validateBlocks);
// null for anything else and for a plain-text paste. The same text without
// the type is text, even this tab's own copy: the tab's memory of it
// (sourceCopy.js copiedBlocks) serves the paste chooser's Blocks row alone.
export function readBlocks(dt) {
  if (!dt) return null;
  if (performance.now() < plainUntil) {
    plainUntil = 0;
    return null;
  }
  let raw = "";
  try { raw = dt.getData(BLOCKS_TYPE); } catch {}
  return validateBlocks(raw);
}

// The text a paste of one plain note puts at the caret, as written (no
// math conversion), or null when the paste is notes (several, nested, or
// a block that is more than its text).
export function noteText(payload) {
  const [b] = payload.blocks;
  return payload.blocks.length === 1 && !b.children.length && isPlainNote(b) ? b.content : null;
}

// The blocks a paste of `payload` lands as at `target` ({from, page, doc}:
// placeOf the page it lands on; `underSheet`: a sheet of paper holds the
// place): {blocks, left}, `left` the handwriting groups that stayed behind.
export function landingBlocks(payload, { from, page, doc, underSheet = false }) {
  const same = (a, b) => !!a && a === b;
  const here = { sameWs: same(payload.from, from), samePage: same(payload.page, page), sameDoc: same(payload.doc, doc), underSheet };
  const left = { ink: 0 };
  const blocks = payload.blocks.map((b) => copyFor(b, here, left)).filter(Boolean);
  return { blocks, left: left.ink };
}

// The blocks a paste brings beside block `id` of `tree`, on the page at
// `place` (placeOf): `source` {payload}, notes copied in Gamma (readBlocks),
// as a copy of them lands there, or {nodes}, another app's Markdown (POST
// /api/markdown-blocks), as new notes. {blocks, left} as landingBlocks's;
// the place is on a sheet of paper when `id` is under one.
export function pastedBlocks(source, id, tree, place) {
  if (!source.payload) return { blocks: blocksFromNodes(source.nodes), left: 0 };
  const sheet = sheetOfBlock(tree, id);
  return landingBlocks(source.payload, { ...place, underSheet: !!sheet && sheet !== id });
}

// What the status line says of a paste of `made` (the blocks that went in)
// that left `left` handwriting groups behind.
export function pastedMessage(made, left) {
  const count = (list) => list.reduce((k, b) => k + 1 + count(b.children), 0);
  const n = count(made);
  if (!n) return t("The handwriting stayed with the document it is placed on.");
  return left ? tn("Pasted {n} block; handwriting placed on another document stayed there.",
    "Pasted {n} blocks; handwriting placed on another document stayed there.", n)
    : tn("Pasted {n} block.", "Pasted {n} blocks.", n);
}
