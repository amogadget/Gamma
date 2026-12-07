// The docs copies of the clips (docs/dev/help.md, "Docs copies"): each
// help/clips/<id>.svg as a self-contained picture that plays inside an
// <img> on GitHub and gammapdf.com, where the app's stylesheets and themes
// are not there.
//
//   node tools/helpClips.mjs           # (npm run help-clips) write docs/user_guide/clips/<id>.svg
//   node tools/helpClips.mjs --check   # report the stale ones, exit 1 if any
//   node tools/helpClips.mjs --only help.md [--check]   # docs/user_guide/help.md alone
//
// It also writes docs/user_guide/help.md, the Help topics as one page for
// GitHub and gammapdf.com/docs/help/ (helpMd below).
//
// A copy is the clip's shapes, unchanged, under:
// - a root with the viewBox and twice its size as width and height (an
//   intrinsic size, so the page does not shift), role="img" and a <title>,
//   the English alt (the docs are English; so are the labels);
// - one <style><![CDATA[…]]> (GitHub strips nothing inside the file, and
//   CDATA keeps @property's "<number>" from breaking the XML): help/clips.css
//   with its .clip scope taken off, the Gamma Light tokens it reads resolved
//   to literal colours on the root, Gamma Dark's under prefers-color-scheme:
//   dark, every color-mix() of a rule resolved per theme too (an engine
//   without color-mix() still paints), and the finished picture under
//   prefers-reduced-motion;
// - the clock (m-loop) on the root, three loops ending before the fade, then
//   the finished picture at rest. An <img> has no pause control, so this
//   does not meet WCAG 2.2.2 (a clip of 4 to 12 s moves for about 12 to
//   36 s): it only bounds the motion, and reduced motion shows the still;
// - a background box (the app's .clip box: --bg-page, --border-subtle),
//   then the clip in a <g> that takes the loop's fade (--m-o), so the box
//   stays put while the picture dips at a restart.
// LF, deterministic. tests/helpClips.test.mjs fails while a committed copy
// differs from what this writes: a change to a clip, to clips.css or to
// tokens.css needs `npm run help-clips` in frontend/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseColor, resolveTheme } from "./themes.mjs";
import { parseClip, rootAttributes, xmlEscape } from "../src/help/clipFormat.js";
import { chordLabel } from "../src/shared/lib/hotkeys.js";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLIPS_DIR = path.join(FRONTEND, "src", "help", "clips");
export const CLIPS_CSS = path.join(FRONTEND, "src", "help", "clips.css");
export const DOCS_CLIPS = path.join(FRONTEND, "..", "docs", "user_guide", "clips");
export const HELP_MD = path.join(FRONTEND, "..", "docs", "user_guide", "help.md");
const USER_GUIDE = path.join(FRONTEND, "..", "docs", "user_guide", "user_guide.md");
const LIGHT = "gamma-light", DARK = "gamma-dark";
// The loops a copy plays before it rests: as the app's `part` mode.
const LOOPS = 2.96;

export const clipIds = () => fs.readdirSync(CLIPS_DIR).filter((n) => n.endsWith(".svg")).map((n) => n.slice(0, -4)).sort();

const hex2 = (n) => Math.round(n).toString(16).padStart(2, "0");
// A resolved colour as CSS: #rrggbb, or rgba() when translucent.
const colour = ([r, g, b, a]) => (a >= 1 ? `#${hex2(r)}${hex2(g)}${hex2(b)}`
  : `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${+a.toFixed(3)})`);

// clips.css as a docs copy reads it: no comments, no .clip scope, each
// color-mix() named (--m-mix-N) so the themes can give it a literal.
function grammar(css) {
  const mixes = [];
  let rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\.clip /g, "");
  // color-mix( … ) with its nested parentheses
  for (let i = rules.indexOf("color-mix("); i >= 0; i = rules.indexOf("color-mix(", i)) {
    let depth = 0, j = i + "color-mix".length;
    for (; j < rules.length; j++) { if (rules[j] === "(") depth++; if (rules[j] === ")" && !--depth) break; }
    const expr = rules.slice(i, j + 1);
    let n = mixes.indexOf(expr);
    if (n < 0) n = mixes.push(expr) - 1;
    rules = `${rules.slice(0, i)}var(--m-mix-${n})${rules.slice(j + 1)}`;
  }
  rules = rules.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()).join("\n");
  const tokens = [...new Set([...rules.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))]
    .filter((t) => !t.startsWith("--m-")).sort();
  return { rules, mixes, tokens };
}

