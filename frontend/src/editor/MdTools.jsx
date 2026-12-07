// In-place editing tools for the rendered notes: the image hover toolbar
// (drag-resize writing the Obsidian `![alt|300]` size, caption = the alt
// text, lightbox, delete) and the table hover controls (add/delete row &
// column, alignment). Selecting, moving and deleting a whole image / table /
// diagram is the object frame around them, MdObject.jsx. Every operation is
// a text transform on the block's markdown source — scanImages / scanTables
// (mdScan.js) locate the nth rendered construct so the components can
// address "their" source range without a position map from the renderer.
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { parseTable, scanImages, scanTables, serializeTable, tablePipe } from "./mdScan";
import { ContextMenu, MenuItem } from "../shared/ui/Menus";
import { ObjectMenuButton, useObjectMenu } from "./MdObject";
import { doublePress, DRAG_MIN } from "../shared/ui/press.js";
import { Lightbox } from "../shared/ui/Lightbox";
import { ResizeGrips, useDragResize } from "../shared/ui/ResizeGrip";
import { Segmented } from "../settings/SettingsKit";
import { t } from "../shared/i18n/i18n.js";
import { guideEvents } from "../guide/events.js";
import { copyText } from "../shared/lib/utils";
import { saveLinkClick } from "../shared/lib/saveFile.js";
import { composing } from "../shared/lib/hotkeys.js";
import TableCellField from "./TableCellField";
import {
  AlignCenterIcon, AlignLeftIcon, AlignRightIcon, CaptionIcon, CopyIcon, DownloadIcon,
  GridIcon, PlusIcon, Trash2Icon, ZoomInIcon,
} from "../shared/ui/Icons";

// --------------------------------------------------------- source transforms

// actions: "width" (payload px, 0 clears), "alt" (payload caption), "delete".
// Returns the new content, or null when the nth image can't be located (the
// scan and the render disagree — e.g. hand-written <img> html): no-op beats
// corrupting the wrong range.
export function applyImageEdit(content, idx, action, payload) {
  const im = scanImages(content)[idx];
  if (!im) return null;
  // Edits write the Obsidian form (`![alt|300](url)`, `![alt\|300](url)` in
  // a table's cell). A Logseq `{:width N}` after the image is inside its
  // range, so it goes too.
  const pipe = tablePipe(content, im.from);
  const rebuild = (alt, width) =>
    `![${alt}${width ? `${pipe}${width}` : ""}](${im.url})`;
  if (action === "width") {
    const w = Math.round(Number(payload) || 0);
    return content.slice(0, im.from) + rebuild(im.alt, w) + content.slice(im.to);
  }
  if (action === "alt") {
    // "|" is the size separator, "[]" and newlines break the construct.
    const alt = String(payload || "").replace(/[[\]|\n]/g, " ").replace(/\s+/g, " ").trim();
    return content.slice(0, im.from) + rebuild(alt, im.width) + content.slice(im.to);
  }
  if (action === "delete") {
    let out = content.slice(0, im.from) + content.slice(im.to);
    const ls = out.lastIndexOf("\n", im.from - 1) + 1;
    let le = out.indexOf("\n", ls);
    if (le === -1) le = out.length;
    if (!out.slice(ls, le).trim()) out = out.slice(0, ls) + out.slice(Math.min(le + 1, out.length));
    return out.replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "");
  }
  return null;
}

