# Posters

A4 posters for putting Gamma on a noticeboard, and as pictures for a
website or an ad. Each is one HTML page on the brand's palette and the
app's Inter ([brand guide](../brand/README.md)), with one idea, the logo,
the address and a QR code to <https://gammapdf.com>.

Each comes on a portrait and a landscape sheet, laid out on one grid:

| Poster | Idea | The grid |
|---|---|---|
| `switch.html` | *Still juggling these?* over the apps a paper gets spread across (Zotero, Acrobat, Notion, Obsidian, Notability), a little askew, then *Try this.* and the logo | Portrait: five tracks, the tiles filling them and the logo exactly four. Landscape: the question and *Try this.* on one baseline, the tiles and the logo on one row, centred on the tiles, the names and the line under them |
| `paper.html` | *Read papers. Keep what you learn.*, its word highlighted as the app highlights, over the app with a paper, its note and the chat | Portrait: one column, the app running off the right edge with equal space above and below. Landscape: the headline and the app side by side and the same height |
| `layers.html` | The website's headline with its word in every way a note takes it (`sites/site/site.js`), stacked under the one *Read*: *papers* highlighted, *books* as rendered LaTeX, *documents* as code, *notes* handwritten in the app's blue pen, and at the right of each line the app it is usually kept in (Zotero, Acrobat, Notion, Notability), one arrow from them to Gamma's mark | Three columns: *Read*, the four words, their icons, each centred on its line's capitals, the column ending where the widest line does. Portrait: *Keep what you learn.* a step below the four, the mark beside it under the icons, the arrow down. Landscape: *Keep what you learn.* on one line across the three, the mark in a fourth column centred on the four, the arrow across. The arrow has the same gap at each end and about the same length on both sheets |

From the repository root (Node and the frontend's Playwright, as for
[the branding tools](../../tools/branding/README.md); Layers also needs
`npm ci` in `sites/`, for KaTeX's face):

```sh
node tools/posters/render.mjs           # every poster
node tools/posters/render.mjs layers    # one
```

It writes, into the ignored `artifacts/posters/`, `<name>.pdf` for print
(vector type, the QR code, the mark and the app icons as vectors),
`<name>.png` at 300 dpi (2481 × 3509) and `<name>-web.png` at 150 dpi for a
page or an ad. A poster whose `<html>` has `data-landscape` is rendered on a
landscape sheet too, as `<name>-landscape.*`; its landscape layout is the
`[data-orientation="landscape"]` rules in its own `<style>`. A poster that
draws from its layout (Layers' arrow, measured from where the grid put the
icons and the mark) defines `window.posterLayout()`, which the renderer calls
once the sheet is set. A file a poster asks for that is not there (a font, a
picture) stops the render. Opening a poster's HTML in a browser shows it in
portrait.

`poster.css` holds what they share: the tokens, the A4 sheet, the app tile
and the sign-off. One unit is 1% of the sheet's short side (2.1 mm), so portrait is
100 × 141.4 units and landscape 141.4 × 100, and the type and the QR code
print the same size either way.

## Printing

Print the PDF at 100% on A4, borderless if the printer can; on one that
leaves a white margin the layout still holds: the type and the QR code sit
15.75 mm inside the edge, and only Paper's screenshot runs to it.
The QR code is 31.5 mm across with its quiet zone, which scans from about
an arm's length.

## Sources

- `paper.html` shows `docs/assets/screenshots/hero-app.webp`, the site's
  hero still (2880 × 1800).
- `layers.html` draws *notes* with the website headline's two strokes
  (`sites/site/site.js`), sets *books* in KaTeX's main face from
  `sites/node_modules/katex/` (MIT), as the site's build does, and
  *documents* in the site's monospace stack.
- `media/apps/`: the apps' icons in grey, as the app's Import dialog shows
  them, for Switch and Layers. `zotero.svg`, `notion.svg` and `obsidian.svg`
  are [Simple Icons](https://github.com/simple-icons/simple-icons) 16.32.0
  (CC0, as in `frontend/src/shared/illustrations/brands/LICENSE.md`), filled
  in the brand's muted grey. `acrobat.svg` is the symbol of Adobe's 2020
  Acrobat icon from
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Adobe_Acrobat_DC_logo_2020.svg)
  (public domain there as simple geometry, and trademarked; retrieved
  2026-12-02), without its red square and in the same grey. `zotero-icon.png`
  is Zotero's official app icon, the app's copy
  (`frontend/src/shared/illustrations/brands/zotero.png`), in greyscale.
  `notability-icon.png` is Notability's App Store icon (1024 px, through
  Apple's iTunes Search API; retrieved 2026-12-02) with its blue ground keyed
  out and its pencil in the same grey, cropped to the pencil.
- The names and marks belong to their owners. Showing them in an
  advertisement is nominative use at best, and Adobe's brand guidelines in
  particular restrict use of its logos.
- `qr-gammapdf.svg` encodes `https://gammapdf.com`: version 2, error
  correction Q, made with the `qrcode` package (1.5.4) and decoded with
  `jsqr` from each rendered PNG. Regenerate it only if the address changes.
