// What a copy of a block keeps (shared/model/blockCopy.js): one rule for
// Duplicate and for pasting notes copied in Gamma, by where the copy lands,
// and how properties that came from the clipboard are read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COPIED, SAME_PLACE, copyFor, readCopied } from "../src/shared/model/blockCopy.js";
import { CATALOG } from "../src/editor/blockProps.js";

const b = (id, content = id, properties = {}, children = []) => ({ id, content, properties, children });
const ids = (x) => [x.id, ...x.children.flatMap(ids)];
const where = (over) => ({ sameWs: true, samePage: false, sameDoc: false, underSheet: false, ...over });
const POS = { pageNumber: 3, boundingRect: { x1: 1, y1: 2, x2: 3, y2: 4, width: 600, height: 800 }, rects: [] };
const PIC = { url: "/api/uploads/abc.png", x: 10, y: 20, w: 100, h: 50 };

test("Duplicate: fresh ids all the way down, the PDF anchoring and the agent left with the original", () => {
  const src = b("h", "", { pdf_position: POS, quote: "q", color: "yellow", t0: 5, agent: { id: "gamma" } }, [b("h1")]);
  const copy = copyFor(src, SAME_PLACE);
  assert.ok(ids(copy).every((id) => !["h", "h1"].includes(id)));
  assert.deepEqual(copy.properties, { quote: "q", color: "yellow", t0: 5 }, "values pass as they are");
  assert.equal(copy.children[0].content, "h1");
});

test("a copy never carries what is the original's own: Zotero's marks, the annotation it came from, a hold on the microphone", () => {
  const rec = { started: 1, state: "recording", by: "tab1", at: 9, segments: [{ url: "/api/uploads/s1.webm", started: 1, dur: 5 }] };
  const src = b("n", "talk", { zotero_readonly: "lossy", zotero_author: "ann", zotero_annotation: "Z1", imported_annot: "a1", recording: rec, t0: 7 });
  const copy = copyFor(src, SAME_PLACE);
  assert.deepEqual(Object.keys(copy.properties).sort(), ["recording", "t0"]);
  assert.equal(copy.properties.recording.state, "done");
  assert.equal("by" in copy.properties.recording || "at" in copy.properties.recording, false);
});

test("a highlight's place stays only beside another page of its own document", () => {
  const h = b("h", "", { pdf_position: POS, quote: "q", color: "#ffe066aa" });
  assert.deepEqual(copyFor(h, where({ sameDoc: true })).properties.pdf_position, POS, "another page of the same PDF");
  for (const here of [SAME_PLACE, where({}), where({ sameDoc: true, sameWs: false })]) {
    assert.deepEqual(copyFor(h, here).properties, { quote: "q", color: "#ffe066aa" });
  }
});

test("what sits on a PDF page stays on its document; elsewhere a box is its text, a picture its image line, handwriting its caption", () => {
  const box = b("x", "Boxed words", { text_box: { x: 1, y: 2, w: 50 }, pdf_page: 2 });
  const pic = b("p", "A caption", { picture: PIC, pdf_page: 2 });
  const ink = b("i", "", { ink_url: "/api/uploads/i1.json", ink_strokes: 4, pdf_position: { pageNumber: 2 } });
  for (const x of [box, pic, ink]) {
    assert.deepEqual(copyFor(x, SAME_PLACE).properties, x.properties, `${x.id}: Duplicate stacks it over the original`);
    assert.deepEqual(copyFor(x, where({ sameDoc: true })).properties, x.properties, `${x.id}: another page of the same PDF`);
  }
  const away = where({});
  assert.deepEqual([copyFor(box, away).content, copyFor(box, away).properties], ["Boxed words", {}]);
  assert.deepEqual([copyFor(pic, away).content, copyFor(pic, away).properties], ["![A caption](/api/uploads/abc.png)", {}]);
  const left = { ink: 0 };
  assert.equal(copyFor(ink, away, left), null, "handwriting without words stays behind");
  assert.equal(left.ink, 1);
  const captioned = copyFor({ ...ink, content: "x + y" }, away, left);
  assert.deepEqual([captioned.content, captioned.properties, left.ink], ["x + y", {}, 1], "its caption goes, as a note");
  // A highlight's anchors on a handwriting block (no copy of Gamma's has
  // them; a forged paste might) never come along.
  const forged = { ...ink, content: "x", properties: { ...ink.properties, text_position: { line: 1 }, image_position: { x: 1 } } };
  for (const here of [SAME_PLACE, where({ sameDoc: true }), away]) {
    const copy = copyFor(forged, here);
    assert.ok(!("text_position" in copy.properties) && !("image_position" in copy.properties));
  }
});