// ops: {type:"addRow",at} {type:"delRow",at} (at = body index),
// {type:"addCol",at} {type:"delCol",at}, {type:"align",col,dir},
// {type:"moveRow",from,to} {type:"moveCol",from,to} (body/col indices),
// {type:"setCell",row,col,text} (row 0 = header, text already \|-escaped).
export function applyTableEdit(content, idx, op) {
  const t = scanTables(content)[idx];
  if (!t || !t.editable) return null;
  // The whole table goes, and the blank lines it leaves close up.
  const withoutTable = () => (content.slice(0, t.from) + content.slice(t.to))
    .replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  if (op.type === "deleteTable") return withoutTable();
  const tbl = parseTable(content.slice(t.from, t.to));
  const clampAt = (at, len) => Math.max(0, Math.min(len, at));
  switch (op.type) {
    case "addRow":
      tbl.body.splice(clampAt(op.at, tbl.body.length), 0, Array(tbl.header.length).fill(""));
      break;
    case "delRow":
      if (op.at < 0 || op.at >= tbl.body.length) return null;
      tbl.body.splice(op.at, 1);
      break;
    case "addCol": {
      const at = clampAt(op.at, tbl.header.length);
      tbl.header.splice(at, 0, "");
      tbl.aligns.splice(at, 0, null);
      tbl.body.forEach((r) => { while (r.length < tbl.header.length - 1) r.push(""); r.splice(at, 0, ""); });
      break;
    }
    case "delCol": {
      if (tbl.header.length <= 1) return withoutTable(); // the last column: the table goes
      if (op.at < 0 || op.at >= tbl.header.length) return null;
      tbl.header.splice(op.at, 1);
      tbl.aligns.splice(op.at, 1);
      tbl.body.forEach((r) => r.splice(op.at, 1));
      break;
    }
    case "align":
      if (op.col < 0 || op.col >= tbl.header.length) return null;
      tbl.aligns[op.col] = op.dir;
      break;
    case "moveRow": {
      const { from, to } = op;
      if (from < 0 || from >= tbl.body.length || to < 0 || to >= tbl.body.length || from === to) return null;
      const [row] = tbl.body.splice(from, 1);
      tbl.body.splice(to, 0, row);
      break;
    }
    case "moveCol": {
      const { from, to } = op;
      if (from < 0 || from >= tbl.header.length || to < 0 || to >= tbl.header.length || from === to) return null;
      const mv = (arr) => { const [x] = arr.splice(from, 1); arr.splice(to, 0, x); };
      mv(tbl.header);
      mv(tbl.aligns);
      tbl.body.forEach((r) => { while (r.length < tbl.header.length) r.push(""); mv(r); });
      break;
    }
    case "setCell": {
      const txt = String(op.text ?? "");
      if (op.col < 0 || op.col >= Math.max(tbl.header.length, 1)) return null;
      if (op.row === 0) {
        tbl.header[op.col] = txt;
      } else {
        const r = tbl.body[op.row - 1];
        if (!r) return null;
        while (r.length <= op.col) r.push("");
        r[op.col] = txt;
      }
      break;
    }
    default:
      return null;
  }
  return content.slice(0, t.from) + serializeTable(tbl) + content.slice(t.to);
}

// Pretty-print every editable table in the content (used when raw block
// editing ends, so hand-typed tables come out aligned). Returns the new
// content, or null when nothing changed. Replacements run back-to-front so
// earlier tables' offsets stay valid.
export function formatTables(content) {
  const tables = scanTables(content);
  let out = content, changed = false;
  for (let i = tables.length - 1; i >= 0; i -= 1) {
    const t = tables[i];
    if (!t.editable) continue;
    const src = content.slice(t.from, t.to);
    const pretty = serializeTable(parseTable(src));
    if (pretty !== src) {
      out = out.slice(0, t.from) + pretty + out.slice(t.to);
      changed = true;
    }
  }
  return changed ? out : null;
}

// Clipboard text/html that IS a single table (Excel / Google Sheets / our own
// rendered-table copy) → a pretty markdown table; null when the html carries
// anything beyond that one table (a rich-text paste shouldn't lose content).
export function htmlTableToMarkdown(html) {
  let doc;
  try { doc = new DOMParser().parseFromString(html, "text/html"); } catch { return null; }
  const tables = doc.querySelectorAll("table");
  if (tables.length !== 1) return null;
  const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
  if (norm(doc.body?.textContent) !== norm(tables[0].textContent)) return null;
  const rows = Array.from(tables[0].querySelectorAll("tr")).map((tr) =>
    Array.from(tr.children)
      .filter((c) => c.tagName === "TD" || c.tagName === "TH")
      .map((td) => norm(td.textContent).replace(/\|/g, "\\|")));
  if (rows.length < 1 || !rows[0].length) return null;
  return serializeTable({ header: rows[0], aligns: rows[0].map(() => null), body: rows.slice(1) });
}

