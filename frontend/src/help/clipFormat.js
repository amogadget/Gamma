// The clip format (docs/dev/help.md "Clips"): how a help/clips/<id>.svg is
// read, inlined and held to the clip grammar. Pure, with no glob and no
// imports, so the tools and the tests read the same rules as the app
// (clipIndex.js, the registry the lazy surfaces load, is built from
// parseClip):
//
//   <svg viewBox="0 0 320 200" data-len="6.4" data-beats="0.4 1.8 3.2"
//        aria-label="A folder in Gamma and a folder on disk kept in step" …>
//
// width, height  the viewBox's
// ratio  width over height (1.4–2.2): the box reserves it before the
//        picture is laid out, so a card never moves after place.js
//        measures it
// len    the loop, in seconds (data-len)
// beats  the moments a topic's steps light at, in seconds (data-beats)
// alt    the short user-facing description (aria-label), an English msgid
// labels the text of its m-label, m-label-on, m-label-dim and m-title
//        elements, English msgids too (tools/i18n.mjs scans them); Clip.jsx
//        translates them, and the alt, on every render

// The classes whose text is a translated label; m-code (a file name, a
// command) is never translated.
export const LABEL_CLASSES = ["m-label", "m-label-on", "m-label-dim", "m-title"];

const ATTR = /([\w:-]+)\s*=\s*"([^"]*)"/g;
export const xmlUnescape = (s) => String(s).replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (m, name, dec, hex) =>
  dec ? String.fromCodePoint(+dec) : hex ? String.fromCodePoint(parseInt(hex, 16))
    : { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[name.toLowerCase()]);
export const xmlEscape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A clip's root attributes, as written.
export function rootAttributes(svg) {
  const root = svg.match(/<svg\b([^>]*)>/);
  if (!root) throw new Error("not an <svg>");
  return Object.fromEntries([...root[1].matchAll(ATTR)].map((m) => [m[1], m[2]]));
}

// One clip's row from its markup. `parts` is the inline markup cut at its
// labels: markup, label, markup, label, … markup (the labels unescaped), so
// clipMarkup can put each one's translation in its place.
export function parseClip(id, svg) {
  const attrs = rootAttributes(svg);
  const [, , width, height] = String(attrs.viewBox || "0 0 320 200").trim().split(/[\s,]+/).map(Number);
  const markup = svg
    .replace(/<!--[\s\S]*?-->/g, "")
    // The box carries the description (role="img"); the inner root, none.
    .replace(/(<svg\b[^>]*?)\s+aria-label="[^"]*"/, "$1")
    .replace(/>\s+</g, "><")
    .trim();
  const parts = [];
  const labels = [];
  let at = 0;
  for (const m of markup.matchAll(/(<text\b([^>]*)>)([^<]*)(<\/text>)/g)) {
    const cls = (m[2].match(/\bclass="([^"]*)"/)?.[1] || "").split(/\s+/);
    if (!cls.some((c) => LABEL_CLASSES.includes(c))) continue;
    const start = m.index + m[1].length;
    parts.push(markup.slice(at, start));
    const text = xmlUnescape(m[3]);
    parts.push(text);
    labels.push(text);
    at = start + m[3].length;
  }
  parts.push(markup.slice(at));
  return {
    id,
    svg: markup,
    parts,
    width,
    height,
    ratio: width && height ? width / height : 1.6,
    len: Number(attrs["data-len"]) || 4.8,
    beats: String(attrs["data-beats"] || "").trim().split(/\s+/).filter(Boolean).map(Number),
    alt: xmlUnescape(attrs["aria-label"] || ""),
    labels,
  };
}

// The clip's markup as it is inlined, each label in `translate`'s words.
export const clipMarkup = (clip, translate) => clip.parts.map((part, i) => (i % 2 ? xmlEscape(translate(part)) : part)).join("");

// The motion classes' spans in seconds, as clips.css computes them (its
// test holds the two together): m-move's from its distance, m-type's from
// its --m-dur, m-draw's beside m-quick at a glide's pace.
export const MOTION_SPANS = { "m-appear": 0.45, "m-light": 0.45, "m-leave": 0.4, "m-dim": 0.45, "m-blink": 0.9, "m-draw": 1,
  "m-press": 0.52, "m-fold": 0.48, "m-pop": 0.45, "m-pulse": 0.6, "m-grow-x": 0.6, "m-grow-y": 0.6, "m-focus": 0.7, "m-type": null, "m-move": null };
export function motionSpan(classes, decls) {
  if (classes.includes("m-move")) return Math.min(0.9, Math.max(0.38, 0.3 + Math.hypot(decls["--m-dx"] || 0, decls["--m-dy"] || 0) * 0.0028));
  if (classes.includes("m-type")) return decls["--m-dur"] ?? 1;
  if (classes.includes("m-draw") && classes.includes("m-quick")) return 0.5;
  const motion = classes.find((c) => MOTION_SPANS[c] != null);
  return motion ? MOTION_SPANS[motion] : null;
}

