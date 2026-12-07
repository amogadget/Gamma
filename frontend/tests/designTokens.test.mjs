// The design-token ratchet (docs/dev/ui-design.md, "Tokens"): the raw
// colours, font sizes, corner radii, shadows, layers, durations, easings,
// font families and spaces left in the stylesheets may only go down, and the
// Settings stylesheets hold no raw space at all ("Grid and alignment").
// tools/designTokens.mjs counts them; tests/design-baseline.json records the
// counts per file.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BASELINE, KINDS, SPACE_ZERO, counts, cssFiles, declarations, offences, scan } from "../tools/designTokens.mjs";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(FRONTEND, p), "utf8");
// A file's offenders of one kind, at most 20 of them, then where the rest are.
const LISTED = 20;
const listed = (file, kind, lines) => `${lines.slice(0, LISTED).map((l) => `    ${file}:${l}`).join("\n")}${
  lines.length > LISTED ? `\n    … and ${lines.length - LISTED} more: node tools/designTokens.mjs --list ${kind} ${file}` : ""}`;

test("the scanner tells raw values from tokens", () => {
  const kinds = (prop, value) => offences({ prop, value });
  assert.deepEqual(kinds("color", "#d9822b"), ["color"]);
  assert.deepEqual(kinds("color", "var(--text-muted)"), []);
  assert.deepEqual(kinds("mask-image", "linear-gradient(#000 70%, transparent)"), [], "a mask is alpha");
  assert.deepEqual(kinds("font-size", "var(--fs-sm)"), []);
  assert.deepEqual(kinds("font-size", "calc(var(--fs-md) * var(--text-scale, 1))"), []);
  assert.deepEqual(kinds("font-size", "0.9em"), []);
  assert.deepEqual(kinds("font-size", "calc(13px * var(--ui-font-scale, 1))"), ["size"]);
  assert.deepEqual(kinds("font", "500 var(--fs-2xs) / 18px var(--font-mono)"), [], "the shorthand's line height is not a size");
  assert.deepEqual(kinds("border-radius", "var(--radius-md) var(--radius-md) 0 0"), []);
  assert.deepEqual(kinds("border-radius", "50%"), []);
  assert.deepEqual(kinds("border-radius", "2px"), [], "a hairline bar");
  assert.deepEqual(kinds("border-radius", "10px"), ["radius"]);
  assert.deepEqual(kinds("box-shadow", "var(--shadow-2)"), []);
  assert.deepEqual(kinds("box-shadow", "0 0 0 3px var(--accent-bg)"), [], "a ring is a border");
  assert.deepEqual(kinds("box-shadow", "inset 3px 0 0 var(--accent)"), [], "an inset bar is a border");
  assert.deepEqual(kinds("box-shadow", "0 2px 8px rgba(0, 0, 0, 0.1)"), ["color", "shadow"]);
  assert.deepEqual(kinds("z-index", "var(--z-popover)"), []);
  assert.deepEqual(kinds("z-index", "4"), [], "1-9 orders siblings in one component");
  assert.deepEqual(kinds("z-index", "1100"), ["z"]);
  assert.deepEqual(kinds("transition", "opacity var(--dur-fast)"), [], "a fade leaves its easing out");
  assert.deepEqual(kinds("transition", "opacity 0.12s"), ["duration"]);
  assert.deepEqual(kinds("transition", "opacity var(--dur-fast) ease"), ["easing"]);
  assert.deepEqual(kinds("transition", "transform var(--dur-slow) var(--ease-out), opacity var(--dur-slow)"), []);
  assert.deepEqual(kinds("transition", "transform var(--dur-base) cubic-bezier(0.2, 0, 0, 1)"), ["easing"]);
  assert.deepEqual(kinds("animation", "tabIn var(--dur-base) ease-out"), ["easing"]);
  assert.deepEqual(kinds("animation", "easeIn var(--dur-base) var(--ease-out)"), [], "a name is not an easing");
  assert.deepEqual(kinds("animation", "pillSpin 0.9s linear infinite"), [], "a loop keeps its period and easing");
  assert.deepEqual(kinds("transition", "transform 520ms cubic-bezier(0.2, 0, 0, 1), opacity var(--dur-base) ease"), ["easing"], "per item of the list");
  assert.deepEqual(kinds("font-family", "var(--font-mono)"), []);
  assert.deepEqual(kinds("font-family", "inherit"), []);
  assert.deepEqual(kinds("font-family", "Georgia, serif"), ["family"]);
  assert.deepEqual(kinds("font-family", "var(--font-sans), \"Segoe UI Symbol\""), ["family"], "a fallback behind a stack is a family of its own");
  assert.deepEqual(kinds("font", "inherit"), []);
  assert.deepEqual(kinds("font", "600 var(--fs-2xs) var(--font-sans)"), []);
  assert.deepEqual(kinds("font", "12px Georgia, serif"), ["size", "family"]);
});

