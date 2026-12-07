// A clip's frames and measurements, for drawing and reviewing it
// (docs/dev/help.md, "Making a clip"): the clip as the app inlines it
// (tokens.css, clips.css, clipPlayer.css, a theme's data-theme and
// data-scheme), its clock stopped at each beat and at the end, in Chromium
// through Playwright. No server, no app.
//
//   node tools/clipFrames.mjs <id> [--out DIR] [--themes gamma-light,gamma-dark,solarized]
//                             [--widths 288,320,400] [--scale 2] [--lang zh]
//   node tools/clipFrames.mjs <id> --img [--out DIR] [--port 9150]
//
// Writes into DIR/<id>/ (DIR: --out, else $CLIP_FRAMES_DIR, else the
// system's temp folder under gamma-clip-frames):
//   sheet-<theme>.png  a contact sheet: a row per width, a column per beat
//                      (data-beats, else every 0.8 s) and the end, the time
//                      over each frame
//   metrics.json       at 320 px in the first theme:
//     beats            changed pixels from each frame to the next
//     idle             the longest stretch with nothing moving (0.05 s
//                      steps), and the hold on the finished picture
//     pointer          the finished pointer's box, the box of the element
//                      that changed last, and how much of the pointer covers it
//     labels           each label's box (the clip's units) and the free width
//                      after it inside the shape around it, as a share of its
//                      own width (want ≥ 0.3)
//     finished         the share of pixels the finished picture differs from
//                      the empty frame
//   --lang zh          the labels in the Chinese catalog's words, to see them fit
// --img builds the docs copy in memory (helpClips.mjs docsCopy, from the clip
// as it is now, so a clip is checked before npm run help-clips writes
// docs/user_guide/clips/), loads it through an <img> in Chromium, Firefox and
// WebKit, served on 127.0.0.1 (--port, 9100-9199), and reports for each: the
// reduced-motion setting as the page reads it (pageReducedMotion; an image
// document may read the OS's instead) and the change as the copy is
// (asIsChanged); that a copy without its reduced-motion
// rule animates (changed pixels between 0.6 s and 2.6 s after load,
// img-<engine>.png); and, asked for reduced motion, that the copy rests on
// its still (restsWhenReduced, img-<engine>-reduced.png): Chromium and Firefox
// launched to ask for it, the copy in an <img>; WebKit, whose image documents
// take no switch and play either way, with the page emulating it and the copy
// opened as its own document (reducedAs "document"), which checks the same
// rule.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import { LABEL_CLASSES, clipMarkup, parseClip, timedElements } from "../src/help/clipFormat.js";
import { docsCopy } from "./helpClips.mjs";
import { THEME_SCHEMES } from "./themes.mjs";

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(FRONTEND, "src");

function options(argv) {
  const o = { id: null, themes: ["gamma-light", "gamma-dark", "solarized"], widths: [288, 320, 400], scale: 2, lang: null,
    img: false, port: 9150, out: process.env.CLIP_FRAMES_DIR || path.join(os.tmpdir(), "gamma-clip-frames") };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === "--themes") o.themes = next().split(",");
    else if (a === "--widths") o.widths = next().split(",").map(Number);
    else if (a === "--scale") o.scale = Number(next());
    else if (a === "--lang") o.lang = next();
    else if (a === "--out") o.out = next();
    else if (a === "--port") o.port = Number(next());
    else if (a === "--img") o.img = true;
    else if (!a.startsWith("--")) o.id = a;
    else throw new Error(`unknown option ${a}`);
  }
  if (!o.id) throw new Error("usage: node tools/clipFrames.mjs <id> [--img] [--out DIR] [--themes a,b] [--widths 288,320] [--scale 2] [--lang zh]");
  for (const t of o.themes) if (!THEME_SCHEMES[t]) throw new Error(`no theme ${t}: ${Object.keys(THEME_SCHEMES).join(", ")}`);
  if (o.img && !(o.port >= 9100 && o.port <= 9199)) throw new Error("--port is 9100-9199");
  return o;
}

// The clip's markup as Clip.jsx inlines it, its labels in `lang`'s words.
function inlineMarkup(clip, lang) {
  const catalog = lang ? JSON.parse(fs.readFileSync(path.join(SRC, "shared", "i18n", "locales", `${lang}.json`), "utf8")) : {};
  return clipMarkup(clip, (p) => (typeof catalog[p] === "string" && catalog[p] ? catalog[p] : p));
}

