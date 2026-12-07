// The clips (help/clips/*.svg, docs/dev/help.md "Clips"): each file keeps
// to the clip grammar (help/clips.css, clipFormat.js), its timing leaves the finished picture
// on screen, what it shows of the app still exists, and its docs copy
// (docs/user_guide/clips/) is fresh.
//
//   HELP_CLIP=<id> node --test tests/helpClips.test.mjs   # one clip's checks
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANCHORS } from "../src/guide/anchors.js";
import { EVENTS } from "../src/guide/events.js";
import { DOCK_ZONES, POINTER_PATH } from "../src/guide/scene.js";
import { MOTION_SPANS, TEXT_CLASSES, elementFaults, elementsOf, parseClip, rootAttributes, timedElements, xmlUnescape }
  from "../src/help/clipFormat.js";
import { CLIP_SHOWS } from "../src/help/clipShows.js";
import { darkPageColor, WASH_ALPHA, WASH_COLORS } from "../src/shared/model/palette.js";
import { DOCS_CLIPS, docsCopy, HELP_MD, helpMd, helpPage } from "../tools/helpClips.mjs";
import { resolveTheme, THEME_SCHEMES } from "../tools/themes.mjs";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(FRONTEND, "src", "help", "clips");
const read = (p) => readFileSync(path.join(FRONTEND, p), "utf8");
const ALL = readdirSync(DIR).filter((n) => n.endsWith(".svg")).map((n) => n.slice(0, -4)).sort();
const ONLY = process.env.HELP_CLIP;
if (ONLY && !ALL.includes(ONLY)) throw new Error(`HELP_CLIP=${ONLY}: no src/help/clips/${ONLY}.svg`);
const IDS = ONLY ? [ONLY] : ALL;
const svgOf = (id) => readFileSync(path.join(DIR, `${id}.svg`), "utf8").replace(/\r\n/g, "\n");

// ---- the grammar ----------------------------------------------------------

const CSS = read("src/help/clips.css").replace(/\/\*[\s\S]*?\*\//g, "");
// The style rules' selectors, through @media; what @keyframes and @property
// hold are not style rules.
function selectorsOf(css) {
  const out = [];
  const open = [];
  let at = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") {
      const prelude = css.slice(at, i).trim();
      if (!prelude.startsWith("@") && open.every((p) => p.startsWith("@media"))) out.push(...prelude.split(",").map((s) => s.trim()));
      open.push(prelude);
    } else if (css[i] === "}") open.pop();
    if ("{};".includes(css[i])) at = i + 1;
  }
  return out;
}
const SELECTORS = selectorsOf(CSS);
const GRAMMAR = new Set(SELECTORS.map((s) => s.match(/^\.clip \.([\w-]+)$/)?.[1]).filter(Boolean));
const RAW_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i;

// The motion classes and their spans in seconds (clipFormat.js, which
// clipFrames.mjs and the timing rule below read; the first test holds them
// to clips.css).
const SPANS = MOTION_SPANS;
const MOTIONS = Object.keys(SPANS);
const ROOT_ATTRS = new Set(["xmlns", "viewBox", "focusable", "data-len", "data-beats", "aria-label"]);
const MAX_LABELS = 6, MAX_LABEL = 28, MAX_ALT = 90, HOLD = 0.8, FADE_IN = 0.25;