// The `space` kind: what a padding, margin, gap or inset may hold.
test("the scanner tells raw spacing from the grid", () => {
  const kinds = (prop, value, media) => offences({ prop, value, media });
  assert.deepEqual(kinds("padding", "8px 12px"), ["space"], "once per declaration");
  assert.deepEqual(kinds("padding", "var(--space-4) var(--layout-inset)"), []);
  assert.deepEqual(kinds("margin", "0 auto"), []);
  assert.deepEqual(kinds("padding-inline-start", "14px"), ["space"], "a logical longhand");
  assert.deepEqual(kinds("margin-block-end", "6px"), ["space"]);
  assert.deepEqual(kinds("inset-inline-end", "10px"), ["space"]);
  assert.deepEqual(kinds("scroll-margin-top", "24px"), ["space"]);
  assert.deepEqual(kinds("column-gap", "11px"), ["space"]);
  assert.deepEqual(kinds("padding-inline", "0.75rem"), ["space"], "a rem is a length too");
  assert.deepEqual(kinds("padding-inline", "0.1rem"), [], "1.6 px is a hairline");
  assert.deepEqual(kinds("margin-inline-start", "calc(var(--layout-text) + 39px)"), ["space"], "inside calc()");
  assert.deepEqual(kinds("gap", "min(12px, 2vw)"), ["space"], "inside min()");
  assert.deepEqual(kinds("padding-top", "max(var(--space-4), env(safe-area-inset-top))"), []);
  assert.deepEqual(kinds("padding", "var(--set-pad-x, 14px)"), ["space"], "a var()'s fallback counts");
  assert.deepEqual(kinds("padding", "var(--layout-block-pad) var(--layout-inset)"), [], "a reference alone is not a length");
  assert.deepEqual(kinds("--set-pad-x", "14px"), ["space"], "a custom property named for a space");
  assert.deepEqual(kinds("--set-rule-at", "calc(var(--layout-text) - 1px)"), []);
  assert.deepEqual(kinds("--tab-gap", "6px"), ["space"]);
  assert.deepEqual(kinds("--tl-day-w", "3.75rem"), [], "a measure, not a space");
  assert.deepEqual(kinds("top", "-1px"), [], "a 1-2 px nudge");
  assert.deepEqual(kinds("margin-top", "2px"), []);
  assert.deepEqual(kinds("margin-inline-start", "-4px"), ["space"], "by magnitude");
  assert.deepEqual(kinds("left", "50%"), []);
  assert.deepEqual(kinds("padding", "0.5em 1ch"), [], "em and ch follow the text");
  assert.deepEqual(kinds("padding-inline", "2cqi"), []);
  assert.deepEqual(kinds("margin-block-start", "calc(-1 * var(--layout-section-gap))"), [], "a calc() of tokens");
  assert.deepEqual(kinds("grid-template-columns", "112px 72px 76px"), [], "grid tracks are measures");
  assert.deepEqual(kinds("grid-template-columns", "var(--layout-icon) minmax(0, 1fr) auto"), []);
  assert.deepEqual(kinds("width", "260px"), []);
  assert.deepEqual(kinds("top", "8px", ["@keyframes drop"]), [], "keyframe travel is motion");
  const css = ".a { padding: 7px; }\n.b { padding: 7px; } /* ds-allow: why */\n.c { gap: var(--layout-gutter); }";
  const raw = declarations(css).filter((d) => !d.allowed && offences(d).includes("space")).map((d) => d.line);
  assert.deepEqual(raw, [1], "a ds-allow line is exempt");
});