// A page with the theme's tokens, the grammar and the player, the Inter the
// app bundles, and `body`.
function pageHtml(theme, body) {
  const css = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
  const inter = pathToFileURL(path.join(FRONTEND, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2")).href;
  return `<!doctype html><html data-theme="${theme}" data-scheme="${THEME_SCHEMES[theme]}"><head><meta charset="utf-8">
<style>@font-face { font-family: "Inter Variable"; font-weight: 100 900; src: url("${inter}") format("woff2"); }</style>
<style>${css("shared/styles/tokens.css")}</style><style>${css("help/clips.css")}</style><style>${css("help/clipPlayer.css")}</style>
<style>
body { margin: 0; padding: 16px; background: var(--bg-elevated); color: var(--text-secondary); font: 12px/1.3 var(--font-sans); }
.row { display: flex; gap: 16px; align-items: flex-start; margin-bottom: 16px; }
.cell { flex: none; }
.cell b { display: block; margin-bottom: 4px; font-weight: 500; color: var(--text-muted); }
.clip { box-sizing: border-box; }
</style></head><body>${body}</body></html>`;
}
// One frame: the clip with its clock stopped at `s` seconds (rest: the end).
const frame = (clip, markup, s, width, extra = "") => {
  const t = s == null ? 1 : Math.max(0, Math.min(1, s / clip.len));
  return `<div class="clip" data-ready data-mode="still" data-media="${clip.id}"${extra}
    style="width: ${width}px; aspect-ratio: ${clip.ratio}; --m-len: ${clip.len}; --m-t: ${t}; --m-o: 1">${markup}</div>`;
};

async function load(page, file, html) {
  fs.writeFileSync(file, html);
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
}

// Changed pixels between two PNGs, counted in a canvas of the page.
async function changed(decoder, a, b) {
  return decoder.evaluate(async ([x, y]) => {
    const px = async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    const [p, q] = [await px(x), await px(y)];
    let n = 0;
    for (let i = 0; i < Math.min(p.length, q.length); i += 4) {
      if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 24) n++;
    }
    return { n, of: p.length / 4 };
  }, [a.toString("base64"), b.toString("base64")]);
}

async function frames(o, clip, svg) {
  const dir = path.join(o.out, clip.id);
  fs.mkdirSync(dir, { recursive: true });
  const markup = inlineMarkup(clip, o.lang);
  const times = clip.beats.length ? clip.beats : Array.from({ length: Math.floor((clip.len - 0.8) / 0.8) }, (_, i) => +(0.25 + i * 0.8).toFixed(2));
  const browser = await chromium.launch();
  try {
    // The contact sheets.
    for (const theme of o.themes) {
      const page = await browser.newPage({ viewport: { width: 1600, height: 600 }, deviceScaleFactor: o.scale });
      const rows = o.widths.map((w) => `<div class="row">${[...times, null].map((s) =>
        `<div class="cell"><b>${theme} · ${w} px · ${s == null ? `end (${clip.len} s)` : `${s} s`}</b>${frame(clip, markup, s, w)}</div>`).join("")}</div>`).join("");
      await page.setViewportSize({ width: 32 + (times.length + 1) * (Math.max(...o.widths) + 16), height: 600 });
      await load(page, path.join(dir, `sheet-${theme}.html`), pageHtml(theme, `<h3>${clip.id}${o.lang ? ` · ${o.lang}` : ""}</h3>${rows}`));
      await page.screenshot({ path: path.join(dir, `sheet-${theme}${o.lang ? `-${o.lang}` : ""}.png`), fullPage: true });
      await page.close();
    }
    // The measurements, at 320 px in the first theme, at 1x.
    const theme = o.themes[0];
    const page = await browser.newPage({ viewport: { width: 360, height: 280 }, deviceScaleFactor: 1 });
    await load(page, path.join(dir, "probe.html"), pageHtml(theme, frame(clip, markup, 0, 320, ' id="probe"')));
    const box = page.locator("#probe");
    const shotAt = async (s) => {
      await page.evaluate((t) => document.getElementById("probe").style.setProperty("--m-t", String(t)), s == null ? 1 : s / clip.len);
      return box.screenshot();
    };
    const decoder = await browser.newPage();
    const empty = await shotAt(0);
    const shots = [];
    for (const s of [...times, null]) shots.push(await shotAt(s));
    const beats = [];
    for (let i = 0; i + 1 < shots.length; i++) beats.push({ from: times[i], to: times[i + 1] ?? "end", changed: (await changed(decoder, shots[i], shots[i + 1])).n });
    const finished = await changed(decoder, empty, shots.at(-1));
    // Idle: 0.05 s steps over the loop.
    const STEP = 0.05;
    let prev = empty, run = 0, longest = { s: 0, from: 0 }, lastMove = 0;
    for (let s = STEP; s <= clip.len + 1e-9; s += STEP) {
      const cur = await shotAt(s);
      const { n } = await changed(decoder, prev, cur);
      if (n > 20) { run = 0; lastMove = s; } else {
        run += STEP;
        if (run > longest.s) longest = { s: +run.toFixed(2), from: +(s - run).toFixed(2) };
      }
      prev = cur;
    }
    // The finished picture's boxes, in the clip's units.
    const timed = timedElements(svg);
    const geometry = await page.evaluate(({ timed, labelClasses }) => {
      const probe = document.getElementById("probe");
      probe.style.setProperty("--m-t", "1");
      const svg = probe.querySelector("svg");
      const k = svg.viewBox.baseVal.width / svg.getBoundingClientRect().width;
      const o = svg.getBoundingClientRect();
      const boxOf = (el) => { const r = el.getBoundingClientRect(); return { x: (r.left - o.left) * k, y: (r.top - o.top) * k, w: r.width * k, h: r.height * k }; };
      const round = (b) => b && Object.fromEntries(Object.entries(b).map(([n, v]) => [n, +v.toFixed(1)]));
      const pointer = svg.querySelector(".m-pointer");
      const els = [...svg.querySelectorAll('[style*="--m-at"]')];
      // What changed last and stays: not the pointer's moves, not a press's
      // ring, nor what blinks or leaves.
      const gone = ["m-press", "m-blink", "m-leave"];
      let last = null;
      els.forEach((el, i) => {
        const t = timed[i];
        if (!t || (pointer && el.contains(pointer)) || t.classes.some((c) => gone.includes(c))) return;
        if (!last || t.end > last.end) last = { end: t.end, el, classes: t.classes };
      });
      const pb = pointer && boxOf(pointer), lb = last && boxOf(last.el);
      const overlap = pb && lb ? Math.max(0, Math.min(pb.x + pb.w, lb.x + lb.w) - Math.max(pb.x, lb.x)) * Math.max(0, Math.min(pb.y + pb.h, lb.y + lb.h) - Math.max(pb.y, lb.y)) : 0;
      const vb = svg.viewBox.baseVal;
      const inFrame = !pb || (pb.x >= 0 && pb.y >= 0 && pb.x + pb.w <= vb.width && pb.y + pb.h <= vb.height);
      const shapes = [...svg.querySelectorAll("rect, circle, ellipse, path, polygon")].filter((el) => !el.closest(".m-pointer"));
      const labels = [...svg.querySelectorAll("text")].filter((el) => labelClasses.some((c) => el.classList.contains(c))).map((el) => {
        const b = boxOf(el);
        // The smallest shape around the label, else the clip's frame.
        const around = shapes.map(boxOf).filter((s) => s.x <= b.x + 0.5 && s.y <= b.y + 0.5 && s.x + s.w >= b.x + b.w - 0.5 && s.y + s.h >= b.y + b.h - 0.5)
          .sort((p, q) => p.w * p.h - q.w * q.h)[0] || { x: 0, y: 0, w: vb.width, h: vb.height };
        return { text: el.textContent, box: round(b), free: +((around.x + around.w - (b.x + b.w)) / Math.max(1, b.w)).toFixed(2) };
      });
      return { pointer: { box: round(pb), inFrame, last: last ? { classes: last.classes.join(" "), end: +last.end.toFixed(2), box: round(lb) } : null,
        covers: pb ? +(overlap / Math.max(1, pb.w * pb.h)).toFixed(2) : 0 }, labels };
    }, { timed, labelClasses: LABEL_CLASSES });
    const metrics = { id: clip.id, len: clip.len, beats: clip.beats, theme, lang: o.lang, frames: [...times, "end"], changed: beats,
      idle: { longest: longest.s, from: longest.from, hold: +(clip.len - lastMove).toFixed(2) },
      ...geometry, finished: +(finished.n / finished.of).toFixed(3) };
    fs.writeFileSync(path.join(dir, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
    console.log(`${clip.id}: ${o.themes.length} sheets and metrics.json in ${dir}`);
    console.log(JSON.stringify({ changed: beats.map((b) => b.changed), idle: metrics.idle, covers: geometry.pointer.covers,
      labels: geometry.labels.map((l) => `${l.text} ${l.free}`), finished: metrics.finished }));
  } finally {
    await browser.close();
  }
}

// The docs copy in an <img>, in each engine: built from the clip as it is
// now, not read from docs/user_guide/clips/, which may be older.
// The copy's own reduced-motion rule. Chromium's and Firefox's SVG image
// documents read the OS's setting (Windows "Animation effects" off is
// reduce), not the page's, and Playwright's emulation does not reach them;
// so the animation is checked on a copy without the rule, and the rule on
// the copy as it is, launched to ask for reduced motion.
const REDUCED_RULE = "@media (prefers-reduced-motion: reduce) { svg { animation: none; } }";
const ENGINES = [
  // [name, engine, how to ask for reduced motion: a launch, or (WebKit, whose
  // image documents take no switch) the page's emulation with the copy opened
  // as a document of its own, which checks the same rule]
  ["chromium", chromium, { launch: { args: ["--force-prefers-reduced-motion"] } }],
  ["firefox", firefox, { launch: { firefoxUserPrefs: { "ui.prefersReducedMotion": 1 } } }],
  ["webkit", webkit, { page: { reducedMotion: "reduce" }, document: true }],
];

async function img(o, id) {
  const svg = docsCopy(id);
  if (!svg.includes(REDUCED_RULE)) throw new Error(`${id}: the docs copy has no reduced-motion rule`);
  const moving = svg.replace(REDUCED_RULE, "");
  const dir = path.join(o.out, id);
  fs.mkdirSync(dir, { recursive: true });
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/clip.svg") || req.url.startsWith("/moving.svg")) {
      res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
      return res.end(req.url.startsWith("/moving.svg") ? moving : svg);
    }
    const src = req.url.startsWith("/moving") ? "/moving.svg" : "/clip.svg";
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<!doctype html><meta name="color-scheme" content="light dark"><body style="margin:0"><img id="i" src="${src}?${Date.now()}" width="640" alt="">`);
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(o.port, "127.0.0.1", resolve); });
  // Two shots 2 s apart, 0.6 s after the image loads.
  // As a document (asDoc), the copy is the page itself.
  const shots = async (browser, url, pageOptions = {}, asDoc = false) => {
    const page = await browser.newPage({ viewport: { width: 640, height: 420 }, ...pageOptions });
    await page.goto(`http://127.0.0.1:${o.port}${asDoc ? "/clip.svg" : url}`);
    if (!asDoc) await page.waitForFunction(() => document.getElementById("i").complete);
    const loaded = asDoc || (await page.evaluate(() => document.getElementById("i").naturalWidth > 0));
    const reduce = await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
    const target = asDoc ? page : page.locator("#i");
    await page.waitForTimeout(600);
    const a = await target.screenshot();
    await page.waitForTimeout(2000);
    const b = await target.screenshot();
    await page.close();
    return { loaded, reduce, a, b };
  };
  const out = {};
  try {
    const decoder = await chromium.launch();
    const dpage = await decoder.newPage();
    for (const [name, engine, reduced] of ENGINES) {
      const r = {};
      let browser = await engine.launch();
      try {
        r.version = browser.version();
        // as the copy is: what this machine shows. The page reads Playwright's
        // setting; the image document may read the OS's (asIsChanged 0 with
        // pageReducedMotion false is the OS asking for reduced motion)
        const asIs = await shots(browser, "/");
        r.loaded = asIs.loaded;
        r.pageReducedMotion = asIs.reduce;
        r.asIsChanged = (await changed(dpage, asIs.a, asIs.b)).n;
        // without the rule: it must animate
        const mv = await shots(browser, "/moving");
        fs.writeFileSync(path.join(dir, `img-${name}.png`), mv.b);
        r.changed = (await changed(dpage, mv.a, mv.b)).n;
        r.animates = r.changed > 200;
      } finally {
        await browser.close();
      }
      // asked for reduced motion: it must rest on its still
      browser = await engine.launch(reduced.launch);
      try {
        const st = await shots(browser, "/", reduced.page, reduced.document);
        fs.writeFileSync(path.join(dir, `img-${name}-reduced.png`), st.b);
        if (reduced.document) r.reducedAs = "document";
        r.reducedChanged = (await changed(dpage, st.a, st.b)).n;
        r.restsWhenReduced = r.reducedChanged <= 200;
      } finally {
        await browser.close();
      }
      out[name] = r;
    }
    await decoder.close();
  } finally {
    server.close();
  }
  fs.writeFileSync(path.join(dir, "img.json"), `${JSON.stringify(out, null, 2)}
`);
  console.log(`${id}: ${JSON.stringify(out)}`);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = options(process.argv.slice(2));
  const file = path.join(SRC, "help", "clips", `${o.id}.svg`);
  if (!fs.existsSync(file)) throw new Error(`no clip ${o.id}: ${file}`);
  const svg = fs.readFileSync(file, "utf8");
  if (o.img) {
    const out = await img(o, o.id);
    process.exit(Object.values(out).every((r) => r.loaded && r.animates && r.restsWhenReduced !== false) ? 0 : 1);
  } else await frames(o, parseClip(o.id, svg), svg);
}