// One theme's declarations for the root: the tokens the grammar reads (the
// box's too) and its color-mix()es, resolved.
function themeDecls(theme, { mixes, tokens }, tokensCss) {
  const { values, colors } = resolveTheme(theme, tokensCss);
  const one = (name) => {
    if (colors[name]) return colour(colors[name]);
    if (values[name] == null) throw new Error(`${theme}: ${name} does not resolve`);
    return values[name];
  };
  const decls = [...new Set([...tokens, "--bg-page", "--border-subtle"])].sort().map((t) => `${t}: ${one(t)};`);
  mixes.forEach((expr, n) => {
    const literal = expr.replace(/var\((--[\w-]+)\)/g, (_, name) => {
      if (!colors[name]) throw new Error(`${theme}: ${name} in ${expr} is not a colour`);
      return colour(colors[name]);
    });
    const c = parseColor(literal);
    if (!c) throw new Error(`${theme}: cannot resolve ${literal}`);
    decls.push(`--m-mix-${n}: ${colour(c)};`);
  });
  return decls.join(" ");
}

// The docs copy of one clip.
export function docsCopy(id, { svg = fs.readFileSync(path.join(CLIPS_DIR, `${id}.svg`), "utf8"),
  css = fs.readFileSync(CLIPS_CSS, "utf8"), tokensCss } = {}) {
  svg = svg.replace(/\r\n/g, "\n");
  const { viewBox } = rootAttributes(svg);
  const { width: w, height: h, len, alt } = parseClip(id, svg);
  const g = grammar(css);
  const body = svg.replace(/^[\s\S]*?<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<!--[\s\S]*?-->/g, "")
    .split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()).map((l) => `  ${l.replace(/^ {2}/, "")}`).join("\n");
  const style = [
    `svg { ${themeDecls(LIGHT, g, tokensCss)} --m-len: ${len}; animation: m-loop ${len}s linear ${LOOPS}; }`,
    `@media (prefers-color-scheme: dark) { svg { ${themeDecls(DARK, g, tokensCss)} } }`,
    "@media (prefers-reduced-motion: reduce) { svg { animation: none; } }",
    ".m-box { fill: var(--bg-page); stroke: var(--border-subtle); stroke-width: 1; }",
    ".m-fade { opacity: var(--m-o); }",
    g.rules,
  ].join("\n");
  if (/color-mix\(/.test(style)) throw new Error(`${id}: a color-mix() is left`);
  if (style.includes("]]>")) throw new Error(`${id}: the style cannot sit in CDATA`);
  const title = xmlEscape(alt || id);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${w * 2}" height="${h * 2}" role="img">
<!-- Generated from frontend/src/help/clips/${id}.svg by npm run help-clips. Edit the source. -->
<title>${title}</title>
<style><![CDATA[
${style}
]]></style>
<rect class="m-box" x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="8" />
<g class="m-fade">
${body}
</g>
</svg>
`;
}

// ---- docs/user_guide/help.md ------------------------------------------

// The user guide's headings by GitHub's slug (as tools/check_doc_links.mjs
// and sites/build.mjs make them), each with its text.
export function guideHeadings(md) {
  const used = new Map(), out = new Map();
  let fence = false;
  for (const line of md.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (!m) continue;
    const base = m[1].trim().toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    out.set(n ? `${base}-${n}` : base, m[1].trim());
  }
  return out;
}

// A topic's copy as Markdown: **bold**, *italic* and `code` already are;
// a {key:…} (guide/keys.js KEY_TOKEN) becomes the chord as Windows and
// Linux write it (never the Mac's, whatever machine runs this, so the page
// is deterministic).
function copyMd(text, { resolveKey, keyToken }) {
  return String(text).replace(new RegExp(keyToken.source, "g"), (token, name) => {
    const key = resolveKey(name);
    if (!key) throw new Error(`help.md: ${token} names no command or key`);
    return key.chord ? `<kbd>${xmlEscape(chordLabel(key.chord, false))}</kbd>` : key.text;
  });
}
const attr = (s) => xmlEscape(s).replace(/"/g, "&quot;");

// The page: an intro, Start here, then each group of Help's home with its
// topics in Help's order. A topic shows the first of its parts' clips that
// exists (as its docs copy beside the page), its summary, each part's steps
// and a link to its section of the user guide. English, LF, deterministic.
export function helpMd({ topics, groups, startTopic, resolveKey, keyToken, clips = clipIds(),
  guide = fs.readFileSync(USER_GUIDE, "utf8") }) {
  const headings = guideHeadings(guide);
  const has = new Set(clips);
  const keys = { resolveKey, keyToken };
  const lines = [
    "<!-- Generated from frontend/src/help/topics.js by npm run help-clips. Edit the topics. -->",
    "",
    "# Help",
    "",
    "Short animated guides to everything in Gamma: the topics of the app's Help panel, which F1 opens "
      + "(Ctrl+Shift+/, or ⌘⇧? on a Mac; also **Help** in the account menu). Each shows one idea in a clip "
      + "and a few steps, and links to the [user guide](user_guide.md) section that explains it in full.",
  ];
  const topic = (t) => {
    lines.push("", `### ${t.title}`, "");
    const lead = t.parts.map((p) => p.clip).find((id) => has.has(id));
    if (lead) {
      const { width: w, height: h, alt } = parseClip(lead, fs.readFileSync(path.join(CLIPS_DIR, `${lead}.svg`), "utf8"));
      lines.push(`<img alt="${attr(alt)}" src="clips/${lead}.svg" width="480" height="${Math.round((480 * h) / w)}">`, "");
    }
    lines.push(copyMd(t.summary, keys));
    const parts = t.parts.filter((p) => p.steps?.length);
    for (const p of parts) {
      lines.push("");
      if (parts.length > 1) lines.push(`**${copyMd(p.title, keys)}**`, "");
      p.steps.forEach((step, i) => lines.push(`${i + 1}. ${copyMd(step.text, keys)}`));
    }
    if (t.guide) lines.push("", `More: [${headings.get(t.guide) ?? t.guide}](user_guide.md#${t.guide})`);
  };
  const first = topics.find((t) => t.id === startTopic);
  if (first) {
    lines.push("", "## Start here");
    topic(first);
  }
  for (const g of groups) {
    const list = topics.filter((t) => t.group === g.id && t !== first);
    if (!list.length) continue;
    lines.push("", `## ${g.label}`);
    list.forEach(topic);
  }
  return `${lines.join("\n")}\n`;
}