// Tab-separated plain text (spreadsheet cells copied without an html flavor,
// CSV tools, terminals) → a pretty markdown table. Deliberately strict — ≥2
// rows, every row the same tab count, none tab-indented — so tab-indented
// code or prose with a stray tab can never be mistaken for a table.
export function tsvToMarkdown(text) {
  const lines = (text || "").replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines.length < 2) return null;
  const tabs = lines.map((l) => (l.match(/\t/g) || []).length);
  if (tabs[0] < 1 || tabs.some((n) => n !== tabs[0])) return null;
  if (lines.some((l) => /^\t/.test(l))) return null;
  const rows = lines.map((l) => l.split("\t").map((c) => c.trim().replace(/\|/g, "\\|")));
  return serializeTable({ header: rows[0], aligns: rows[0].map(() => null), body: rows.slice(1) });
}

// ------------------------------------------------------------------ MdImage

// A rendered ![alt](url), centred on its row: click zooms (shared/ui/Lightbox), and
// with onEdit a hover toolbar (caption / download / delete) plus a drag grip
// on each side that writes the `|width` back into the source. The alt text doubles as a visible
// caption, Obsidian-style — no new syntax. Spans only: images live inside <p>.
export function MdImage({ src, alt, width, idx, onEdit }) {
  const [zoomed, setZoomed] = useState(false);
  const [caption, setCaption] = useState(null); // null | draft text
  const imgRef = useRef(null);
  const { dragW, gripProps } = useDragResize({
    measure: () => imgRef.current?.getBoundingClientRect().width,
    // The room to grow into: the note's column, past the object frame
    // (MdObject, fit-content — it would bound the picture to its own width).
    bound: () => {
      const wrap = imgRef.current?.closest(".mdImgWrap");
      const outer = wrap?.parentElement?.classList.contains("mdObject") ? wrap.parentElement : wrap;
      return outer?.parentElement;
    },
    onCommit: (w) => onEdit(idx, "width", w),
  });

  const stop = (e) => e.stopPropagation();
  const w = dragW != null ? dragW : (width ? Number(width) : null);

  function commitCaption(text) {
    setCaption(null);
    if (text !== (alt || "")) onEdit(idx, "alt", text);
  }

  return (
    <span className="mdImgWrap">
      <span className="mdImgFrame">
        <img
          ref={imgRef}
          className="mdImg"
          src={src}
          alt={alt || ""}
          width={w || undefined}
          draggable={false}
          // Editable: the press selected the object (its frame) and a drag
          // moves it, so zoom is a double-click or double tap (or the
          // toolbar). Read-only: a click zooms.
          onClick={onEdit ? undefined : (e) => { e.stopPropagation(); setZoomed(true); }}
          {...doublePress(onEdit ? (e) => { e.stopPropagation(); setZoomed(true); } : null)}
        />
        {onEdit ? (
          <span className="mdImgTools" onMouseDown={stop} onClick={stop}>
            <button type="button" className="ctlBtn" title={t("Zoom")}
              onClick={() => setZoomed(true)}><ZoomInIcon /></button>
            <button type="button" className="ctlBtn" title={alt ? t("Edit caption") : t("Add caption")}
              onClick={() => setCaption(alt || "")}><CaptionIcon /></button>
            <a className="ctlBtn" title={t("Download")} href={src} download onClick={saveLinkClick(src)}><DownloadIcon /></a>
            <button type="button" className="ctlBtn danger" title={t("Remove image")}
              onClick={() => onEdit(idx, "delete")}><Trash2Icon /></button>
            <ObjectMenuButton />
          </span>
        ) : null}
        {onEdit ? <ResizeGrips gripProps={gripProps} /> : null}
      </span>
      {caption != null ? (
        <input
          className="mdImgCaptionInput"
          autoFocus
          value={caption}
          placeholder={t("Caption…")}
          onChange={(e) => setCaption(e.target.value)}
          onMouseDown={stop}
          onClick={stop}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (composing(e)) return;
            if (e.key === "Enter") commitCaption(caption);
            else if (e.key === "Escape") setCaption(null);
          }}
          onBlur={() => { if (document.hasFocus()) commitCaption(caption); }}
        />
      ) : alt ? (
        <span className="mdImgCaption">{alt}</span>
      ) : null}
      {zoomed ? <Lightbox src={src} alt={alt || ""} caption={alt} onClose={() => setZoomed(false)} /> : null}
    </span>
  );
}

// --------------------------------------------------------------- MdTableWrap

