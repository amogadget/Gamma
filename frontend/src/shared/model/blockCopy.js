// What a copy of a block keeps (docs/dev/ui-design.md "Copying and pasting
// notes"): one rule for Duplicate and for pasting notes copied in Gamma, by
// where the copy lands. `here` says how that place stands to the
// original's: {sameWs, samePage, sameDoc, underSheet}. Duplicate lands
// beside its original (SAME_PLACE); a paste works it out from the tokens
// its clipboard data carries (editor/blockClipboard.js).
//
// A copy always takes fresh ids, its text and its children, and drops what
// is the original's own: the agent that made it, the annotation or Zotero
// item it came from, a recording's hold on the microphone. What places it
// stays only where the place still holds:
// - a highlight's, a link region's or a text range's place on its document
//   (pdf_position, image_position, text_position) beside another page of
//   that document; on its own page a copy would draw the mark twice, so
//   Duplicate drops it, and the quote, colour and style stay;
// - a text box, picture or handwriting placed on a PDF page, on the same
//   document; one on a sheet of paper, under a sheet; otherwise a box is a
//   note of its text, a picture a note of its image line, and handwriting a
//   note of its caption, or nothing when it has none;
// - ids of this workspace's pages and blocks (a link region's target, a
//   note's highlight) and its uploads (strokes, pictures, recordings), in
//   the same workspace.
// Values are passed on as they are; COPIED also reads a value that came
// from the clipboard, which anyone could have written (readCopied).
// Pure: tests/blockCopy.test.mjs.
import { isInkGroup, isRecord, makeId } from "./blockModel.js";
import { MARK_STYLES } from "./markStyle.js";
import { normalizeColor } from "./palette.js";
import { isPicture, normalizePicture, pictureMarkdown } from "../../markup/picture.js";
import { isTextBox, normalizeTextBox } from "../../markup/textBox.js";
import { isSheet, normalizePaper } from "../../notebook/notebook.js";
import { normalizeRecording } from "../../recording/recording.js";

const UPLOAD = /^\/api\/uploads\/[0-9A-Za-z_.-]{1,160}$/;
const ID = /^[0-9A-Za-z_-]{1,64}$/;
const text = (v) => (typeof v === "string" ? v : undefined);
const flag = (v) => (v === true ? true : undefined);
const number = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const record = (v) => (isRecord(v) ? v : undefined);
const id = (v) => (typeof v === "string" && ID.test(v) ? v : undefined);

// A recording as a copy has it: finished, held by no tab, its parts the
// uploads they were.
function finished(raw) {
  const { by, at, ...rec } = normalizeRecording(raw);
  return { ...rec, state: "done", segments: rec.segments.filter((s) => UPLOAD.test(s.url)) };
}

// The keys a copy carries, each with how a value from the clipboard is read
// (anything it does not take is left out). Every key the Properties catalog
// lists is here or one a copy never carries (tests/blockCopy.test.mjs).
export const COPIED = Object.freeze({
  t0: number,
  collapsed: flag,
  transcript: flag,
  quote: text,
  color: (v) => normalizeColor(v) ?? undefined,
  style: (v) => (MARK_STYLES.includes(v) ? v : undefined),
  sheet: (v) => (isRecord(v) ? normalizePaper(v) : undefined),
  link_url: (v) => (typeof v === "string" && /^(https?:\/\/|\/|\?)/i.test(v) ? v : undefined),
  pdf_position: record,
  image_position: record,
  text_position: record,
  link_page_id: id,
  link_block_id: id,
  linked_highlight_id: id,
  ink_url: (v) => (v === "" || (typeof v === "string" && UPLOAD.test(v)) ? v : undefined),
  ink_strokes: number,
  text_box: (v) => normalizeTextBox(v) ?? undefined,
  picture: (v) => normalizePicture(v) ?? undefined,
  pdf_page: (v) => (Number.isInteger(v) && v > 0 ? v : undefined),
  recording: (v) => (isRecord(v) ? finished(v) : undefined),
});

const ANCHORS = ["pdf_position", "image_position", "text_position"];
const REFS = ["link_page_id", "link_block_id", "linked_highlight_id"];
const PLACED = ["ink_url", "ink_strokes", "text_box", "picture", "pdf_page", "pdf_position"];

// Where Duplicate lands: beside its original.
export const SAME_PLACE = Object.freeze({ sameWs: true, samePage: true, sameDoc: true, underSheet: true });

// Properties read from the clipboard: the keys a copy carries, each value
// as COPIED reads it.
export function readCopied(props) {
  const out = {};
  if (!isRecord(props)) return out;
  for (const [k, v] of Object.entries(props)) {
    const read = Object.hasOwn(COPIED, k) ? COPIED[k](v) : undefined;
    if (read !== undefined) out[k] = read;
  }
  return out;
}

// A copy of `b` and the blocks under it with fresh ids, as it lands `here`;
// null when nothing of it can (handwriting without a caption, away from its
// surface), counted in `left.ink`.
export function copyFor(b, here, left = { ink: 0 }) {
  const p = b.properties || {};
  const props = {};
  for (const k of Object.keys(p)) if (Object.hasOwn(COPIED, k)) props[k] = p[k];
  let content = b.content || "";
  const ink = isInkGroup(b), placed = ink || isTextBox(b) || isPicture(b);
  // Handwriting is placed by its pdf_position alone (below); a highlight's
  // other anchors are none of its own.
  if (ink) for (const k of ["image_position", "text_position"]) delete props[k];
  else if (!(here.sameWs && here.sameDoc && !here.samePage)) for (const k of ANCHORS) delete props[k];
  if (!here.sameWs) for (const k of REFS) delete props[k];
  if (props.recording) {
    if (here.sameWs) props.recording = finished(props.recording);
    else delete props.recording;
  }
  if (placed) {
    const onPdf = ink ? Number.isFinite(p.pdf_position?.pageNumber) : p.pdf_page != null;
    if (!(here.sameWs && (onPdf ? here.sameDoc : here.underSheet))) {
      for (const k of PLACED) delete props[k];
      if (isPicture(b)) content = pictureMarkdown(content, p.picture);
      if (ink && !content.trim() && !b.children?.length) {
        left.ink += 1;
        return null;
      }
    }
  }
  const under = here.underSheet || !isSheet(b) ? here : { ...here, underSheet: true };
  const children = (b.children || []).map((c) => copyFor(c, under, left)).filter(Boolean);
  return { ...b, id: makeId(), content, properties: props, children };
}
