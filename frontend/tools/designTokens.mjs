// Counts the raw design values left in the stylesheets — the ones that
// should come from tokens.css (docs/dev/ui-design.md, "Tokens") — for the
// ratchet in tests/designTokens.test.mjs.
//
//   node tools/designTokens.mjs              # totals per kind and per file
//   node tools/designTokens.mjs --list z     # every offender of one kind (color, size, radius, shadow, z, duration, easing, family, space)
//   node tools/designTokens.mjs --list space settings/   # … in the files under one path of src/
//   node tools/designTokens.mjs --baseline   # rewrite tests/design-baseline.json
//
// What counts, per declaration, in every .css under src/ except tokens.css:
//   color     a colour literal (#hex, rgb(), hsl()) — colours are theme tokens
//             (a mask's gradient is alpha, not colour)
//   size      a font size in px/pt/rem that isn't a var(--fs-*) (em, %, inherit are fine)
//   radius    a corner radius over 2 px that isn't a var(--radius-*) (0, % and
//             a 1-2 px hairline bar are fine)
//   shadow    an elevation shadow (a blur, not inset) that isn't a var(--shadow-*);
//             rings (0 0 0 Npx) and inset bars are borders, not depth
//   z         a z-index above 9 that isn't a var(--z-*); 1-9 orders siblings in one component
//   duration  a transition/animation time under 500 ms that isn't a var(--dur-*);
//             loops and attention effects of half a second or more keep their own period
//   easing    a transition/animation timing function that isn't a var(--ease-*):
//             a bezier, steps() or any keyword; a colour or opacity fade leaves it
//             out (the default ease). A loop of half a second or more keeps its own
//   family    a font family that isn't var(--font-sans), var(--font-mono) or
//             inherit, in font-family or the font shorthand
//   space     a px or rem length over 2 px anywhere in a spacing value
//             (inside calc()/min()/max() too, and in a var()'s fallback):
//             padding, margin, gap and every longhand, logical ones
//             included; inset, its longhands and top/right/bottom/left;
//             scroll-padding*, scroll-margin*; and a custom property named
//             for a space (…pad…, …gap…, …inset…, …indent…, …gutter…,
//             …rule-at…). 0, auto, %, em, ch, cq*, a calc() of tokens and a
//             1-2 px hairline or nudge are fine; grid tracks, widths and
//             heights are measures, not spaces, and @keyframes travel is
//             motion. The files under settings/ hold none at all (SPACE_ZERO).
//
// A justified raw value carries a comment: `ds-allow: why` in a comment on
// the declaration's line exempts that line, and `ds-allow-start: why` …
// `ds-allow-end` in comments exempts every line between (a highlight
// palette, the collaborator colours, a decorative drawing).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(FRONTEND, "src");
export const BASELINE = path.join(FRONTEND, "tests", "design-baseline.json");
export const KINDS = ["color", "size", "radius", "shadow", "z", "duration", "easing", "family", "space"];
// The stylesheets on the layout grid with no baseline: a raw space in one
// fails at once, and --baseline never records one (docs/dev/ui-design.md,
// "Grid and alignment").
export const SPACE_ZERO = "settings/";
const TOKENS = path.join("shared", "styles", "tokens.css");

// Every stylesheet under `dir` (src/ by default, or a copy of it), tokens.css aside.
export function cssFiles(dir = SRC) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".css") && path.relative(dir, p) !== TOKENS) out.push(p);
    }
  })(dir);
  return out.sort();
}

