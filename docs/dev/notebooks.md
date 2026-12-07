# Notebooks: sheets of paper in a page

A page can hold sheets of paper to write on, like a Notability note:
pages are added as you write, and each has its own paper (size,
orientation, pattern and background). A sheet is an ordinary block, so it
syncs, merges, shares and exports like any other. A notebook is just a
page that has sheets: nothing else marks it. The page shows its sheets
among its notes or, in the notebook view, in the viewer's place. The web
app and the iPad app ([ipad.md](ipad.md)) write them the same way.

The **Pages to write on** tour walks through this in the app, offered
once a sheet is made (`sheet.created`); its anchors are on the sheet and its
tool row, so moving one of those controls moves its `data-guide` with it
([onboarding.md](onboarding.md)). **The notebook view** tour, offered on
entering that view, walks the viewer's left edge; it is the PDF viewer
tour's sibling, so after one of them the other leaves out the buttons they
share and shows only the paper and Notes view buttons.

Code: `gamma/notebook.py` (server: paper rules, the PDF), `frontend/src/notebook/notebook.js`
(the same rules and the sheet edits on the client, pure), `notebook/sheetPlace.js`
(the reader's place, pure), `notebook/NotebookViewer.jsx`
(the notebook view and the paper menu), `notebook/NoteSheet.jsx` (a sheet
in the notes view), and the sheets half of `app/App.jsx` ("Sheets"). Tests:
`backend/tests/test_notebooks.py`, `frontend/tests/notebook.test.mjs`,
the shared cases in `tests/shared/paper.json`, and e2e
`tests/e2e/scenarios/notebooks.mjs`.

## What the user sees

- **Two views of one page.** They show the same sheets and follow the
  same rules; only the layout differs.
  - The **notes view** draws each sheet where it stands among the
    blocks, fitted to the notes' width (at most 1.5 CSS px per point).
    A sheet's tools sit at the top right of its block, on the block's own
    line rather than over the handwriting (the title keeps clear of
    them): its pen (the ink strip opens at the top of the notes when no
    viewer holds it), its paper menu (opening in the flow above the
    paper), the replay of its handwriting ([handwriting.md](handwriting.md)
    "Replay") and the switch to the notebook view. **+** (a page right
    after it) sits at the bottom right, under the paper.
    The notes view shows in the viewer's place whether or not the Notes
    window is open: the centre's notes are no window (`centerNotes`).
  - The **notebook view** puts the sheets in the viewer's place, one under
    the other, fitted to the width (a page without a zoom of its own opens
    there, never at the zoom the last PDF was read at), with the zoom buttons, the pen button
    and the ink strip a PDF has, **Add page** at the end, and the paper
    button for the sheet in the middle of the view. It zooms off the same
    gesture reader as the PDF viewer, at the same rate: Ctrl/⌘ + wheel
    around the cursor, and two fingers pinching to zoom or dragging to pan
    — the only zoom gesture a tablet has, since the app turns the browser's
    own off ([ipad.md](ipad.md)). The notes beside them list each sheet
    as a row.
- **Switching.** On a page with sheets and no PDF, the notes view has two
  ways to the notebook view: **Notebook** in the page's title row, which
  stays in sight, and a sheet's **Notebook view** button, which opens at
  that sheet. The **Notes view** button in the notebook view's side bar,
  under the paper button, goes back, and so does the viewer's close
  button. View → Notebook view does both, and in the compact shell the
  bottom bar's **Notebook** and **Notes** tabs do ([ipad.md](ipad.md#the-compact-shell)).
  The choice is remembered per page in this browser and saved the moment
  it changes. A page with no choice opens in the notes view.
- **The place is kept.** A switch opens the other view at the reader's
  place: the sheet at the top of the view and how far down it. A tab
  switch away and back keeps it the same way, whichever view shows the
  sheets, and so does a new width at fit-width (a rotation, a resize).
- **+ → New notebook** makes a page with one blank A4 sheet and opens it in
  the notebook view, with its title ready to type.
- **Adding a page** works the same in both views:
  - Writing in the bottom quarter of the page's last sheet adds the next
    one right after it, so there is always paper below.
  - **Add page** at the end of the notebook view, and a sheet's **+**, add
    one after that sheet.
  - **/note** in a block's editor ("Handwritten note", under Insert) makes
    the block a sheet when nothing else is in it, and otherwise puts one
    right after it. **Add page below** in any block's handle menu does the
    same from that block.
- **A new sheet** takes the paper of the sheet nearest before it, or A4
  blank, and starts folded: its handwriting groups are its children, and
  the sheet itself shows them. Unfolding lists them with their cards,
  captions and replay buttons.
- **The paper menu** sets size (A4, Letter, A5), orientation, pattern
  (blank, ruled, grid, dots), line spacing and background (white, cream,
  grey, dark). Each choice applies to that sheet at once. *Apply to all
  pages* gives every sheet of the page that paper.
- In the notes each sheet is a row: "Page N", numbered in document order,
  or the title typed into it. A note typed under a sheet is a note about
  that page. A handwriting card jumps to its drawing and outlines the
  group, like on a PDF.
- **Text boxes** go on a sheet as on a PDF page, in both views: the
  strip's Text tool places them, and each is a row under its sheet whose
  marker shows it on the sheet ([text_boxes.md](text_boxes.md)).
- **Pictures** go on a sheet as on a PDF page, in both views
  ([pictures.md](pictures.md)). Each is a row under its sheet, with a card
  and a marker that show it on the sheet.
  - The strip's Picture button and a paste place one on the sheet in
    view: in the notebook view the sheet in the middle of the view, in the
    notes view the sheet among the notes that shows the most of itself.
  - Image files dropped on a sheet land at the drop point. On a sheet
    drawn among the notes the sheet takes the drop, and its row shows no
    drop outline.
- **Export → Annotated PDF** on a page without a PDF that has sheets gives
  them as a PDF: one page per sheet, the paper painted, the pictures drawn
  on it, the text boxes typeset over them as real text and the handwriting
  drawn over all of them as vectors.
- On the iPad a page with sheets opens in the notebook view, and a
  toolbar button shows its notes alone.
- **As a suggestion** ([ai.md](ai.md#reviewing-changes)). In Reviewing, a
  new sheet with what is drawn, typed and placed on it while it is still
  its author's own suggestion is one suggestion: its buttons are on the
  sheet's row and on a frame around the whole sheet, and its drawings get
  no frame of their own inside it. Reject of a sheet someone else drew on
  since keeps their strokes, and the drawing and the sheet above it stay;
  a Redo puts back what went and merges the strokes back in.

## Model

No schema change: sheets are blocks and properties.

| Block | Properties |
|---|---|
| A sheet: any block of a page | `sheet: <paper>`, its paper, and `collapsed: true` when it is made. Its content is its title (empty: "Page N") |
| An ink group: any block under a sheet | `ink_url`, `ink_strokes`. Its file's `space` is `{kind: "canvas", width, height}`, the sheet's frame (points from its top-left) |
| A text box: any block under a sheet | `text_box`, in the sheet's frame, and no `pdf_page`. Its content is its text ([text_boxes.md](text_boxes.md)) |
| A picture: any block under a sheet | `picture`, in the sheet's frame, and no `pdf_page`. Its content is its caption ([pictures.md](pictures.md)) |

- **Sheets are blocks** because adding a page must never lose a page.
  Two devices that each add a page while apart insert two blocks, and
  both survive a merge (fractional positions, [collab.md](collab.md)).
  A page count or a list in a property would be one value, so one side's
  page would win and the other's would be lost.
- **The order of the sheets is document order**: every block carrying
  `sheet`, at any depth, parents before children. Other blocks are notes
  and are listed like any note.
- **Ink, text boxes and pictures belong to the nearest sheet above
  them**, at any depth: the tree says which page a drawing is on, so
  there is no property to keep in step. A sheet nested under another
  sheet holds its own drawings. Moving a group, a box or a picture under
  another sheet in the notes moves it to that page. Deleting a sheet
  deletes its drawings, boxes and pictures with it, and the mirror's rule
  that an edit beats a delete keeps a sheet that someone else drew on
  meanwhile ([mirror.md](mirror.md)).
- **The view is not in the document.** Whether a page shows the notebook
  view is the reader's choice, kept per page and browser. Collaborators
  and devices each choose their own.
- **Ids.** A new notebook's sheet id follows from the page's
  (`firstSheetId`), and the id of the sheet after a sheet follows from
  that sheet's (`sheetIdAfter`). Both are an FNV-1a hash of the parts,
  prefixed `s`. So a retried creation, or two devices adding "the page
  after page 3" at once, insert the same id, and inserting an id a page
  already has changes nothing. Writing low on the last sheet adds nothing
  when the sheet after it is there already. Otherwise an id that is taken
  falls back to a random one, and so does a sheet added after a block
  that is no sheet.

### Paper

`{width, height, color, pattern, spacing, line}`: the size in points
(A4 is 595.28 × 841.89), the background as `#rrggbb`, `blank` / `ruled` /
`grid` / `dots` every `spacing` points in the `line` colour.

- Stored paper is read through `normalize_paper` / `normalizePaper`,
  never trusted. A missing or bad key takes the default's value. Sizes are
  clamped to 144–2000 pt and spacing to 12–96 pt, both rounded to
  hundredths, halves up, as `Math.round` rounds (the server uses
  `text_box`'s helpers, as pictures do), and colours are lowercase.
- A paper whose luma is under a half (`paperIsDark`: the Dark colour, or
  an imported dark one) marks its sheet `data-paper="dark"`, and a
  highlighter on it is drawn as it is rather than multiplied into the
  paper, where it would all but vanish, except over a picture, where it
  multiplies still ([handwriting.md](handwriting.md) "Client").
- The pattern's geometry is `paper_lines` / `paperLines`. Ruled paper has
  a line every `spacing`. Grid paper has the verticals, then the
  horizontals. Dot paper has a dot at each crossing, row by row. All
  offsets are `k × spacing`, strictly inside the page.
- The browser draws it as an SVG under the pictures, the text boxes and
  the ink layer (`PaperBackground`), the export as PDF operators
  (`paper_ops`), and the iPad as shape layers. All three draw from the
  same geometry, which
  `tests/shared/paper.json` pins for Python and JavaScript.
- A sheet's paper changing leaves its handwriting, its text boxes and its
  pictures where they are: points from the top-left corner. A smaller
  page may crop a drawing on screen, and the strokes stay in the file.

## Server

- `gamma/notebook.py`: `normalize_paper`, `paper_lines`, `is_sheet`,
  `document_order` (a page's flat blocks in the outline's order: each
  block before its children, siblings by position, then id), `sheets_of`
  (a page's sheets in that order, each with the blocks under it that no
  nearer sheet holds, in that order too), `sheet_text_boxes`,
  `sheet_pictures`, `paper_ops`, `placed_ops` and `notebook_pdf`.
  Document order is the order a sheet's boxes stack in. Its pictures
  stack by `z`, then in document order (`picture.stack_order`).
  `tests/shared/paper.json` `sheets` pins `sheets_of` against the
  client's `sheetsOf` and `inkBySheet`.
- `routers/export.py` `annotated_pdf`: a page without a `doc_id` that has
  sheets becomes `notebook_pdf`. Each sheet is a PDF page of its paper's
  size, in the top-left frame the notes PDF uses (`q 1 0 0 -1 0 h cm`):
  the paper, then the sheet's pictures and its text boxes with text
  (`placed_ops`), then every ink group on the sheet through
  `ink.pdf_path_ops`.
  - The pictures come first, in the order they stack, each as placed
    (`picture.pdf_ops`: the crop, the flips, the turn), its file an image
    XObject (`pdf_image.XObjectStore`). A picture whose file cannot be
    read is left out, and the store logs why.
  - The boxes are typeset over them as real, selectable text
    (`text_box.pdf_ops`, with the page's font resources).
  - Every group's band 0 is drawn before any group's band 1, and the
    graphics states the strokes set (a highlighter's multiply, a pencil's
    shades: `ink.pdf_path_resources`) go in the page's resources. So do
    the pencil's grain patterns (`ink.GrainPatterns`: one tile image per
    colour for the whole PDF), placed through the sheet's flipped frame
    (`pdf_path_ops`' `frame`).
  - `notebook_pdf` takes `(paper, [(content, text_box)], [InkFile])` per
    sheet, and `pictures` (each sheet's `sheet_pictures`, in the same
    order) with the `uploads_dir` their files are read from.
    `X-Annotations-Written` counts the boxes, pictures and groups drawn. A
    page with neither sheets nor a PDF is refused (400, "page has no
    PDF").
- The agent's `read_block` outline names a sheet ("a page of paper: the
  handwriting under it is written on it"), a group on one ("handwriting
  on the page of paper above"), a text box on one ("text box on the
  page of paper above") and a picture on one ("picture on the page of
  paper above"; `ai_context.placed_label`).
- The GoodNotes import ([import_export.md](import_export.md#goodnotes-notebooks))
  makes a notebook of a notebook whose pages are all on GoodNotes' own
  papers: a sheet per page, of its size, colour and rule colour, its
  pattern and pitch from the paper's design (`goodnotes_map.paper_of`),
  a cover a blank sheet of its colour.
- The Notability import ([import_export.md](import_export.md#notability-notes))
  makes notebooks on the server: a note with no PDF page becomes a page of
  sheets, one per Notability page, folded, each on the note's paper
  (`notability_map.paper`: its size, colour and ruling, normalized), with
  its ink groups (`canvas` space, the sheet's size), text boxes and
  pictures under it.
- The Sketchbook every new account starts with is a notebook made on the
  server too: four sheets, each with one ink group and its text boxes
  ([onboarding.md](onboarding.md#the-sketchbook)).
- The chat's agent adds a sheet (`add_sheet`) and draws or places on one
  (`draw`, `add_text_box`, `place_picture`: `sheet_id`), one block a call
  under its stamp ([ai_tools.md](ai_tools.md) "Drawing on pages").

## Client

- `notebook/notebook.js` (pure): the paper rules, `isSheet`, `sheetsOf`
  (document order, at any depth), `inkBySheet` (sheet id → the ink blocks
  it draws), `sheetOfBlock` (the nearest sheet), `paperBefore` (the paper
  a sheet added after a block gets), `stableId`, `firstSheetId`,
  `sheetIdAfter`, `newSheet` (folded), `PAPER_SIZES`.
- `notebook/sheetPlace.js` (pure): a reader's place is `{id, fy}`, a sheet
  and how far down it as a fraction of its height. Neither the padding
  around the sheets nor the gaps (or the notes) between them scale with
  the sheets, so a place kept as a scroll offset, or a ratio of one,
  drifts by them; a sheet's own box scales exactly. `placeAt(boxes, y)`
  is the place of a content height, on the nearest sheet when `y` is off
  them (its fraction then runs outside 0..1 and reads back the same way);
  `placeY(boxes, place)` is the height back, null when the sheet is gone.
  `boxes` are `{id, top, height}` in the scroller's content coordinates.
- `notebook/NotebookViewer.jsx`: `NotebookViewer` draws the notebook view,
  each sheet a `PaperBackground` under `<MarkupLayers>`
  (`markup/MarkupLayers.jsx`: the pictures, the text boxes, then the ink)
  keyed by the sheet's id instead of a page number. The layers read the
  tools from `PageToolsContext` and each sheet takes its own marks from
  App's `marks`, so a memoized sheet re-renders only for its own ink,
  boxes and pictures. A zoom is not one of those: the column carries the
  scale as `--viewer-scale`, and a sheet is `scaledPx` of its paper's size
  ([ui-design.md](ui-design.md#zoom-gestures-in-a-viewer)).
  It sizes to fit the widest sheet
  at `page-width`, else follows the viewer's zoom (`pdfScale`, from the
  buttons, Ctrl+wheel or a two-finger pinch), and keeps a point of the
  paper still across a zoom: the point under the cursor or the fingers,
  else the one at the top of the view (the buttons and fit-width). The
  gestures themselves are `shared/lib/viewerZoom.js`
  ([ui-design.md](ui-design.md#zoom-gestures-in-a-viewer)); what is here
  are the commits it hands back. `holdAt`/`applyHold` keep the held point
  as a place with its fraction across the sheet too, read off the layout
  boxes a pinch's preview transform leaves alone. At fit-width a new
  width (a rotation, a resize) holds the paper at the top of the view the
  same way. Two fingers that only travelled pan instead. It
  reports the sheet under the middle of the view and scrolls to a sheet
  and box on request, and opens at its `place` prop once its width is
  measured. `readPlace(el)` and `showPlace(el, place)` read and restore the
  place of any scroller of sheets (`.nbSheet[data-sheet-id]`): the
  notebook view's, or the notes' with sheets among them. `PaperMenu` is
  the paper panel.
- `notebook/NoteSheet.jsx`: `NoteSheet`, a sheet in the notes view, and
  `NoteSheetContext`, what App gives it besides the tools (which come
  through `PageToolsContext`): `{marks, inkOpen, onPen, onPaper,
  onPaperAll, onAddAfter, onNotebookView}`, the Map of every surface's
  marks, whether the strip is open, and the sheet actions
  (`onNotebookView(sheetId)` opens the notebook view at that sheet). It measures its
  row, draws `PaperBackground` and `<MarkupLayers>` keyed by its id, and
  hands the layers the replay's frame, drawn as a plain SVG in the ink's
  place, while its replay plays. The context is a new object on each App
  render, so the sheets among the notes re-render with App.
- `app/App.jsx`:
  - `nbSheets` are the open page's sheets. The layout comes from one
    rule, `documentView` (`documents/documentView.js`, which a tab
    group's `PagePane` shows by too), App's `docView`:
    `notebookAvailable` (App's `hasSheets`): the page has sheets and its
    document, if any, has no pane of its own (no PDF), so the notebook
    view can show them. `notebook`: the notebook view is on for the page
    (`nbViewPages`, set by `setNotebookView`, kept in localStorage
    `gamma-notebook-view:<user>@<workspace>`); `viewer` is then
    `"notebook"` and `DocumentPane` mounts `NotebookViewer` in the
    viewer's place. The viewer's close button, controls and ink strip
    show for it (`shown`), and a closed PDF's pane (`hidden`) never hides
    it. `openBlock` gives a page with sheets, no document pane and no
    saved zoom `page-width`.
  - The place: `tabScrollRef` keeps `{place}` for a page with sheets,
    read off whichever view shows them (`readSheetPlace`) when the tab is
    left and when `setNotebookView(pageId, on, place?)` switches. The
    notebook view mounts per page (`key`) and opens at it; the notes view
    restores it in a layout effect once its sheets are measured, unless a
    jump to a block is on its way. A switch also closes the compact
    shell's panel over the page.
  - In the notes view the rows get `inlineSheets`, the numbers
    `sheetNumbers` and `NoteSheetContext`. The strip shows over the notes
    (`notesInkStrip`) when the page has sheets and no viewer holds it.
  - `handleInkStroke` (`ink/useInkStrokes.js`) takes a sheet id where a
    PDF page number goes: the group's file is `newCanvasInk`, and a new
    group's block is inserted under its sheet (`applyInk`,
    `ink/useInkDocument.js`). Writing below three quarters of the last
    sheet's height (`notebook.js` `wantsSheetAfter`) calls App's
    `addSheetAfter` with `once`. A text box or a picture made on a sheet
    is inserted as the sheet's last child the same way
    (`markup/placed.js` `addPlaced`, which `useTextBoxes`' `onBoxCreate`
    and `usePictures` call).
  - A new picture without a drop point (the Picture button, a paste, an
    image the iPad app is handed) goes to `pictureTarget()`: the surface
    `pasteTarget` gives (in the notebook view the current sheet), else the
    sheet among the notes that shows the most of itself
    (`ink/useInkSurfaces.js` `visiblePart`).
  - `addSheetAfter` (right after a block), `addPageAtEnd` (after the last
    sheet), `insertSheetAt` ("/note"), `setSheetPaper` and
    `applyPaperToAll` (every sheet, at any depth) are thin `setBlocks`
    wrappers over `notebook.js`'s pure tree edits (`sheetAfterPlan` and
    `insertSheetAfter`, `blockToSheet`, `withSheetPaper`,
    `withAllSheetsPaper`), which `tests/notebook.test.mjs` covers, with
    `sheetPlace.js`.
  - `createNotebook` posts a page, then its first sheet as an op, and
    turns the notebook view on for it.
  - The notes' ink card, a text box's marker, and a picture's marker and
    card jump through `showOnPage` to the mark: in the notebook view on
    the viewer (`nbScrollRef`), in the notes view on the sheet in the
    notes (unfolded into view).
- `editor/BlockTree.jsx` numbers the sheets in the notes (an untitled
  sheet reads "Page N"), draws a `NoteSheet` in a sheet's row when
  `inlineSheets`, keeps a press on it from opening the editor, and offers
  "Add page below" in the handle menu. A row shows no drop outline for a
  drag of image files over the sheet it draws (`markup/pictureUpload.js`
  `picturesDrag`): the sheet's picture layer takes that drop in the
  capture phase (`markup/PictureLayer.jsx`). `editor/slashCommands.js` has
  `/note` (a command's own name ranks before words that mention it, so
  it comes before the callout and the links). `/page` is a new page
  inside the open one, linked where it was typed
  ([home_library.md](home_library.md#sub-pages)); "page" is among `/note`'s
  words, so typing "/page" lists the sheet too, after the new page.

## Not built yet

- Reordering sheets from the notebook view (the notes can move them),
  and inserting a sheet between two others there (in the notes, Add page
  below does).
- Drawing a sheet in the Markdown export and the notes PDF as a page: its
  groups export as drawings, like any group's, its pictures as pictures,
  and its text boxes as notes.
- Templates beyond the four patterns (music staves, Cornell margins),
  and a paper image. A Notability template paper comes in as plain paper
  of its colour.
- Virtualizing a long notebook's sheets. Every sheet mounts, which suits
  notebooks of tens of pages.