test("a declaration knows its rule's selector and the at-rules around it", () => {
  const [a, b, c] = declarations(".a, .b:hover { color: red; }\n@media (hover: hover) { .c .d { opacity: 0; pointer-events: none; } }");
  assert.deepEqual([a.selector, a.media, a.rule], [".a, .b:hover", [], 0]);
  assert.deepEqual([b.selector, b.media, b.rule], [".c .d", ["@media (hover: hover)"], 2]);
  assert.equal(c.rule, b.rule, "one block, one rule");
});

test("allow comments exempt a line or a block", () => {
  const css = [
    ".a { color: #111; }",
    ".b { color: #222; } /* ds-allow: why */",
    "/* ds-allow-start: a palette */",
    ".c { color: #333; }",
    "/* ds-allow-end */",
    ".d {",
    "  color: #444;",
    "}",
  ].join("\n");
  const raw = declarations(css).filter((d) => !d.allowed && offences(d).length).map((d) => `${d.line}:${d.value}`);
  assert.deepEqual(raw, ["1:#111", "7:#444"]);
});

// A ratchet, not a bar: a file's count of a kind may fall but never rise, and
// a new stylesheet starts at zero. After lowering counts, `node
// tools/designTokens.mjs --baseline` records the new floor. The space of the
// files under settings/ is the next test's bar instead.
test("no stylesheet gains raw design values", () => {
  const base = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
  const found = scan();
  const now = counts(found);
  const worse = [];
  for (const [file, kinds] of Object.entries(now)) {
    for (const kind of KINDS) {
      if (kind === "space" && file.startsWith(SPACE_ZERO)) continue;
      const n = kinds[kind] || 0, was = base[file]?.[kind] || 0;
      if (n > was) worse.push(`${file}: ${n} raw ${kind}, baseline ${was}:\n${listed(file, kind, found[file][kind])}`);
    }
  }
  if (worse.length) {
    assert.fail(`Use a token from tokens.css (a space: a --space-* step or a --layout-* line), or mark a justified value with /* ds-allow: why */.\n\n${worse.join("\n\n")}`);
  }
});

// The layout grid's bar (docs/dev/ui-design.md, "Grid and alignment"): every
// padding, margin, gap and inset under settings/ is a --space-* step, a
// --layout-* line or a calc() of them, with no baseline to lean on, and
// --baseline never writes one for them.
test("the Settings stylesheets hold no raw space, and the baseline grants them none", () => {
  const granted = Object.entries(JSON.parse(fs.readFileSync(BASELINE, "utf8")))
    .filter(([file, kinds]) => file.startsWith(SPACE_ZERO) && kinds.space).map(([file, kinds]) => `${file}: ${kinds.space}`);
  assert.deepEqual(granted, [], "tests/design-baseline.json records no space under settings/");
  const raw = Object.entries(scan()).filter(([file, kinds]) => file.startsWith(SPACE_ZERO) && kinds.space);
  if (raw.length) {
    const n = raw.reduce((sum, [, kinds]) => sum + kinds.space.length, 0);
    const files = raw.map(([file, kinds]) => `${file}: ${kinds.space.length} raw space:\n${listed(file, "space", kinds.space)}`);
    assert.fail(`${n} raw spaces under src/${SPACE_ZERO}: write each as a --space-* step, a --layout-* line or a calc() of them (docs/dev/ui-design.md, "Grid and alignment"), or mark a justified one with /* ds-allow: why */.\n\n${files.join("\n\n")}`);
  }
});