// Declarations with their line, and whether an allow comment covers them.
// Each also carries its rule's `selector`, the preludes of the at-rules
// around it (`media`, outermost first) and a `rule` number shared by the
// declarations of one block (tools/uiConventions.mjs reads those).
export function declarations(css) {
  const lines = css.split(/\r?\n/);
  const allowed = new Set();
  let inBlock = false;
  lines.forEach((line, i) => {
    if (/\bds-allow-start\b/.test(line)) inBlock = true;
    if (inBlock || /\bds-allow:/.test(line)) allowed.add(i + 1);
    if (/\bds-allow-end\b/.test(line)) inBlock = false;
  });
  // Blank out comments, keeping line breaks so offsets map to lines.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const lineAt = (i) => (text.slice(0, i).match(/\n/g) || []).length + 1;
  const out = [], open = [];
  let start = 0, rules = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") { open.push({ prelude: text.slice(start, i).trim().replace(/\s+/g, " "), rule: rules++ }); start = i + 1; continue; }
    if (ch !== ";" && ch !== "}") continue;
    const d = text.slice(start, i);
    const m = open.length > 0 && d.match(/^(\s*)([-\w]+)\s*:\s*([\s\S]+?)\s*$/);
    if (m) {
      const at = lineAt(start + m[1].length), block = open[open.length - 1];
      out.push({
        prop: m[2].toLowerCase(), value: m[3].replace(/\s+/g, " "), line: at, allowed: allowed.has(at),
        selector: block.prelude, media: open.slice(0, -1).map((o) => o.prelude).filter((p) => p.startsWith("@")), rule: block.rule,
      });
    }
    if (ch === "}") open.pop();
    start = i + 1;
  }
  return out;
}