// Wrapper around every rendered table: a horizontal scroller, and with onEdit
// the Notion-style controls — "+" strips on the right/bottom edges, small
// handles above the hovered or touched column / left of its row opening a menu
// (insert, align, delete), and click-a-cell in-place editing in the note's
// own editor (TableCellField: Tab/Shift-Tab and the arrow keys move between
// cells, Enter commits, Esc cancels; every commit re-serializes the table
// pretty-printed). Handle positions are measured from the live DOM
// at hover time, so the source mapping stays purely index-based. `model` is
// the parsed source table (cells stay raw markdown, not rendered text).
//
// A cell commit rewrites the block content, which remounts this component
// (BlockMarkdown rebuilds its element tree per render, same as the task
// checkboxes) — so a Tab-move records where to resume in this module-level
// map, keyed by block id + table index, and the mount effect reopens there.
// An open cell is in it too, so a rewrite from elsewhere (a collaborator's
// edit of the note) reopens it. How the cell opens is openCell's `how`: a
// click's `at` ({dx, dy} from the cell's corner), or a key's `select`.
const _tableEditSession = new Map(); // editKey → {row, col, at?, select?}
// The block editor's table widget hands a press on one of its cells here as
// the editor closes, so the table rendered in its place opens on that cell.
export function openTableCell(editKey, cell) { _tableEditSession.set(editKey, cell); }

// Blocks that just got a table from /table or a paste, and where in the
// block it went: when that table first renders as an editable one, the guide
// hears "table.created" — the tables tip comes up beside the table the
// user made, never merely for opening a page that has one. `source` is the
// block's text before the insert at `at`; the tables starting before `at`
// give the new table's index.
const _madeTables = new Map(); // block id → index of the new table in it
export function noteTableMade(blockId, source, at) {
  _madeTables.set(blockId, scanTables(source || "").filter((tb) => tb.from < at).length);
}
// The table made most recently (its editKey) carries data-guide-recent, so
// the guide's table anchors pick that one (anchors.js, pick: "recent"), not
// the page's first table.
let _recentTable = null;
const _recentListeners = new Set();
const subscribeRecentTable = (fn) => { _recentListeners.add(fn); return () => _recentListeners.delete(fn); };
const recentTable = () => _recentTable;