// ---- the grammar's markup rules -------------------------------------------
// What a clip and a clip part (tools/clip-parts/) may hold, element by
// element. The classes themselves are clips.css's, which the caller reads.

const SHAPES = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text"]);
const ATTRS = new Set(["xmlns", "viewBox", "focusable", "class", "style", "d", "pathLength", "transform",
  "x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "x1", "y1", "x2", "y2", "points"]);
export const TEXT_CLASSES = [...LABEL_CLASSES, "m-code"];
const MOTIONS = Object.keys(MOTION_SPANS);
// Each motion number and the one class it belongs to.
export const MOTION_DATA = { "--m-at": null, "--m-dx": "m-move", "--m-dy": "m-move", "--m-z": "m-focus", "--m-ox": "m-focus",
  "--m-oy": "m-focus", "--m-dur": "m-type" };
const OWNS_TRANSFORM = ["m-appear", "m-move", "m-press", "m-fold", "m-pop", "m-pulse", "m-grow-x", "m-grow-y", "m-focus"];

// Every element under the root, in document order: its tag, attributes,
// classes, the motion numbers of its inline style (the well-formed ones),
// the text right after its opening tag, and how a fault names it.
export function elementsOf(svg) {
  const out = [];
  for (const m of svg.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<([a-zA-Z][\w:-]*)\b([^>]*?)(\/?)>([^<]*)/g)) {
    const [, name, attrText, , text] = m;
    if (name === "svg") continue;
    const attrs = Object.fromEntries([...attrText.matchAll(ATTR)].map((a) => [a[1], a[2]]));
    const classes = (attrs.class || "").split(/\s+/).filter(Boolean);
    const style = (attrs.style || "").split(";").map((d) => d.trim()).filter(Boolean);
    const decls = {};
    for (const d of style) {
      const num = d.match(/^(--m-[\w-]+):\s*(-?\d*\.?\d+)$/);
      if (num) decls[num[1]] = +num[2];
    }
    out.push({ name, attrs, classes, style, decls, text, where: `<${name}${attrs.class ? ` class="${attrs.class}"` : ""}>` });
  }
  return out;
}

// Every timed element of a clip, in document order: its tag, classes,
// motion numbers, start and end (seconds).
export const timedElements = (svg) => elementsOf(svg).filter((el) => "--m-at" in el.decls).map(({ name, classes, decls }) => {
  const span = motionSpan(classes, decls);
  return { tag: name, classes, decls, at: decls["--m-at"], end: decls["--m-at"] + (span ?? 0) };
});

// The faults of the elements of `svg` against the grammar, as sentences:
// `grammar` the class names clips.css styles, `pointer` the scene's
// POINTER_PATH (guide/scene.js), which an m-pointer draws.
export function elementFaults(svg, { grammar, pointer }) {
  const faults = [];
  for (const { name, attrs, classes, style, decls, text, where } of elementsOf(svg)) {
    const fail = (msg) => faults.push(`${where}${msg}`);
    if (!SHAPES.has(name)) fail(" is not a shape");
    for (const a of Object.keys(attrs)) if (!ATTRS.has(a)) fail(`: ${a}= (paint, ids and handlers stay out; the classes carry the look)`);
    for (const c of classes) if (!grammar.has(c)) fail(`: no .clip .${c} rule in clips.css`);
    const texts = classes.filter((c) => TEXT_CLASSES.includes(c));
    if (name === "text" ? texts.length !== 1 || !text.trim() : texts.length) fail(`: a <text> takes one of ${TEXT_CLASSES.join(", ")}, and only a <text>`);
    for (const d of style) {
      const num = d.match(/^(--m-[\w-]+):/);
      if (!num || !(num[1] in MOTION_DATA) || !(num[1] in decls)) fail(`: inline style "${d}" (only ${Object.keys(MOTION_DATA).join(", ")}, as numbers)`);
    }
    const motions = classes.filter((c) => MOTIONS.includes(c));
    if (motions.length > 1) fail(`: one motion class per element (${motions.join(", ")}); nest them`);
    // custom properties inherit: a motion without its own would take a parent's
    if (motions.length && !("--m-at" in decls)) fail(`: ${motions[0]} needs its own --m-at`);
    if (!motions.length && Object.keys(decls).length) fail(": motion data with no motion class");
    for (const [k, owner] of Object.entries(MOTION_DATA)) if (owner && k in decls && !classes.includes(owner)) fail(`: ${k} goes on an ${owner}`);
    for (const c of OWNS_TRANSFORM) if (classes.includes(c) && attrs.transform) fail(`: ${c} owns the transform; move it to a parent <g>`);
    if (classes.includes("m-draw") && attrs.pathLength !== "1") fail(': m-draw needs pathLength="1"');
    if (classes.includes("m-ripple") && !classes.includes("m-press")) fail(": m-ripple is a press's ring; give it m-press");
    // the clip's hand is the scene's: the same pointer
    if (classes.includes("m-pointer") && (name !== "path" || attrs.d !== pointer)) fail(": m-pointer is a <path> of scene.js's POINTER_PATH");
  }
  return faults;
}