test("what sits on a sheet of paper stays under a sheet, the sheet's own children too", () => {
  const box = b("x", "On paper", { text_box: { x: 1, y: 2, w: 50 } });
  assert.deepEqual(copyFor(box, where({ underSheet: true })).properties, box.properties);
  assert.deepEqual(copyFor(box, where({})).properties, {}, "away from paper: a note of its text");
  const sheet = b("s", "", { sheet: { width: 595, height: 842 } }, [box]);
  assert.deepEqual(copyFor(sheet, where({})).children[0].properties, box.properties, "it came with its sheet");
});

test("this workspace's ids and uploads stay in this workspace", () => {
  const link = b("l", "", { link_page_id: "P1", link_block_id: "B1", link_url: "https://x.org", linked_highlight_id: "H1" });
  const rec = b("r", "Lecture", { recording: { started: 1, state: "done", segments: [{ url: "/api/uploads/s.webm", started: 1, dur: 3 }] } });
  assert.deepEqual(copyFor(link, where({})).properties, link.properties);
  assert.deepEqual(copyFor(link, where({ sameWs: false })).properties, { link_url: "https://x.org" });
  assert.deepEqual([copyFor(rec, where({ sameWs: false })).content, copyFor(rec, where({ sameWs: false })).properties], ["Lecture", {}]);
});

test("properties from the clipboard: the keys a copy carries, each value read as untrusted", () => {
  const read = readCopied({
    t0: 5, collapsed: true, quote: "q", color: "#FFE066", style: "<script>", agent: { id: "x" }, bibtex: "@a{}", folders: ["f"],
    link_url: "javascript:alert(1)", link_page_id: "../../etc", picture: { ...PIC, url: "https://evil.example/x.png" },
    ink_url: "/api/uploads/ok_1.json", pdf_page: 0, recording: {
      started: 1, state: "recording", by: "tab", at: 2,
      segments: [{ url: "/api/uploads/a.webm", started: 1, dur: 2 }, { url: "https://evil.example/b.webm", started: 3, dur: 2 }],
    },
  });
  assert.deepEqual(Object.keys(read).sort(), ["collapsed", "color", "ink_url", "quote", "recording", "t0"]);
  assert.equal(read.color, "#ffe066ff", "a colour in its stored form");
  assert.deepEqual([read.recording.state, read.recording.segments.map((s) => s.url), "by" in read.recording],
    ["done", ["/api/uploads/a.webm"], false]);
  assert.deepEqual(readCopied("not props"), {});
});

// Keys the Properties catalog lists that a copy never carries: what made a
// block (an agent, an import, Zotero), and a page's own (its paper record,
// filing, deletion). A new catalog key must be added here or to COPIED.
const STAYS = [
  "agent", "zotero_readonly", "zotero_author", "imported_annot", "annot_stripped",
  "meta", "cite_key", "bibtex", "ppt_cite", "meta_error", "auto_title", "folders", "labels", "parent_page", "pinned",
  "deleted_at", "deleted_by", "deleted_with", "web_url", "web_meta", "web_clips", "original_filename", "markdown_import",
  "notion_id", "aliases", "notability_import", "goodnotes_import", "seeded", "zotero_key", "zotero_note", "zotero_pdf",
  "zotero_annotation", "zotero_attachments", "zotero_attachment", "zotero_rdf", "summary", "guide_demo",
];

test("every key the Properties catalog lists is one a copy carries or one it leaves behind", () => {
  // (a dotted entry names a field inside a key)
  const undecided = Object.keys(CATALOG).filter((k) => !k.includes(".") && !Object.hasOwn(COPIED, k) && !STAYS.includes(k));
  assert.deepEqual(undecided, []);
  assert.deepEqual(Object.keys(COPIED).filter((k) => STAYS.includes(k)), [], "no key both ways");
});