test("clips.css is scoped to the clip's box and paints from tokens", () => {
  for (const s of SELECTORS) assert.match(s, /^\.clip\b/, `clips.css: "${s}" reaches outside a clip's box`);
  assert.doesNotMatch(CSS, RAW_COLOUR, "clips.css: raw colour, use a var(--…) token");
  assert.doesNotMatch(CSS, /\.clip(?:\[|\s*\{)|\.clipClock|animation\s*:/, "clips.css is the grammar: the box, the clock's element and the modes are clipPlayer.css's");
  for (const c of [...MOTIONS, "m-quick", "m-card", "m-pointer", "m-ripple", "m-halo", "m-shadow", "m-key", ...TEXT_CLASSES,
    "m-wash-yellow", "m-wash-green", "m-wash-blue", "m-wash-purple", "m-avatar-1", "m-avatar-2", "m-avatar-3", "m-ok", "m-warn", "m-err"]) {
    assert.ok(GRAMMAR.has(c), `clips.css: no .clip .${c} rule`);
  }
  assert.match(CSS, /@property --m-t\b/);
  assert.match(CSS, /@property --m-o\b/);
  assert.match(CSS, /@keyframes m-loop\b/);
  // The spans the timing rule below computes are clips.css's.
  for (const [c, span] of Object.entries(SPANS)) {
    if (span == null) continue;
    const own = [...CSS.matchAll(new RegExp(`(?:^|\\})\\s*\\.clip \\.${c} \\{([^}]*)\\}`, "g"))].map((m) => m[1]).join(";");
    assert.equal(+own.match(/--m-span:\s*([\d.]+)/)?.[1], span, `clips.css: .${c}'s span`);
  }
  assert.match(CSS, /\.clip \.m-move \{\s*--m-span: clamp\(0\.38, 0\.3 \+ hypot\(var\(--m-dx\), var\(--m-dy\)\) \* 0\.0028, 0\.9\);/, "clips.css: m-move's span is motionSpan's");
  assert.match(CSS, /\.clip \.m-quick \{ --m-span: 0\.5; \}/, "clips.css: m-quick's span is motionSpan's");
  assert.match(CSS, /\.clip \.m-type \{\s*--m-span: var\(--m-dur, 1\);/, "clips.css: m-type's span is motionSpan's");
});

test("Clip, which inlines the clips, loads the grammar and the player", () => {
  const jsx = read("src/help/Clip.jsx");
  assert.match(jsx, /^import "\.\/clips\.css";/m);
  assert.match(jsx, /^import "\.\/clipPlayer\.css";/m);
});

for (const id of IDS) {
  test(`clip ${id} keeps to the clip grammar`, () => {
    const svg = svgOf(id);
    assert.match(svg, /^<svg\b[^>]*>\s*<!--/, `${id}: opens with a comment saying what it shows`);
    for (const [comment] of svg.matchAll(/<!--([\s\S]*?)-->/g)) assert.doesNotMatch(comment.slice(4, -3), /--/, `${id}: two hyphens in a comment break the XML`);
    const markup = svg.replace(/<!--[\s\S]*?-->/g, "");
    assert.doesNotMatch(markup, /<style\b/, `${id}: no <style>: its look and motion are clips.css's classes`);
    assert.doesNotMatch(markup, /<title\b/, `${id}: no <title>: the alt is the root's aria-label`);
    assert.doesNotMatch(markup, RAW_COLOUR, `${id}: raw colour, use clips.css's classes`);

    // The root: its ratio, loop, beats and alt.
    const root = rootAttributes(markup);
    for (const a of Object.keys(root)) assert.ok(ROOT_ATTRS.has(a), `${id}: root attribute ${a}= (sizes and paint come from CSS)`);
    const row = parseClip(id, svg);
    const { width: w, height: h, len, beats } = row;
    assert.ok(root.viewBox && w && h, `${id}: needs a viewBox`);
    assert.ok(w / h >= 1.4 && w / h <= 2.2, `${id}: ratio ${(w / h).toFixed(2)} outside 1.4-2.2`);
    assert.ok(len >= 3 && len <= 12, `${id}: data-len ${root["data-len"]} outside 3-12 seconds`);
    beats.forEach((b, i) => {
      assert.ok(Number.isFinite(b) && b >= FADE_IN && b <= len - HOLD, `${id}: beat ${b} outside [${FADE_IN}, ${len - HOLD}]`);
      if (i) assert.ok(b > beats[i - 1], `${id}: data-beats ascend`);
    });
    assert.ok(root["aria-label"]?.trim(), `${id}: needs an aria-label, the short alt`);
    assert.ok(root["aria-label"].length <= MAX_ALT, `${id}: aria-label over ${MAX_ALT} characters`);

    // Every element keeps to the grammar (the rules a clip part is linted by).
    assert.deepEqual(elementFaults(markup, { grammar: GRAMMAR, pointer: POINTER_PATH }).map((f) => `${id}: ${f}`), []);

    // Words: a few labels to a clip, each short.
    assert.ok(row.labels.length <= MAX_LABELS, `${id}: ${row.labels.length} labels, at most ${MAX_LABELS}`);
    for (const label of row.labels) assert.ok(label.length <= MAX_LABEL, `${id}: "${label}" is over ${MAX_LABEL} characters`);
    assert.equal(row.parts.length, 2 * row.labels.length + 1, `${id}: the markup is cut at each label`);

    // A motion's own numbers.
    for (const { classes, decls, where } of elementsOf(markup)) {
      if (classes.includes("m-move")) assert.ok("--m-dx" in decls && "--m-dy" in decls, `${id}: ${where}: m-move needs its own --m-dx and --m-dy`);
      if (classes.includes("m-focus")) assert.ok(["--m-z", "--m-ox", "--m-oy"].every((k) => k in decls), `${id}: ${where}: m-focus needs its own --m-z, --m-ox and --m-oy`);
      if (classes.includes("m-quick")) assert.ok(classes.includes("m-draw"), `${id}: ${where}: m-quick paces an m-draw`);
    }
    // The timing: after the fade in, and done 0.8 s before the loop ends,
    // so the finished picture holds.
    for (const { tag, classes, at, end } of timedElements(markup)) {
      const where = `${id}: <${tag} class="${classes.join(" ")}">`;
      assert.ok(at >= FADE_IN, `${where}: --m-at ${at} is before the fade in (${FADE_IN} s)`);
      assert.ok(end <= len - HOLD + 1e-9, `${where}: ends at ${end.toFixed(2)} s, past ${len} − ${HOLD} s; start it earlier or lengthen data-len`);
    }
  });

  // A row of notes is a bar on its own: plain text has no dot in the app, so
  // a clip of one has none either. The MCP clip's dot is a terminal's tool call.
  test(`clip ${id}: its note rows draw no dot`, () => {
    if (id === "assistants-mcp") return;
    const dot = /<circle class="m-line(?:-dim)?" cx="[\d.]+" cy="([\d.]+)" r="[\d.]+" \/>\s*<rect class="m-line(?:-dim)?" x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g;
    for (const [, cy, y, hh] of svgOf(id).matchAll(dot)) {
      assert.ok(Math.abs(Number(y) + Number(hh) / 2 - Number(cy)) > 0.5, `${id}: a dot at y ${cy} beside its row`);
    }
  });

  test(`clip ${id}: its docs copy is fresh`, () => {
    const file = path.join(DOCS_CLIPS, `${id}.svg`);
    const fresh = existsSync(file) && readFileSync(file, "utf8").replace(/\r\n/g, "\n") === docsCopy(id);
    assert.ok(fresh, `docs/user_guide/clips/${id}.svg is stale: run npm run help-clips in frontend/`);
  });
}

test("every docs copy has its clip", { skip: !!ONLY }, () => {
  const copies = existsSync(DOCS_CLIPS) ? readdirSync(DOCS_CLIPS) : [];
  for (const name of copies) assert.ok(name.endsWith(".svg") && ALL.includes(name.slice(0, -4)), `docs/user_guide/clips/${name} has no source: run npm run help-clips in frontend/`);
});

// docs/user_guide/help.md shows a topic's lead clip only, so the user guide
// is where every docs copy is seen: once each, its alt the clip's aria-label.
test("the user guide shows every clip once, its alt the clip's", { skip: !!ONLY }, () => {
  const guide = read("../docs/user_guide/user_guide.md");
  for (const id of ALL) {
    const imgs = [...guide.matchAll(new RegExp(`<img alt="([^"]*)" src="clips/${id}\\.svg"`, "g"))];
    assert.equal(imgs.length, 1, `clips/${id}.svg: place it once in its section of docs/user_guide/user_guide.md`);
    assert.equal(xmlUnescape(imgs[0][1]), parseClip(id, svgOf(id)).alt, `clips/${id}.svg: the user guide's alt is the clip's aria-label`);
  }
});

// docs/user_guide/help.md, the topics as a page: a change to a topic, its
// clips or the user guide's headings needs a regeneration too.
test("docs/user_guide/help.md is fresh", { skip: !!ONLY }, async () => {
  const fresh = existsSync(HELP_MD) && readFileSync(HELP_MD, "utf8").replace(/\r\n/g, "\n") === await helpPage();
  assert.ok(fresh, "docs/user_guide/help.md is stale: run npm run help-clips in frontend/");
});

test("help.md lists a topic with no clip, and writes a key as Windows does on any machine", async () => {
  const { KEY_TOKEN, resolveKey } = await import("../src/guide/keys.js");
  const md = helpMd({
    groups: [{ id: "g", label: "Group" }], startTopic: "s", resolveKey, keyToken: KEY_TOKEN, clips: [IDS[0]],
    guide: "# Guide\n\n## Where it is\n",
    topics: [
      { id: "s", group: null, title: "Start", summary: "First.", parts: [{ clip: IDS[0], title: "P", steps: [{ text: "One" }] }], guide: "where-it-is" },
      { id: "n", group: "g", title: "No clip", summary: "Press {key:Mod-Shift-k}.", parts: [{ clip: "not-drawn", title: "Q", steps: [{ text: "Two" }] }] },
    ],
  });
  assert.match(md, new RegExp(`## Start here\\n\\n### Start\\n\\n<img alt="[^"]+" src="clips/${IDS[0]}\\.svg" width="480" height="\\d+">`));
  assert.match(md, /More: \[Where it is\]\(user_guide\.md#where-it-is\)/);
  assert.match(md, /## Group\n\n### No clip\n\nPress <kbd>Ctrl\+Shift\+K<\/kbd>\.\n\n1\. Two\n/);
  assert.doesNotMatch(md, /not-drawn|\r/);
});

test("a docs copy plays in an <img>: CDATA, no color-mix, no double hyphen in a comment, a title, three loops", () => {
  const copy = docsCopy(IDS[0]);
  assert.match(copy, /<style><!\[CDATA\[[\s\S]*\]\]><\/style>/);
  assert.doesNotMatch(copy, /color-mix\(/);
  for (const [c] of copy.matchAll(/<!--[\s\S]*?-->/g)) assert.doesNotMatch(c.slice(4, -3), /--/);
  assert.match(copy, /<title>[^<]+<\/title>/);
  assert.match(copy, /animation: m-loop [\d.]+s linear 2\.96;/);
  assert.match(copy, /@media \(prefers-color-scheme: dark\)/);
  assert.match(copy, /@media \(prefers-reduced-motion: reduce\) \{ svg \{ animation: none; \} \}/);
  assert.doesNotMatch(copy, /\.clip\b/, "the app's scope is taken off");
  assert.doesNotMatch(copy, /\r/);
  assert.equal(copy, docsCopy(IDS[0]), "deterministic");
});

// ---- what a clip shows, and the tokens it paints with -------------------

test("a clip's shows row names a clip, registered anchors, catalogued events and dock zones", () => {
  for (const [id, m] of Object.entries(CLIP_SHOWS)) {
    assert.ok(ALL.includes(id), `clipShows.js: ${id} has no help/clips/${id}.svg`);
    assert.ok(Array.isArray(m.anchors) && m.anchors.length, `clipShows.js: ${id} shows no anchor`);
    for (const a of m.anchors) assert.ok(ANCHORS[a], `clip ${id} shows anchor ${a}, which guide/anchors.js does not register`);
    for (const e of m.events || []) assert.ok(EVENTS.includes(e), `clip ${id} shows event ${e}, which guide/events.js does not catalogue`);
    for (const z of m.zones || []) assert.ok(DOCK_ZONES.includes(z), `clip ${id} shows dock zone ${z}, not one of scene.js's DOCK_ZONES`);
  }
});

// The wash classes paint a highlight as the app does: on a light page the
// palette's colour at WASH_ALPHA, on a dark one darkPageColor's.
test("the wash tokens are the app's highlight colours in every theme", () => {
  const names = ["--wash-yellow", "--wash-green", "--wash-blue", "--wash-purple"];
  const hex = (c) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
  for (const [theme, scheme] of Object.entries(THEME_SCHEMES)) {
    const { colors } = resolveTheme(theme);
    names.forEach((name, i) => {
      const c = colors[name];
      assert.ok(c, `${theme}: ${name}`);
      if (scheme === "light") {
        assert.equal(hex(c), WASH_COLORS[i], `${theme}: ${name} is WASH_COLORS[${i}]`);
        assert.ok(Math.abs(c[3] - WASH_ALPHA) < 0.005, `${theme}: ${name} at WASH_ALPHA`);
      } else {
        const want = darkPageColor(WASH_COLORS[i]).match(/[\d.]+/g).map(Number);
        assert.deepEqual(c.map((v) => +v.toFixed(3)), want, `${theme}: ${name} is darkPageColor(WASH_COLORS[${i}])`);
      }
    });
  }
});

// Clip.jsx puts each label's translation in its place: the index cuts the
// markup at the labels' text, m-code's left as it is.
test("the index cuts a clip's markup at its labels", () => {
  const svg = `<svg viewBox="0 0 320 200" data-len="5" data-beats="0.5 2" aria-label="Two &amp; more">
  <!-- a note -->
  <text class="m-label" x="1" y="2">Sync &amp; go</text> <text class="m-code" x="1" y="9">a.md</text><text class="m-title" x="3" y="4">Files</text></svg>`;
  const row = parseClip("probe", svg);
  assert.deepEqual([row.ratio, row.len, row.beats, row.alt], [1.6, 5, [0.5, 2], "Two & more"]);
  assert.deepEqual(row.labels, ["Sync & go", "Files"]);
  assert.equal(row.parts.length, 5);
  assert.doesNotMatch(row.svg, /aria-label|<!--/, "the box carries the alt; comments stay out of the DOM");
  const shown = row.parts.map((p, i) => (i % 2 ? `[${p}]` : p)).join("");
  assert.match(shown, />\[Sync & go\]<\/text><text class="m-code" x="1" y="9">a\.md<\/text><text class="m-title" x="3" y="4">\[Files\]</);
});
