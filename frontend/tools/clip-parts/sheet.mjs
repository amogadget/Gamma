// The clip parts (docs/dev/help.md, "Clip parts"): lints every
// tools/clip-parts/*.svg against the clip grammar's markup rules, the ones
// tests/helpClips.test.mjs holds a clip to (clipFormat.js elementFaults:
// the shapes, attributes and classes a clip may use, one text class, the
// motion numbers on their motion; and no raw colour), and draws them all
// on one sheet per theme, as the app paints a clip at rest.
//
//   node tools/clip-parts/sheet.mjs [--out DIR] [--themes gamma-light,gamma-dark,solarized] [--lint]
//
// --lint checks and exits (1 on a fault) without drawing. Writes
// DIR/parts-<theme>.png (DIR: --out, else $CLIP_FRAMES_DIR, else the
// system's temp folder under gamma-clip-frames).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { POINTER_PATH } from "../../src/guide/scene.js";
import { elementFaults } from "../../src/help/clipFormat.js";
import { THEME_SCHEMES } from "../themes.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(HERE, "..", "..");
const SRC = path.join(FRONTEND, "src");
const CSS = fs.readFileSync(path.join(SRC, "help", "clips.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const GRAMMAR = new Set([...CSS.matchAll(/\.clip \.([\w-]+)/g)].map((m) => m[1]));

export const partIds = () => fs.readdirSync(HERE).filter((n) => n.endsWith(".svg")).map((n) => n.slice(0, -4)).sort();
const partSvg = (id) => fs.readFileSync(path.join(HERE, `${id}.svg`), "utf8").replace(/\r\n/g, "\n");

// The faults of one part's markup, as sentences.
export function lintPart(id, svg = partSvg(id)) {
  const faults = [];
  const fail = (msg) => faults.push(`${id}: ${msg}`);
  if (!/^<svg\b[^>]*>\s*<!--/.test(svg)) fail("opens with a comment giving its size and how to place it");
  for (const [c] of svg.matchAll(/<!--[\s\S]*?-->/g)) if (/--/.test(c.slice(4, -3))) fail("two hyphens in a comment");
  const markup = svg.replace(/<!--[\s\S]*?-->/g, "");
  if (/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i.test(markup)) fail("a raw colour");
  for (const fault of elementFaults(markup, { grammar: GRAMMAR, pointer: POINTER_PATH })) fail(fault);
  return faults;
}

function options(argv) {
  const o = { themes: ["gamma-light", "gamma-dark", "solarized"], lint: false, out: process.env.CLIP_FRAMES_DIR || path.join(os.tmpdir(), "gamma-clip-frames") };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--themes") o.themes = argv[++i].split(",");
    else if (argv[i] === "--out") o.out = argv[++i];
    else if (argv[i] === "--lint") o.lint = true;
    else throw new Error(`unknown option ${argv[i]}`);
  }
  for (const t of o.themes) if (!THEME_SCHEMES[t]) throw new Error(`no theme ${t}`);
  return o;
}

async function sheets(o) {
  const { chromium } = await import("playwright");
  const css = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
  const inter = pathToFileURL(path.join(FRONTEND, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2")).href;
  const cells = partIds().map((id) => {
    const svg = partSvg(id).replace(/<!--[\s\S]*?-->/g, "");
    const [, , w, h] = svg.match(/viewBox="([^"]*)"/)[1].split(/\s+/).map(Number);
    return `<div class="cell"><b>${id} · ${w} × ${h}</b><div class="clip" data-ready data-mode="still" style="width: ${w * 2}px; --m-len: 4.8; --m-t: 1; --m-o: 1">${svg}</div></div>`;
  }).join("");
  fs.mkdirSync(o.out, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const theme of o.themes) {
      const html = `<!doctype html><html data-theme="${theme}" data-scheme="${THEME_SCHEMES[theme]}"><head><meta charset="utf-8">
<style>@font-face { font-family: "Inter Variable"; font-weight: 100 900; src: url("${inter}") format("woff2"); }</style>
<style>${css("shared/styles/tokens.css")}</style><style>${css("help/clips.css")}</style><style>${css("help/clipPlayer.css")}</style>
<style>body { margin: 0; padding: 16px; background: var(--bg-elevated); color: var(--text-muted); font: 12px var(--font-sans); }
.grid { display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; } .cell b { display: block; margin-bottom: 4px; font-weight: 500; }
.clip { box-sizing: border-box; aspect-ratio: auto; } .clip svg { display: block; width: 100%; height: auto; }</style></head>
<body><div class="grid">${cells}</div></body></html>`;
      const file = path.join(o.out, `parts-${theme}.html`);
      fs.writeFileSync(file, html);
      const page = await browser.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: 1 });
      await page.goto(pathToFileURL(file).href);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(o.out, `parts-${theme}.png`), fullPage: true });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`${partIds().length} parts: ${o.themes.map((t) => path.join(o.out, `parts-${t}.png`)).join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = options(process.argv.slice(2));
  const faults = partIds().flatMap((id) => lintPart(id));
  for (const f of faults) console.log(f);
  if (faults.length) process.exit(1);
  console.log(`${partIds().length} parts keep to the clip grammar`);
  if (!o.lint) await sheets(o);
}
