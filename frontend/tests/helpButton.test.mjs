// The (?) and its hover card (src/help/HelpButton.jsx, HelpCard.jsx;
// docs/dev/help.md "The (?) button and Learn more"): what keeps the (?) in
// the startup chunk light, the card lazy, the hover gate in CSS, and the
// card's clip wide enough for its labels to read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "../src");
const HELP = path.join(SRC, "help");
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
const staticImports = (text) => [...text.matchAll(/^import\s.*?from\s+"([^"]+)";|^import\s+"([^"]+)";/gm)].map((m) => m[1] || m[2]);
const dynamicImports = (text) => [...text.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.(jsx?|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

test("the (?) imports the titles, the store and its rules; the card comes by import() alone", () => {
  const button = read(HELP, "HelpButton.jsx");
  assert.deepEqual(staticImports(button).sort(),
    ["../shared/i18n/i18n.js", "./helpBus.js", "./helpButton.css", "./titles.js", "react"].sort());
  assert.deepEqual(dynamicImports(button), ["./HelpCard.jsx"], "the hover card is the one module the (?) loads later");
  // nothing pulls the card into a chunk statically
  for (const file of walk(SRC)) {
    const at = path.relative(SRC, file).split(path.sep).join("/");
    const imports = staticImports(fs.readFileSync(file, "utf8"));
    assert.ok(!imports.some((p) => /(^|\/)HelpCard(\.jsx)?$/.test(p)), `${at} imports the hover card statically`);
  }
});

test("the card is built on the shared surface, placement and safe path, and plays the topic's clip", () => {
  const card = read(HELP, "HelpCard.jsx");
  const imports = staticImports(card);
  for (const want of ["../shared/ui/Surfaces.jsx", "../shared/ui/placement.js", "../shared/ui/menuAim.js", "./Clip.jsx", "./topics.js", "./helpCard.css"]) {
    assert.ok(imports.includes(want), `HelpCard imports ${want}`);
  }
  assert.ok(!imports.some((p) => /HelpPanel/.test(p)), "the card does not load the panel");
});

test("whether a pointer hovers is CSS's answer: the gate is set under (hover: hover) only", () => {
  const css = read(HELP, "helpButton.css");
  const gates = [...css.matchAll(/--help-card:\s*([\w-]+)/g)].map((m) => m[1]);
  assert.deepEqual(gates, ["none", "hover"], "off by default, on for a pointer that hovers");
  const at = css.indexOf("--help-card: hover");
  const media = css.lastIndexOf("@media", at);
  assert.ok(media >= 0 && /@media \(hover: hover\)\s*\{\s*\.helpBtn\s*\{\s*--help-card: hover;\s*\}\s*\}/.test(css.slice(media)),
    "--help-card: hover sits in an @media (hover: hover) rule");
});

test("the card's clip is at least 300 px wide, so its labels read", () => {
  const tokens = read(SRC, "shared", "styles", "tokens.css");
  const px = (name) => Number(tokens.match(new RegExp(`${name}:\\s*(\\d+(?:\\.\\d+)?)px`))[1]);
  const css = read(HELP, "helpCard.css");
  const width = Number(css.match(/\.popover\.helpCard\s*\{[^}]*?width:\s*min\(calc\((\d+)px/)[1]);
  // the stage's padding (clipPlayer.css .clipStage), each side
  const pad = read(HELP, "clipPlayer.css").match(/\.clipStage\s*\{[^}]*?padding:\s*var\((--space-\d)\)/)[1];
  const border = 1; // the shared surface's hairline, each side
  assert.ok(width - 2 * border - 2 * px(pad) >= 300, `the clip is ${width - 2 * border - 2 * px(pad)} px`);
});
