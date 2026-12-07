// The dialog that takes back several of the AI's changes at once
// (chat/RevertChanges.jsx), drawn on the server's renderer: the component
// bundled with React by esbuild (vite's), and with the Reading store
// (editor/pageReading.js) it reads, so the test sets a page to Reading in
// the bundle's own copy. A change on a page the account set to Reading is
// neither ticked nor taken back: its box is disabled and says why.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

async function load() {
  const { build } = await import("esbuild");
  const root = fileURLToPath(new URL("..", import.meta.url));
  const entry = [
    'import React from "react";',
    'import { renderToStaticMarkup } from "react-dom/server";',
    'import RevertChanges from "./src/chat/RevertChanges.jsx";',
    'export { pageReading } from "./src/editor/pageReading.js";',
    "export const render = (props) => renderToStaticMarkup(React.createElement(RevertChanges, props));",
  ].join("\n");
  const out = await build({ stdin: { contents: entry, resolveDir: root, loader: "js" }, bundle: true, write: false,
    format: "esm", platform: "node", jsx: "automatic", loader: { ".css": "empty" }, logLevel: "silent",
    // React's CommonJS asks for node's own modules
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' } });
  // the modules it imports reach for the window as they load
  globalThis.window ??= Object.assign(new EventTarget(), { location: new URL("http://gamma.test/"), fetch: globalThis.fetch });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "revert-changes-"));
  const file = path.join(dir, "dialog.mjs");
  fs.writeFileSync(file, out.outputFiles[0].text);
  try {
    return await import(pathToFileURL(file).href);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const edit = (id, page) => ({ kind: "edit", tool: "edit_block", block_id: id, page_id: page,
  summary: "Edited a note", revert: { before: "a", after: "b" } });
const boxes = (html) => [...html.matchAll(/<label class="docPickerItem revertDialogRow[^"]*"[^>]*>\s*<input[^>]*>/g)].map((m) => m[0]);

test("a change on a page set to Reading is neither ticked nor offered; the others are", async () => {
  const { pageReading, render } = await load();
  pageReading.knowReading("locked", true);
  const messages = [
    { id: "q", role: "user", text: "tidy both pages" },
    { id: "r1", role: "ai", text: "Done", actions: [edit("b1", "open"), edit("b2", "locked")] },
  ];
  const html = render({ messages, fromId: "r1", onReverted: () => {}, onClose: () => {} });
  // newest first: the locked page's change, then the open one's
  const [locked, open] = boxes(html);
  assert.ok(/title="This page is set to Reading"/.test(locked), "the locked row says why");
  assert.ok(/disabled/.test(locked) && !/checked/.test(locked), "its box is disabled and not ticked");
  assert.ok(/checked/.test(open) && !/disabled/.test(open) && !/title=/.test(open));
  assert.ok(html.includes(">Undo 1 change<"), "Undo takes the open page's change alone");
});
