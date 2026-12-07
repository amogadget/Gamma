# Copying notes: Markdown for other apps, the notes as they are for Gamma

The question (November 2026): can a copy of whole notes paste readably into
other apps and come back into Gamma with everything it had, and could Gamma
simply read its blocks back from the Markdown it copied? What Gamma does
now is in [dev/ui-design.md](../dev/ui-design.md#copying-and-pasting-notes).

## What Gamma did before

A copy of notes wrote one `text/plain` outline (one `- ` per note, a note's
further lines and its sub-notes both indented two spaces) and remembered it
in the tab (`sourceCopy.js`, an exact-text match). A paste offered a
chooser whose first choice was Text; its Blocks choice sent the outline to
`POST /api/markdown-blocks`, read as Gamma's own outline only when the tab
still remembered it. Driven in a browser and against the endpoint:

- Enter on the chooser put the whole outline into one note as a list.
- In the same tab, plain notes came back exactly, but a note whose own text
  was a list (`- item1` / `- item2`) came back split: `item2` a sub-note.
- In another tab, a window or after a reload, every note gained a bullet
  (`alpha` came back as `- alpha`).
- Properties never came back (highlight places and colours, handwriting,
  pictures, text boxes, recordings, links).

## Why Markdown alone cannot carry notes

- The same text describes two trees. `- - item1\n  - item2\n  - bee kid`
  is a note whose text is a two-item list with a sub-note, or a list of
  three; CommonMark reads the latter. A plain note `alpha` and a list note
  `- alpha` write the same line. The synced vault's Markdown has the same
  limit (`backend/tests/test_md_lens.py`).
- "This is Gamma's outline" is not in the text; only a file header tells
  the readable export's shape (`readable_outline`), and a clipboard has none.
- Properties have no text.
- Visible markers (block ids as `^id`, Logseq's `key:: value`, HTML
  comments) would fix the first two at the cost of clutter in every other
  app, and still carry no properties.

Markdown inference stays the reader for other apps' text.

## How comparable apps carry their own data

- Notion writes `text/plain`, `text/html` ending in `<!-- notionvc: id -->`,
  and `text/_notion-blocks-v3-production`; a paste matches the id, else falls
  back to the text and HTML. ([rea.tools](https://rea.tools/showcase/notion/),
  [mech2cs](https://blog.mech2cs.com/posts/understanding-clipboard))
- VS Code writes `vscode-editor-data` (versioned JSON) beside the text, and
  keeps the same metadata in memory, used only when the pasted text equals
  the last copy (`InMemoryClipboardMetadataManager`,
  [clipboardUtils.ts](https://raw.githubusercontent.com/microsoft/vscode/main/src/vs/editor/browser/controller/editContext/clipboardUtils.ts)).
  Gamma took the type, and kept its tab memory for the paste chooser's
  Blocks row only: as a silent fallback it turned the same words copied
  another way (a note's rendered text) into a paste of notes.
- Google Docs writes a custom DataTransfer type from a trusted copy event
  through `execCommand("copy")`; Figma hides base64 data in `text/html`
  attributes so it crosses between browser and native app.
  ([alexharri.com](https://alexharri.com/blog/clipboard))
- Logseq checks its in-memory copied blocks first, then the web custom
  format `web application/logseq` through `navigator.clipboard.read()`
  ([paste.cljs](https://raw.githubusercontent.com/logseq/logseq/master/src/main/frontend/handler/paste.cljs)).

## Platform facts that shaped it

- Only a copy event writes a custom type: `setData` on its DataTransfer,
  from the browser's own event or a hidden textarea's `execCommand("copy")`
  inside the gesture. The async clipboard writes text, HTML and images, and
  web custom formats only in secure contexts behind a read permission
  ([Chrome](https://developer.chrome.com/blog/web-custom-formats-for-the-async-clipboard-api),
  [pickling explainer](https://github.com/w3c/editing/blob/gh-pages/docs/clipboard-pickling/explainer.md)).
  Gamma is often reached over plain HTTP, so the copy event it is.
- Chromium keeps custom types in one OS format ("Chromium Web Custom MIME
  Data Format", [clipboard_format_type_win.cc](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/ui/base/clipboard/clipboard_format_type_win.cc)),
  so they cross tabs, windows and Chromium apps. Ctrl+Shift+V pastes plain
  text only.
- WebKit (Safari, the iPad app) exposes custom types to the same origin only
  ([webkit.org](https://webkit.org/blog/8170/clipboard-api-improvements/));
  the iPad app keeps one origin, `http://127.0.0.1:<port>`.
- Firefox keeps custom types within Firefox
  ([bug 860857](https://bugzilla.mozilla.org/show_bug.cgi?id=860857)).
- Paste targets: Word, Docs, Gmail and Outlook take `text/html` when there
  is one; VS Code, terminals and Obsidian (by default it converts HTML) take
  text. Gamma writes no HTML for notes, so Markdown targets get Markdown.

## What was chosen, and what was not

Chosen: two flavours in one copy event, `text/plain` (the outline, one plain
note as its own text) and `application/x-gamma-blocks` (versioned JSON of
the notes and the properties a copy carries, no ids, opaque place tokens);
read as untrusted on paste; one rule of what a copy keeps, shared with
Duplicate.

Not chosen:
- Smarter Markdown (a `* ` bullet for notes, `- ` for a note's own lists):
  it fixes the split list in the fallback, changes what other apps get, and
  carries no properties. Worth revisiting with the readable export.
- JSON in `text/html` (Figma's way): it persists ids and properties into
  mail and documents, sanitisers drop empty spans, and it forces HTML onto
  Markdown targets.
- Web custom formats through `navigator.clipboard.read()`: secure contexts
  only, a permission prompt (a native one in Electron), Chromium only.
- A server-side decoder that also copies uploads between workspaces on the
  strength of the clipboard: anything on the clipboard is forgeable, so it
  would let a forged payload copy private files.
- Ids or a cut carried on the clipboard: forgeable, and an inserted id that
  exists in Recently deleted is treated as a move (`backend/gamma/ops.py`).

## Still open

Device checks: a copy in Chrome pasted into the desktop app (expected, from
the shared format name); Safari and the iPad with Cmd+V and no editor (the
`beforepaste` route) and with Paste and Match Style; custom types in the
Android WebView (Gboard's clipboard strip inserts through the IME, with no
paste event). Pictures, handwriting and recordings between workspaces stay
behind (the lossless route is Copy to workspace). A cut pastes as a copy.
