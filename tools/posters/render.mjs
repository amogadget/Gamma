// Renders the A4 posters in design/posters/ (see its README) into
// artifacts/posters/: <name>.pdf for print (vector type, fonts embedded),
// <name>.png at 300 dpi and <name>-web.png at 150 dpi; a poster whose <html>
// has data-landscape also as <name>-landscape.pdf, .png and -web.png.
//
//   node tools/posters/render.mjs [name…]   (default: every poster)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, ROOT } from '../branding/runtime.mjs';

const SOURCE = path.join(ROOT, 'design/posters');
const OUT = path.join(ROOT, 'artifacts/posters');
const px = mm => Math.ceil(mm / 25.4 * 96); // CSS px
const SHEETS = {
  portrait: { suffix: '', width: 210, height: 297 },
  landscape: { suffix: '-landscape', width: 297, height: 210 },
};
const PNGS = [{ suffix: '', dpi: 300 }, { suffix: '-web', dpi: 150 }];

const all = fs.readdirSync(SOURCE).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5));
const names = process.argv.slice(2).length ? process.argv.slice(2) : all;
for (const name of names) if (!all.includes(name)) throw new Error(`No poster design/posters/${name}.html`);
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
try {
  for (const name of names) {
    const file = path.join(SOURCE, `${name}.html`);
    const orientations = /<html\b[^>]*\bdata-landscape\b/.test(fs.readFileSync(file, 'utf8')) ? ['portrait', 'landscape'] : ['portrait'];
    for (const orientation of orientations) {
      const sheet = SHEETS[orientation], base = `${name}${sheet.suffix}`;
      for (const [i, { suffix, dpi }] of PNGS.entries()) {
        const page = await browser.newPage({ viewport: { width: px(sheet.width), height: px(sheet.height) }, deviceScaleFactor: dpi / 96 });
        // Offline: the posters load only their own files, and every one must
        // be there (a missing font would fall back without a word).
        await page.route(/^https?:/, route => route.abort());
        const missing = [];
        page.on('requestfailed', request => { if (request.url().startsWith('file:')) missing.push(request.url()); });
        await page.goto(pathToFileURL(file).href);
        await page.evaluate(async orientation => {
          document.documentElement.dataset.orientation = orientation;
          await document.fonts.ready;
          // A poster that draws from its layout (lines between its parts) redraws for this sheet
          window.posterLayout?.();
          // The sheet is a fraction of a pixel narrower than the viewport; the screenshot's last column is the page behind it.
          document.body.style.background = getComputedStyle(document.querySelector('.poster')).backgroundColor;
        }, orientation);
        if (missing.length) throw new Error(`${name}: missing ${missing.join(', ')}`);
        if (i === 0) {
          await page.emulateMedia({ media: 'screen' });
          // Chromium rounds the sheet to whole pixels (210.2 x 297 mm), which prints as A4.
          await page.pdf({ path: path.join(OUT, `${base}.pdf`), width: `${sheet.width}mm`, height: `${sheet.height}mm`, printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
        }
        await page.locator('.poster').screenshot({ path: path.join(OUT, `${base}${suffix}.png`) });
        await page.close();
      }
      console.log(`artifacts/posters/${base}.pdf, .png, -web.png`);
    }
  }
} finally {
  await browser.close();
}