export function MdTableWrap({ idx, onEdit, model, editKey, refLabels, children }) {
  const wrapRef = useRef(null);
  const [hover, setHover] = useState(null); // {col,row,colX,rowY}
  const [menu, setMenu] = useState(null); // {x,y,kind,at}
  const [cellEdit, setCellEdit] = useState(null); // {row,col,text,rect,at,select}
  // The open cell and its text as typed, {row, col, text}: what a commit,
  // or the table going away with the cell open, writes.
  const open = useRef(null);
  const live = useRef(null);
  live.current = { model, onEdit };
  const [drag, setDrag] = useState(null); // drop-line: {kind, x|y, top/left, size}
  // The corner handle selects the whole table and opens its menu. Inside an
  // MdObject frame (the notes) that is the object menu — source, move, copy,
  // delete — and the frame owns the selection + Delete key; elsewhere (an
  // embed card) a small copy / delete menu of its own.
  const objectMenu = useObjectMenu();
  const editable = !!onEdit;
  useEffect(() => {
    if (!editable) return;
    const blockId = editKey?.slice(0, editKey.lastIndexOf(":"));
    if (editKey && _madeTables.get(blockId) === idx) {
      _madeTables.delete(blockId);
      _recentTable = editKey;
      _recentListeners.forEach((fn) => fn());
      guideEvents.emit("table.created");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable]);
  const recentKey = useSyncExternalStore(subscribeRecentTable, recentTable);
  const recent = !!editKey && recentKey === editKey;
  const dragRef = useRef(null); // {kind, at, from, startX, startY, moved, to}

  const stop = (e) => e.stopPropagation();
  const pick = (op) => { setMenu(null); onEdit(idx, op); };

  // A cell's markdown in the source, and the same \|-unescaped for editing.
  const cellRaw = (row, col) => {
    const m = live.current.model;
    return (m && (row === 0 ? m.header[col] : m.body[row - 1]?.[col])) || "";
  };
  const cellSource = (row, col) => cellRaw(row, col).replace(/\\\|/g, "|");
  // Where the field goes: over the cell, and `room` the width from the
  // cell's left edge to the right of the column the table lays out in;
  // `x` / `y` the cell's corner on the screen.
  const measureCell = (row, col) => {
    const wrap = wrapRef.current;
    const cell = wrap?.querySelector("table")?.rows[row]?.cells[col];
    if (!cell || !wrap) return null;
    const wr = wrap.getBoundingClientRect();
    const cr = cell.getBoundingClientRect();
    const column = (wrap.closest(".mdObject") || wrap).parentElement;
    const room = (column?.getBoundingClientRect().right ?? wr.right) - cr.left;
    return { left: cr.left - wr.left, top: cr.top - wr.top, width: cr.width, height: cr.height, room, x: cr.left, y: cr.top };
  };
  // Open a cell's field. `how`: {at} a click's point in the cell, the caret
  // going there; {select: true} (a key moved here) its whole text selected;
  // neither, the caret at its end (a rewrite reopened it under the typing).
  const openCell = (row, col, how = {}) => {
    const rect = measureCell(row, col);
    if (!rect) return;
    const text = cellSource(row, col);
    _tableEditSession.set(editKey, { row, col });
    open.current = { row, col, text };
    const at = how.at ? { x: rect.x + how.at.dx, y: rect.y + how.at.dy } : null;
    setCellEdit({ row, col, text, rect, at, select: !!how.select });
  };
  const nextCell = (ce, back) => {
    const nCols = model?.header.length || 1;
    const nCells = nCols * ((model?.body.length || 0) + 1);
    const p = ce.row * nCols + ce.col + (back ? -1 : 1);
    return p < 0 || p >= nCells ? null : { row: Math.floor(p / nCols), col: p % nCols };
  };
  // An arrow key's cell, as in a spreadsheet: ↑ / ↓ step a row (the field
  // is one line, they have nothing else to do), ← / → a column once the
  // caret is at that end of the text or the whole text is selected, as a
  // cell opens. None past the table's edge or with a modifier, which keeps
  // the field's own (Shift selects, Ctrl / Alt / Cmd jump).
  const arrowCell = (e, editor, ce) => {
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return null;
    const { selectionStart: a, selectionEnd: b, value } = editor;
    const all = a === 0 && b === value.length;
    const step = {
      ArrowUp: [-1, 0], ArrowDown: [1, 0],
      ArrowLeft: all || b === 0 ? [0, -1] : null,
      ArrowRight: all || a === value.length ? [0, 1] : null,
    }[e.key];
    if (!step) return null;
    const row = ce.row + step[0], col = ce.col + step[1];
    const nRows = (model?.body.length || 0) + 1, nCols = model?.header.length || 1;
    return row >= 0 && row < nRows && col >= 0 && col < nCols ? { row, col } : null;
  };
  // Write a cell's text into the source: one line, its pipes escaped.
  // Whether it changed anything (the rewrite then remounts the table).
  const writeCell = ({ row, col, text }) => {
    const txt = text.replace(/\n/g, " ").trim().replace(/\|/g, "\\|");
    if (txt === cellRaw(row, col)) return false;
    live.current.onEdit(idx, { type: "setCell", row, col, text: txt });
    return true;
  };
  // Commit the open cell; `next` = cell to reopen after the rewrite: a key's
  // (Tab, an arrow), its text selected, or a press's, with its `at`.
  const commitCell = (next) => {
    const o = open.current;
    if (!o) return;
    open.current = null;
    guideEvents.emit("table.edited");
    setCellEdit(null);
    const how = next?.at ? { at: next.at } : { select: true };
    if (next) _tableEditSession.set(editKey, { row: next.row, col: next.col, ...how });
    else _tableEditSession.delete(editKey);
    // no rewrite → no remount; move on directly
    if (!writeCell(o) && next) openCell(next.row, next.col, how);
  };
  const cancelCell = () => {
    open.current = null;
    _tableEditSession.delete(editKey);
    setCellEdit(null);
  };
  const cellKey = (e, editor) => {
    if (e.key === "Enter") { e.preventDefault(); commitCell(null); }
    else if (e.key === "Escape") { e.preventDefault(); cancelCell(); }
    else if (e.key === "Tab") { e.preventDefault(); commitCell(nextCell(cellEdit, e.shiftKey)); }
    else {
      const next = arrowCell(e, editor, cellEdit);
      if (next) { e.preventDefault(); commitCell(next); }
    }
  };
  // Resume the cell a rewrite remounted the table on, or the one the block
  // editor's table widget handed over. And a table that goes away with a
  // cell open writes the cell all the same: the row's editor opening over
  // it on a press in the note's text keeps the focus where it was, so the
  // field never blurs. Its session then waits for a table mounting here at
  // once (a rewrite's), and ends if none does.
  useEffect(() => {
    if (!onEdit || !editKey) return undefined;
    // The session this table took up, until its field opens (a frame on:
    // the cell is measured once laid out).
    let resuming = _tableEditSession.get(editKey);
    if (resuming) {
      _tableEditSession.set(editKey, { ...resuming });
      requestAnimationFrame(() => {
        if (resuming) openCell(resuming.row, resuming.col, resuming);
        resuming = null;
      });
    }
    return () => {
      const typed = open.current;
      const left = typed ? { row: typed.row, col: typed.col } : resuming && { ...resuming };
      open.current = null;
      resuming = null;
      if (!left) return;
      if (typed) writeCell(typed);
      _tableEditSession.set(editKey, left);
      setTimeout(() => { if (_tableEditSession.get(editKey) === left) _tableEditSession.delete(editKey); });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The cell a press or click on the table's text is on, or null.
  const cellAt = (e) => {
    if (!onEdit || !model || e.button !== 0) return null;
    const cell = e.target.closest?.("td,th");
    if (!cell || !wrapRef.current?.contains(cell) || e.target.closest("button, input, a")) return null;
    return { row: cell.closest("tr").rowIndex, col: cell.cellIndex };
  };
  // The block row starts RAW editing on mousedown — a press on a cell stops
  // there (this wrapper is deeper, its mousedown bubbles first), so a drag
  // over the table's text selects it like any text, and a click (a press
  // that did not move) edits the cell in place instead of dropping into the
  // markdown source. With a cell open, a press on another moves the field
  // there at once: a commit's rewrite remounts the table, and the click
  // would land on the table it replaced.
  const pressAt = useRef(null); // {x, y} of the press on a cell the click ends
  // Where in its cell a press or click is: the caret's place as it opens.
  const pointIn = (e) => {
    const r = e.target.closest("td,th").getBoundingClientRect();
    return { dx: e.clientX - r.left, dy: e.clientY - r.top };
  };
  function onCellMouseDown(e) {
    const pos = cellAt(e);
    pressAt.current = pos ? { x: e.clientX, y: e.clientY } : null;
    if (!pos) return;
    e.stopPropagation();
    if (!cellEdit) return;
    e.preventDefault();
    commitCell({ ...pos, at: pointIn(e) });
  }
  function onCellClick(e) {
    const pos = cellAt(e), at = pressAt.current;
    pressAt.current = null;
    if (!pos || !at || cellEdit || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (Math.hypot(e.clientX - at.x, e.clientY - at.y) >= DRAG_MIN) return; // a drag: it selected text
    openCell(pos.row, pos.col, { at: pointIn(e) });
  }
  const counts = () => {
    const table = wrapRef.current?.querySelector("table");
    return {
      nCols: table?.rows[0]?.cells.length || 1,
      nBody: Math.max(0, (table?.rows.length || 1) - 1),
    };
  };

  // Dragging a handle pill moves its column/row directly (a plain click still
  // opens the menu): track the pointer, show a drop line at the nearest
  // boundary, apply one moveCol/moveRow op on release. The op remounts this
  // component (content rewrite), which is fine — the drag is already over.
  function slotForCol(clientX) {
    const cells = [...(wrapRef.current?.querySelector("table")?.rows[0]?.cells || [])];
    let s = 0;
    for (const c of cells) {
      const r = c.getBoundingClientRect();
      if (clientX > r.left + r.width / 2) s++;
    }
    return { s, cells };
  }
  function slotForRow(clientY) {
    const rows = [...(wrapRef.current?.querySelector("table")?.rows || [])].slice(1);
    let s = 0;
    for (const r of rows) {
      const rr = r.getBoundingClientRect();
      if (clientY > rr.top + rr.height / 2) s++;
    }
    return { s, rows };
  }
  const handleDown = (kind) => (e) => {
    if (e.button !== 0 || !hover) return;
    e.preventDefault();
    e.stopPropagation();
    // preventDefault suppresses the natural blur-on-click-elsewhere; restore
    // it so a later Ctrl+Z reaches the block undo, not a stale input.
    document.activeElement?.blur?.();
    dragRef.current = {
      kind,
      at: kind === "col" ? hover.col : hover.row,
      from: kind === "col" ? hover.col : hover.row - 1,   // body index for rows
      startX: e.clientX, startY: e.clientY, moved: false, to: null,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  function handleDragMove(e) {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) < DRAG_MIN) return;
    d.moved = true;
    const wrap = wrapRef.current;
    const table = wrap?.querySelector("table");
    if (!table || d.from < 0) return;                     // header row: menu only
    const wr = wrap.getBoundingClientRect();
    const tb = table.getBoundingClientRect();
    if (d.kind === "col") {
      const { s, cells } = slotForCol(e.clientX);
      if (!cells.length) return;
      d.to = Math.min(s > d.from ? s - 1 : s, cells.length - 1);
      const x = (s === 0 ? cells[0].getBoundingClientRect().left
        : cells[s - 1].getBoundingClientRect().right) - wr.left;
      setDrag({ kind: "col", x, top: tb.top - wr.top, size: tb.height });
    } else {
      const { s, rows } = slotForRow(e.clientY);
      if (!rows.length) return;
      d.to = Math.min(s > d.from ? s - 1 : s, rows.length - 1);
      const y = (s === 0 ? rows[0].getBoundingClientRect().top
        : rows[s - 1].getBoundingClientRect().bottom) - wr.top;
      setDrag({ kind: "row", y, left: tb.left - wr.left, size: tb.width });
    }
  }
  function handleUp(e) {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d) return;
    if (!d.moved) {                                       // click: open the menu
      setMenu({ x: e.clientX, y: e.clientY, kind: d.kind, at: d.at });
      return;
    }
    if (d.to != null && d.from >= 0 && d.to !== d.from) {
      onEdit(idx, d.kind === "col"
        ? { type: "moveCol", from: d.from, to: d.to }
        : { type: "moveRow", from: d.from, to: d.to });
    }
  }
  const cancelDrag = () => { dragRef.current = null; setDrag(null); };

  function onOver(e) {
    if (!onEdit || dragRef.current) return;
    const cell = e.target.closest?.("td,th");
    const wrap = wrapRef.current;
    if (!cell || !wrap?.contains(cell)) return;
    const tr = cell.closest("tr");
    const wr = wrap.getBoundingClientRect();
    const cr = cell.getBoundingClientRect();
    const rr = tr.getBoundingClientRect();
    setHover({
      col: cell.cellIndex,
      row: tr.rowIndex,
      colX: cr.left - wr.left + cr.width / 2,
      rowY: rr.top - wr.top + rr.height / 2,
    });
  }

  return (
    <div
      className={`mdTableWrap${onEdit ? " mdTableEditable" : ""}`}
      data-guide={onEdit ? "notes.table" : undefined}
      data-guide-recent={recent ? "" : undefined}
      ref={wrapRef}
      // A finger's touch places the handles as a pointer's hover does, and
      // they stay after it lifts (its pointerleave comes with the lift).
      onPointerOver={onOver}
      onMouseLeave={() => setHover(null)}
      onMouseDown={onCellMouseDown}
      onClick={onCellClick}
    >
      <div className="mdTableScroll">
        <table>{children}</table>
      </div>
      {cellEdit ? (
        <TableCellField key={`${cellEdit.row}:${cellEdit.col}`} rect={cellEdit.rect} text={cellEdit.text}
          at={cellEdit.at} select={cellEdit.select} refLabels={refLabels}
          onText={(text) => { if (open.current) open.current.text = text; }}
          onKey={cellKey}
          // Its own cell only: a field removed with the focus in it blurs
          // as it goes (Chromium), after the next cell has opened.
          onClose={() => { if (open.current?.row === cellEdit.row && open.current?.col === cellEdit.col) commitCell(null); }} />
      ) : null}
      {onEdit ? (
        <>
          <button type="button" className="mdTableAdd mdTableAddCol" title={t("Add column")}
            onMouseDown={stop}
            onClick={(e) => { stop(e); onEdit(idx, { type: "addCol", at: counts().nCols }); }}>+</button>
          <button type="button" className="mdTableHandle mdTableCorner" data-guide="notes.tableCorner"
            title={t("Select the table: move, copy or delete it")} aria-label={t("Table options")}
            onClick={(e) => {
              stop(e);
              if (objectMenu) objectMenu.openMenu(e);
              else setMenu({ x: e.clientX, y: e.clientY, kind: "table" });
            }}>
            <GridIcon size={10} aria-hidden="true" />
          </button>
          <button type="button" className="mdTableAdd mdTableAddRow" title={t("Add row")} data-guide="notes.tableAdd"
            onMouseDown={stop}
            onClick={(e) => { stop(e); onEdit(idx, { type: "addRow", at: counts().nBody }); }}>+</button>
          {hover ? (
            <>
              <button type="button" className="mdTableHandle mdTableColHandle"
                style={{ left: hover.colX }} title={t("Drag to move · click for options")}
                onMouseDown={stop}
                onPointerDown={handleDown("col")} onPointerMove={handleDragMove}
                onPointerUp={handleUp} onPointerCancel={cancelDrag}>⋯</button>
              <button type="button" className="mdTableHandle mdTableRowHandle"
                style={{ top: hover.rowY }}
                title={hover.row > 0 ? t("Drag to move · click for options") : t("Row options")}
                onMouseDown={stop}
                onPointerDown={handleDown("row")} onPointerMove={handleDragMove}
                onPointerUp={handleUp} onPointerCancel={cancelDrag}>⋮</button>
            </>
          ) : null}
          {drag?.kind === "col" ? (
            <div className="mdTableDropLine" style={{ left: drag.x - 1, top: drag.top, width: 2, height: drag.size }} />
          ) : null}
          {drag?.kind === "row" ? (
            <div className="mdTableDropLine" style={{ top: drag.y - 1, left: drag.left, height: 2, width: drag.size }} />
          ) : null}
          {menu?.kind === "col" ? (
            <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
              <div className="mdTableAlignRow" onMouseDown={stop}>
                <Segmented
                  value={model?.aligns?.[menu.at] ?? null}
                  onChange={(dir) => pick({ type: "align", col: menu.at, dir })}
                  options={[["left", "", AlignLeftIcon, t("Align left")],
                    ["center", "", AlignCenterIcon, t("Align center")],
                    ["right", "", AlignRightIcon, t("Align right")]]}
                />
              </div>
              <MenuItem icon={PlusIcon} onClick={() => pick({ type: "addCol", at: menu.at })}>{t("Insert left")}</MenuItem>
              <MenuItem icon={PlusIcon} onClick={() => pick({ type: "addCol", at: menu.at + 1 })}>{t("Insert right")}</MenuItem>
              <MenuItem danger icon={Trash2Icon} onClick={() => pick({ type: "delCol", at: menu.at })}>{t("Delete column")}</MenuItem>
            </ContextMenu>
          ) : null}
          {menu?.kind === "table" ? (
            <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} aria-label={t("Table options")}>
              <MenuItem icon={CopyIcon} onClick={() => { setMenu(null); if (model) copyText(serializeTable(model)); }}>{t("Copy table")}</MenuItem>
              <MenuItem danger icon={Trash2Icon} onClick={() => pick({ type: "deleteTable" })}>{t("Delete table")}</MenuItem>
            </ContextMenu>
          ) : null}
          {menu?.kind === "row" ? (
            <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
              {menu.at > 0 ? (
                <MenuItem icon={PlusIcon} onClick={() => pick({ type: "addRow", at: menu.at - 1 })}>{t("Insert above")}</MenuItem>
              ) : null}
              <MenuItem icon={PlusIcon} onClick={() => pick({ type: "addRow", at: menu.at })}>{t("Insert below")}</MenuItem>
              {menu.at > 0 ? (
                <MenuItem danger icon={Trash2Icon} onClick={() => pick({ type: "delRow", at: menu.at - 1 })}>{t("Delete row")}</MenuItem>
              ) : null}
            </ContextMenu>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