const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/gi;
// A font family a component may name: one of the two stacks, or its parent's.
const FAMILY = /^(?:var\(--font-(?:sans|mono)\)|inherit)$/;
// A timing function written out: a function, or a keyword standing alone
// (not part of an animation's name).
const EASING = /\b(?:cubic-bezier|steps|linear)\(|(?<![\w-])(?:ease(?:-in|-out|-in-out)?|linear|step-start|step-end)(?![\w-])/g;
// The times in a transition or animation value, in ms.
const times = (value) => [...value.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)].map(([, num, unit]) => (unit === "s" ? +num * 1000 : +num));
const splitTop = (s) => {
  const parts = []; let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && !depth) { parts.push(cur); cur = ""; } else cur += ch;
  }
  return parts.concat(cur).map((p) => p.trim()).filter(Boolean);
};
// A spacing property, physical or logical, and a custom property named for one.
const SPACE_PROP = /^(?:(?:padding|margin|scroll-padding|scroll-margin)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|(?:grid-)?(?:row-|column-)?gap|inset(?:-(?:inline|block)(?:-(?:start|end))?)?|top|right|bottom|left)$/;
const SPACE_VAR = /^--[\w-]*(?:pad|gap|inset|indent|gutter|rule-at)/;
// The px and rem lengths over 2 px in a value, in px (a rem is 16 px, as
// the ratchet reads it). Only a var()'s reference is dropped, so its
// fallback still counts.
export const rawSpaces = (value) => [...value.replace(/var\(\s*--[\w-]+/g, " ").matchAll(/(?<![\w.])-?(\d*\.?\d+)(px|rem)\b/g)]
  .map(([, n, unit]) => +n * (unit === "rem" ? 16 : 1)).filter((px) => px > 2);

// The kinds of raw value one declaration holds (a kind may count twice).
export function offences({ prop, value, media = [] }) {
  const hits = [];
  if (!/mask/.test(prop)) for (const _ of value.matchAll(COLOR)) hits.push("color");
  if (prop === "font-size" || prop === "font") {
    // the font shorthand's "/ line-height" is not a size
    const v = value.replace(/\/\s*[^\s]+/g, "").replace(/var\(--fs-[\w-]+\)/g, "");
    if (/(^|[\s(])[\d.]+(px|pt|rem)\b/.test(v)) hits.push("size");
  }
  if (/^border(-(top|bottom)-(left|right))?-radius$/.test(prop)) {
    const v = value.replace(/var\(--radius-[\w-]+\)/g, "");
    if ([...v.matchAll(/(?:^|[\s(])([\d.]+)px\b/g)].some(([, n]) => +n > 2)) hits.push("radius");
  }
  if (prop === "box-shadow" && !/^(none|inherit|initial|unset)$/.test(value)) {
    for (const s of splitTop(value)) {
      if (/var\(--shadow-/.test(s) || /\binset\b/.test(s)) continue;
      const lengths = s.replace(/\b(?:rgba?|hsla?|color-mix|var)\([^)]*\)+/g, " ").match(/-?[\d.]+(px)?\b/g) || [];
      if (lengths.length >= 3 && parseFloat(lengths[2]) > 0) hits.push("shadow");
    }
  }
  if (prop === "z-index") {
    const n = Number(value);
    if (Number.isFinite(n) && n > 9) hits.push("z");
  }
  if (/^(transition|animation)(-duration)?$/.test(prop)) {
    for (const ms of times(value)) if (ms > 0 && ms < 500) hits.push("duration");
  }
  if (/^(transition|animation)(-timing-function)?$/.test(prop)) {
    // per transition or animation of the list: a loop keeps its own easing
    for (const item of splitTop(value)) {
      if (times(item).some((ms) => ms >= 500)) continue;
      for (const _ of item.replace(/var\(--[\w-]+\)/g, " ").matchAll(EASING)) hits.push("easing");
    }
  }
  if (prop === "font-family" && !FAMILY.test(value.replace(/\s*!important$/, ""))) hits.push("family");
  if (prop === "font") {
    // the family is what follows the size and its "/ line-height"
    const m = value.replace(/\s*!important$/, "").match(/(?:^|\s)(?:[\d.]+(?:px|pt|rem|em|%)|var\(--fs-[\w-]+\)|(?:x{1,2}-)?(?:small|large)|medium|smaller|larger)(?:\s*\/\s*\S+)?\s+(.+)$/);
    if (m && !FAMILY.test(m[1].trim())) hits.push("family");
  }
  // once per declaration, as size and radius
  if ((SPACE_PROP.test(prop) || SPACE_VAR.test(prop)) && !media.some((m) => /^@(?:-\w+-)?keyframes\b/.test(m)) && rawSpaces(value).length) hits.push("space");
  return hits;
}

// { file: { kind: [ "line: prop: value", … ] } } over every stylesheet, the
// files named from `root` (src/, or a copy of it).
export function scan(files = cssFiles(), root = SRC) {
  const found = {};
  for (const f of files) {
    const rel = path.relative(root, f).split(path.sep).join("/");
    for (const d of declarations(fs.readFileSync(f, "utf8"))) {
      if (d.allowed) continue;
      for (const kind of offences(d)) {
        ((found[rel] ||= {})[kind] ||= []).push(`${d.line}: ${d.prop}: ${d.value}`);
      }
    }
  }
  return found;
}

// Counts per file and kind, the shape of the baseline.
export function counts(found = scan()) {
  const out = {};
  for (const [file, kinds] of Object.entries(found).sort()) {
    out[file] = Object.fromEntries(KINDS.filter((k) => kinds[k]).map((k) => [k, kinds[k].length]));
  }
  return out;
}

export const totals = (c) => Object.fromEntries(KINDS.map((k) => [k, Object.values(c).reduce((n, f) => n + (f[k] || 0), 0)]));

// What the baseline may record: the counts, less any space under SPACE_ZERO.
export function baselineOf(c) {
  const out = {};
  for (const [file, kinds] of Object.entries(c)) {
    const keep = Object.fromEntries(Object.entries(kinds).filter(([k]) => !(k === "space" && file.startsWith(SPACE_ZERO))));
    if (Object.keys(keep).length) out[file] = keep;
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const found = scan();
  const c = counts(found);
  if (args[0] === "--baseline") {
    const b = baselineOf(c);
    fs.writeFileSync(BASELINE, JSON.stringify(b, null, 2) + "\n");
    console.log(`wrote ${path.relative(FRONTEND, BASELINE)}`, totals(b));
  } else if (args[0] === "--list") {
    const [, kind, under = ""] = args;
    for (const [file, kinds] of Object.entries(found)) {
      if (!file.startsWith(under)) continue;
      for (const [k, list] of Object.entries(kinds)) {
        if (!kind || k === kind) for (const x of list) console.log(`${file}:${x}  [${k}]`);
      }
    }
  } else {
    console.log(totals(c));
    for (const [file, kinds] of Object.entries(c)) console.log(`  ${file}`, kinds);
  }
}