// One size set (docs/dev/ui-design.md, "Sizes and reveals"): no (pointer:
// coarse) rule sizes a control; a thin target takes a larger hit area
// instead (a ::before, an inset). The text box's handles are the stated
// exception.
test("a (pointer: coarse) rule sizes no control but the text box's handles", () => {
  const SIZE = /^(?:min-|max-)?(?:width|height)$/;
  const EXCEPT = new Set([".textBoxWidth"]);
  const sized = [];
  for (const file of cssFiles()) {
    const css = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const media = /@media[^{]*\(\s*pointer\s*:\s*coarse\s*\)[^{]*\{/g;
    while (media.exec(css)) {
      let depth = 1, end = media.lastIndex;
      for (; end < css.length && depth; end++) depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0;
      for (const [, selectors, body] of css.slice(media.lastIndex, end - 1).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const props = body.split(";").map((d) => d.split(":")[0].trim()).filter((p) => SIZE.test(p));
        for (const s of props.length ? selectors.split(",").map((x) => x.trim()) : []) {
          if (!EXCEPT.has(s)) sized.push(`${path.relative(FRONTEND, file)}: ${s} { ${props.join(", ")} }`);
        }
      }
    }
  }
  assert.deepEqual(sized, [], "give the target a larger hit area (a ::before) instead of a larger look");
});

// The type sizes, the line heights and the layout lines are declared again
// on the control reset, so a zoomed control's text and spacing scale once
// (tokens.css, "Type sizes, line heights and the layout grid"): every rule
// of tokens.css that multiplies by --ui-font-scale is the root (or the root
// in one language) plus the same root's controls, the controls exactly
// app.css's reset list, and a token computed from them (--layout-text) is
// declared there too, never on a rule that only the root inherits from.
test("the scaled tokens are re-declared on exactly the control-reset selector", () => {
  const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
  const controls = (s) => s.split(",").map((x) => x.trim()).sort();
  const top = (s) => { let d = 0, cur = ""; const out = []; for (const ch of s) { d += ch === "(" ? 1 : ch === ")" ? -1 : 0; if (ch === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += ch; } return out.concat(cur.trim()); };
  const app = strip(read("src/shared/styles/app.css")).match(/:where\((button, summary[^)]*)\)\s*\{\s*--ui-font-scale/);
  assert.ok(app, "app.css's control reset found");
  const rules = [...strip(read("src/shared/styles/tokens.css")).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, sel, body]) => ({ sel: sel.trim().replace(/\s+/g, " "), decls: [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)].map(([, name, value]) => ({ name, value })) }));
  const scaled = rules.filter((r) => r.decls.some((d) => /--ui-font-scale/.test(d.value)));
  assert.ok(scaled.some((r) => r.sel.startsWith(":root,")), "the sizes' rule found");
  for (const r of scaled) {
    const [root, inside, ...more] = top(r.sel);
    const m = inside?.match(/^(.*?)\s*:where\((button, summary[^)]*)\)$/);
    assert.ok(/^:root(?::lang\([\w-]+\))?$/.test(root) && m && !more.length, `"${r.sel}": the root, then its controls`);
    assert.equal(m[1], root === ":root" ? "" : root, `"${r.sel}": the controls of that same root`);
    assert.deepEqual(controls(m[2]), controls(app[1]), `"${r.sel}": app.css's control reset`);
  }
  const names = new Set(scaled.flatMap((r) => r.decls.map((d) => d.name)));
  for (const name of ["--fs-2xs", "--lh-label", "--layout-inset", "--layout-text", "--layout-row", "--layout-field"]) assert.ok(names.has(name), `${name} is scaled`);
  const stale = rules.filter((r) => !scaled.includes(r)).flatMap((r) => r.decls
    .filter((d) => [...d.value.matchAll(/var\((--[\w-]+)/g)].some(([, ref]) => names.has(ref))).map((d) => `${r.sel} { ${d.name} }`));
  assert.deepEqual(stale, [], "a token computed from a scaled one is declared with it, on the control reset too");
});