// help.md from the topics as they are. The topics import the app's i18n
// (React) and keys.js the command catalog, so they load only when the page
// is wanted, never for a clip's docs copy.
export async function helpPage(options = {}) {
  const [{ TOPICS, GROUPS, START_TOPIC }, { KEY_TOKEN, resolveKey }] = await Promise.all([
    import("../src/help/topics.js"), import("../src/guide/keys.js")]);
  return helpMd({ topics: TOPICS, groups: GROUPS, startTopic: START_TOPIC, resolveKey, keyToken: KEY_TOKEN, ...options });
}

// ---- the files ----------------------------------------------------------

// Every file the generator owns, { absolute path: content }: the docs
// copies and help.md. `only: "help.md"` is that file alone.
export async function outputs({ only } = {}) {
  if (only && only !== "help.md") throw new Error(`--only ${only}: only help.md is written alone`);
  const out = { [HELP_MD]: await helpPage() };
  if (!only) {
    const css = fs.readFileSync(CLIPS_CSS, "utf8");
    for (const id of clipIds()) out[path.join(DOCS_CLIPS, `${id}.svg`)] = docsCopy(id, { css });
  }
  return out;
}

// A file that differs from what would be written (CRLF-normalised: a
// checkout may turn LF into CRLF), or a docs copy left with no source
// (looked for only when `out` holds the copies).
export function stale(out) {
  const bad = Object.entries(out).filter(([file, text]) => !fs.existsSync(file) || fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") !== text)
    .map(([file]) => file);
  const copies = Object.keys(out).some((f) => path.dirname(f) === DOCS_CLIPS);
  const orphans = copies && fs.existsSync(DOCS_CLIPS)
    ? fs.readdirSync(DOCS_CLIPS).map((n) => path.join(DOCS_CLIPS, n)).filter((f) => !(f in out)) : [];
  return { bad, orphans };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1] : undefined;
  const out = await outputs({ only });
  const rel = (f) => path.relative(path.join(FRONTEND, ".."), f).split(path.sep).join("/");
  const what = only ? rel(HELP_MD) : "docs files";
  if (argv.includes("--check")) {
    const { bad, orphans } = stale(out);
    for (const f of bad) console.log(`stale: ${rel(f)}`);
    for (const f of orphans) console.log(`no source: ${rel(f)}`);
    if (bad.length || orphans.length) { console.log("run npm run help-clips in frontend/"); process.exit(1); }
    console.log(`${Object.keys(out).length} ${what} fresh`);
  } else {
    if (!only) fs.mkdirSync(DOCS_CLIPS, { recursive: true });
    const { orphans } = stale(out);
    for (const f of orphans) { fs.rmSync(f); console.log(`removed ${rel(f)}`); }
    let n = 0;
    for (const [file, text] of Object.entries(out)) {
      if (fs.existsSync(file) && fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") === text) continue;
      fs.writeFileSync(file, text);
      n++;
    }
    console.log(`${n} of ${Object.keys(out).length} ${what} written`);
  }
}
