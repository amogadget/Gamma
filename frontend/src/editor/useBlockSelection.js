// Selecting notes, and text across them, the way Notion does
// (docs/dev/ui-design.md, "Selecting notes"), on the open page's notes list:
// - a drag that starts in a note selects its text; once it crosses into
//   another note it goes on selecting text, across the notes, from where it
//   started to the pointer (noteText.js): the editor the press opened
//   closes and its selection's start carries over to the rendered note.
//   Ctrl's drag (⌘'s on a Mac), which selects text for the chat, crosses
//   the same way;
// - a drag from the blank beside, between or below the notes draws a box,
//   and the notes it touches are selected;
// - Shift+click selects from the note being written in (else the
//   selection's anchor, else the focused row) to the one clicked, and
//   Alt+Shift+click (⌘⇧ on a Mac) picks or lets go of one note;
// - Esc in a note's editor selects that note (`selectBlock`, the row's
//   key), Esc over text selected in the notes selects the notes it runs
//   across, Ctrl+A in a note whose text is all selected selects every note
//   (`selectEvery`), and a click on the ⋮⋮ handle selects its note
//   (`handleSelect`), or keeps the several it is one of for its menu;
// - with notes selected, KEYS act on them, and a plain press anywhere but
//   a menu lets them go.
// Mouse only: a finger scrolls and a pen writes. The state is the viewer's
// own (blockSelection.js); what the actions do to the tree is App's (`act`).
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { EditorView } from "@codemirror/view";
import { chordFromEvent, composing, isTextField } from "../shared/lib/hotkeys.js";
import { lastPointer } from "../shared/lib/pointer.js";
import { DRAG_MIN } from "../shared/ui/press.js";
import { findBlock, visibleBlocks } from "../shared/model/blockModel.js";
import {
  NO_SELECTION, pruneSelection, selectAll, selectIds, selectOne, selectRange, selectionRoots, stepSelection, toggleSelected,
} from "./blockSelection.js";
import { renderedPointAt } from "./clickToSource.js";
import { scanMathSpans } from "./mdScan.js";
import { notePointAt, noteTextParts, ownRendered } from "./noteText.js";
import { BLOCKS_TYPE } from "./blockClipboard.js";

// A press here does what it always did: a button, a link, a field, the
// handle (its click and its drag are the row's), a page of paper in the
// notes (it is written on), an image, table or diagram (it selects itself).
const INERT = "button, a, input, textarea, select, .dragHandle, .addHandle, .noteSheet, .mdObject";
// A press in a menu keeps the selection: the handle's menu acts on it.
const KEEPS = "[role=\"menu\"], .ctxMenu";
// What keeps its keys while notes are selected: a menu open, or the focus
// on a control or in a dialog (Enter presses a focused button).
const OWN_KEYS = "button, a[href], select, [role=\"menu\"], [role=\"dialog\"], [role=\"option\"]";
// The tree's own boxes around and between the rows: a press right on one is
// a press on blank space, where a drag draws the box.
const BLANK = ["blockList", "listMotion", "sortableBlockWrap", "rowHandles", "blockFold", "blockChildren"];
const EDGE = 36; // px from the list's top or bottom edge where a drag scrolls it
const SCROLL_MOST = 24; // px a frame
// On the list while text is selected across its notes: only the notes' own
// text takes the selection, not the rows' buttons and handles between them.
const TEXT_ACROSS = "noteTextSelection";

// The selection's keys (Notion's), as chords (shared/lib/hotkeys.js). They
// are the outliner's own, like Enter and Tab in an editor: listed in
// app/commands.js fixedKeys, not rebindable. Esc is App's, which closes
// the popovers first and lets every selection go (`clear`).
const KEYS = {
  ArrowUp: "up",
  ArrowDown: "down",
  "Shift-ArrowUp": "extendUp",
  "Shift-ArrowDown": "extendDown",
  "Mod-Shift-ArrowUp": "moveUp",
  "Mod-Shift-ArrowDown": "moveDown",
  Enter: "edit",
  Backspace: "delete",
  Delete: "delete",
  Tab: "indent",
  "Shift-Tab": "outdent",
  "Mod-d": "duplicate",
  "Mod-c": "copy",
  "Mod-x": "cut",
  "Mod-a": "all",
  "Mod-/": "menu",
};

const sameSelection = (a, b) => a.anchor === b.anchor && a.head === b.head
  && a.ids.size === b.ids.size && [...a.ids].every((id) => b.ids.has(id));

const rowOf = (list, id) => list?.querySelector(`.blockRowWrap[data-block-id="${CSS.escape(id)}"]`);

// `enabled`: a page is open, a read-only one too (a viewer's, one set to
// Reading), whose notes are selected to copy: there `edit` and `act` leave
// the notes as they are (App's). `blocks` and `editing` (the open
// editor's block id) are this render's; `list()` the open page's notes list,
// `tree()` / `view()` the page's blocks and view at event time; `anchorOf()`
// where a Shift+click range starts without a selection; `closeEditor()`,
// `edit(id)` (its editor opened, the caret at its end); `act(action,
// roots, data)` runs "delete", "cut", "copy", "paste", "duplicate",
// "indent", "outdent", "moveUp", "moveDown", "chat" or "move" on the
// selection's roots (`data`: the DataTransfer of the browser's own copy,
// cut or paste event, editor/blockClipboard.js) and returns the ids to
// select next, or a promise of them, or nothing to keep the selection.
export function useBlockSelection({ enabled, blocks, editing, list, tree, view, anchorOf, closeEditor, edit, act }) {
  const [selection, setSelection] = useState(NO_SELECTION);
  const selRef = useRef(selection);
  const opts = useRef(null);
  opts.current = { enabled, list, tree, view, anchorOf, closeEditor, edit, act };
  // Its functions read refs only, so the listeners keep the first ones.
  const api = useRef(null);
  if (!api.current) {
    const set = (next) => {
      if (next === selRef.current || sameSelection(next, selRef.current)) return;
      selRef.current = next;
      setSelection(next);
    };
    const roots = () => selectionRoots(opts.current.tree(), selRef.current.ids);
    const step = (dir, extend) => {
      const o = opts.current;
      const next = stepSelection(o.tree(), o.view(), selRef.current, dir, extend);
      set(next);
      if (next.head) rowOf(o.list(), next.head)?.scrollIntoView({ block: "nearest" });
    };
    // The handle's menu for the selection: a click on its first note's ⋮⋮,
    // where a click of the mouse opens it.
    const openMenu = (id) => {
      const handle = opts.current.list()?.querySelector(`.sortableBlockWrap[data-block-id="${CSS.escape(id)}"] > .rowHandles > .dragHandle`);
      if (!handle) return;
      const r = handle.getBoundingClientRect();
      handle.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: r.left + r.width / 2, clientY: r.bottom }));
    };
    // An action on the selection, from its keys, the handle's menu or the
    // clipboard's events (`data`).
    const run = (action, data = null) => {
      const o = opts.current, cur = selRef.current;
      if (action === "all") return set(selectAll(o.tree(), o.view()));
      if (action === "up" || action === "down") return step(action === "up" ? -1 : 1, false);
      if (action === "extendUp" || action === "extendDown") return step(action === "extendUp" ? -1 : 1, true);
      const ids = roots();
      if (!ids.length) return;
      if (action === "menu") return openMenu(ids[0]);
      if (action === "edit") {
        set(NO_SELECTION);
        o.edit(cur.ids.has(cur.head) ? cur.head : ids[0]);
        return;
      }
      Promise.resolve(o.act(action, ids, data)).then((next) => { if (next) set(selectIds(next)); });
    };
    api.current = {
      set,
      run,
      clear: () => set(NO_SELECTION),
      // The ⋮⋮ handle's click: its note selected, as in Notion; one of
      // several selected keeps them, and the menu acts on them all.
      handleSelect: (id) => {
        const cur = selRef.current;
        if (cur.ids.has(id) && cur.ids.size > 1) return roots();
        set(selectOne(id));
        return [id];
      },
      // The handle's drag: the selection's roots when its note is one of
      // several selected, else null (it moves alone, the selection let go).
      dragSelection: (id) => {
        const cur = selRef.current;
        if (cur.ids.has(id) && cur.ids.size > 1) return roots();
        set(NO_SELECTION);
        return null;
      },
      selectBlock: (id) => {
        set(selectOne(id));
        opts.current.closeEditor();
      },
      selectEvery: () => {
        const o = opts.current;
        o.closeEditor();
        set(selectAll(o.tree(), o.view()));
      },
    };
  }
  const { set } = api.current;

  useEffect(() => { if (!enabled) set(NO_SELECTION); }, [enabled, set]);
  // Blocks gone from the tree leave it; another page's tree leaves none.
  useEffect(() => { set(pruneSelection(blocks, selRef.current)); }, [blocks, set]);
  // An editor opening (a click, Enter, a new note) ends it.
  useEffect(() => { if (editing) set(NO_SELECTION); }, [editing, set]);

  useEffect(() => {
    // The press being followed: where it started (`x`, `y`, the list's
    // scroll then), where the pointer is (`cx`, `cy`), the note it started
    // in (`startId`, `startEl`; null on blank space), and once it is a drag
    // `mode` "text" or "box", with the shown rows, the text's `anchor` or
    // the box's element.
    let press = null;
    let raf = 0;
    // The list holding TEXT_ACROSS, until its selection goes.
    let acrossList = null;
    const rowsShown = (list) => {
      const o = opts.current;
      const shown = new Set(visibleBlocks(o.tree(), o.view()).map((b) => b.id));
      return [...list.querySelectorAll(".blockRowWrap[data-block-id]")].filter((el) => shown.has(el.dataset.blockId));
    };
    // The row under `y`, or the one above the gap it is in: the last row
    // whose top is above it (the rows stand in document order).
    const rowAt = (rows, y) => {
      let lo = 0, hi = rows.length - 1, hit = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (rows[mid].getBoundingClientRect().top <= y) { hit = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return rows[hit] || null;
    };
    const take = (e) => { e.preventDefault(); e.stopPropagation(); };
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };

    function begin(mode) {
      press.mode = mode;
      press.rows ??= rowsShown(press.list);
      if (mode === "text") {
        press.anchor = textAnchor();
        acrossList = press.list;
        acrossList.classList.add(TEXT_ACROSS);
        // Ctrl's press kept the notes selected; text takes their place. The
        // editor closes at once, so its note is drawn rendered for the
        // anchor to land in before the next frame, or the release.
        flushSync(() => {
          api.current.set(NO_SELECTION);
          opts.current.closeEditor();
        });
        return;
      }
      press.list.classList.add("blockSelecting");
      press.band = document.createElement("div");
      press.band.className = "blockSelectBand";
      document.body.append(press.band);
      opts.current.closeEditor();
    }

    // Where the text selected across notes starts, read before the editor
    // closes: the anchor of the editor the press opened (or was in), as a
    // source offset; else the browser's selection's anchor in the note (a
    // read-only note's, Ctrl's press's); else nothing, and the press's point.
    function textAnchor() {
      const { startEl, startId } = press;
      const editor = opts.current.view().editingId === startId ? startEl.querySelector(".cm-editor") : null;
      const cm = editor && EditorView.findFromDOM(editor);
      if (cm) return { source: cm.state.selection.main.anchor };
      const sel = window.getSelection();
      if (sel?.rangeCount && ownRendered(startEl)?.contains(sel.anchorNode)) return { point: { node: sel.anchorNode, offset: sel.anchorOffset } };
      return {};
    }

    // The anchor as a position in the start note's rendered view, null while
    // its editor stays open (a note too long to save keeps it). A source
    // offset is placed by its text (clickToSource.js renderedPointAt); what
    // can't be placed, or a position the note's redrawing took away, is the
    // press's point.
    function anchorPoint() {
      const a = press.anchor;
      if (a.point?.node.isConnected) return a.point;
      const row = rowOf(press.list, press.startId);
      const rendered = ownRendered(row);
      if (!rendered) return null;
      let point = null;
      if (a.source != null) {
        const src = findBlock(opts.current.tree(), press.startId)?.content || "";
        point = a.source <= 0 ? { node: rendered, offset: 0 }
          : a.source >= src.length ? { node: rendered, offset: rendered.childNodes.length }
            : renderedPointAt(rendered, src, a.source, scanMathSpans(src));
        a.source = null;
      }
      a.point = point || notePointAt(row, press.x, press.y - (press.list.scrollTop - press.scroll0));
      return a.point;
    }

    function update() {
      const { list, rows } = press;
      if (press.mode === "text") {
        const anchor = anchorPoint();
        const row = anchor && rowAt(rows, press.cy);
        const head = row && notePointAt(row, press.cx, press.cy);
        if (head) window.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
        return;
      }
      // A read-only row's text the browser had started to select.
      window.getSelection()?.removeAllRanges();
      // The box keeps its start where the press was in the list, scrolled or
      // not; it is drawn inside the list's box.
      const y0 = press.y - (list.scrollTop - press.scroll0);
      const top = Math.min(y0, press.cy), bottom = Math.max(y0, press.cy);
      const left = Math.min(press.x, press.cx), right = Math.max(press.x, press.cx);
      const r = list.getBoundingClientRect();
      const shownTop = Math.max(r.top, top);
      Object.assign(press.band.style, {
        left: `${left}px`, top: `${shownTop}px`, width: `${right - left}px`, height: `${Math.max(0, Math.min(r.bottom, bottom) - shownTop)}px`,
      });
      const hit = rows.filter((el) => {
        const b = el.getBoundingClientRect();
        return b.bottom > top && b.top < bottom && b.right > left && b.left < right;
      });
      api.current.set(selectIds(hit.map((el) => el.dataset.blockId)));
    }

    // One frame of the drag: the list scrolls while the pointer is near or
    // past its top or bottom edge, and the selection follows.
    function frame() {
      raf = 0;
      if (!press?.mode) return;
      const r = press.list.getBoundingClientRect();
      const over = press.cy < r.top + EDGE ? press.cy - (r.top + EDGE) : press.cy > r.bottom - EDGE ? press.cy - (r.bottom - EDGE) : 0;
      if (over) press.list.scrollTop += Math.max(-SCROLL_MOST, Math.min(SCROLL_MOST, over / 2));
      update();
      if (over) raf = requestAnimationFrame(frame);
    }

    function end() {
      cancelAnimationFrame(raf);
      raf = 0;
      press.list.classList.remove("blockSelecting");
      press.band?.remove();
      press = null;
    }

    function onDown(e) {
      if (e.button !== 0) return;
      const o = opts.current, t = e.target;
      const list = o.enabled ? o.list() : null;
      if (!list || !list.contains(t)) {
        if (selRef.current.ids.size && !t.closest?.(KEEPS)) api.current.set(NO_SELECTION);
        return;
      }
      if (t.closest(INERT)) return;
      // A finger or a pen selects nothing here (the handle's tap still
      // does); its press lets the selection go.
      if (lastPointer() !== "mouse") {
        if (selRef.current.ids.size) api.current.set(NO_SELECTION);
        return;
      }
      const row = t.closest(".blockRowWrap");
      const id = row?.dataset.blockId || null;
      const mods = e.ctrlKey || e.metaKey || e.altKey;
      if (id && e.shiftKey && (e.altKey || e.metaKey) && !e.ctrlKey) {
        take(e);
        o.closeEditor();
        api.current.set(toggleSelected(selRef.current, id));
        return;
      }
      if (id && e.shiftKey && !mods) {
        // Within the note being written in, its text selection grows.
        if (o.view().editingId === id) return;
        take(e);
        const anchor = selRef.current.ids.size ? selRef.current.anchor : o.anchorOf();
        o.closeEditor();
        api.current.set(anchor ? selectRange(o.tree(), o.view(), anchor, id) : selectOne(id));
        return;
      }
      // Ctrl and ⌘ are the chat's (a note or its text attached): their drag in
      // a note selects text as a plain one does, and their click leaves the
      // notes selected. Alt and Shift are the browser's.
      const chat = e.ctrlKey || e.metaKey;
      if (e.altKey || e.shiftKey || (chat && !id)) return;
      if (!chat && selRef.current.ids.size) api.current.set(NO_SELECTION);
      if (!id && !BLANK.some((c) => t.classList?.contains(c))) return;
      press = { x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, startId: id, startEl: row, mode: null, list, scroll0: list.scrollTop, rows: null, band: null };
    }

    function onMove(e) {
      if (!press) return;
      if (!(e.buttons & 1)) { end(); return; }
      press.cx = e.clientX;
      press.cy = e.clientY;
      if (!press.mode) {
        if (Math.hypot(press.cx - press.x, press.cy - press.y) < DRAG_MIN) return;
        if (!press.startId) begin("box");
        else {
          // Still over the note it started in: its editor (or the browser)
          // selects its text.
          const r = press.startEl.getBoundingClientRect();
          if (press.cy >= r.top && press.cy < r.bottom) return;
          begin("text");
        }
      }
      if (!raf) raf = requestAnimationFrame(frame);
    }

    function onUp(e) {
      if (!press) return;
      const dragged = !!press.mode;
      // The selection ends where the pointer was let go, drawn or not yet.
      if (dragged) {
        press.cx = e.clientX;
        press.cy = e.clientY;
        update();
      }
      end();
      // The click the release makes is no click on what it landed on.
      if (!dragged) return;
      window.addEventListener("click", swallow, true);
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    }

    // TEXT_ACROSS stays while the selection the drag left stays in the list.
    function onSelectionChange() {
      if (!acrossList || press?.mode === "text") return;
      const sel = window.getSelection();
      if (sel?.rangeCount && !sel.isCollapsed && acrossList.contains(sel.anchorNode) && acrossList.contains(sel.focusNode)) return;
      acrossList.classList.remove(TEXT_ACROSS);
      acrossList = null;
    }

    // Ahead of every other key handler, and only while notes are selected
    // (or, for Esc, their text) and nothing that takes typing (an editor, the
    // chat, a field), a menu or a focused control has the keys.
    function onKey(e) {
      const notes = selRef.current.ids.size > 0;
      if ((!notes && e.key !== "Escape") || !opts.current.enabled || composing(e)) return;
      const active = document.activeElement;
      if (isTextField(active) || active?.closest?.(OWN_KEYS) || document.querySelector(KEEPS)) return;
      const chord = chordFromEvent(e);
      if (!notes) {
        // Esc over text selected in the rendered notes selects the notes it
        // runs across, as Esc in a note's editor selects that note.
        const list = opts.current.list();
        const ids = chord === "Escape" ? noteTextParts().filter((p) => list?.contains(p.rendered)).map((p) => p.id) : [];
        if (!ids.length) return;
        take(e);
        window.getSelection()?.removeAllRanges();
        api.current.set(selectIds(ids));
        return;
      }
      const action = KEYS[chord];
      if (!action) return;
      take(e);
      api.current.run(action);
    }

    // The browser's own copy, cut and paste while notes are selected (Edit ▸
    // Copy, a context menu's Paste, and Ctrl+V, which is no key of theirs)
    // act on them with the event's DataTransfer. Their Ctrl+C and Ctrl+X
    // write through copyFlavours' textarea, an event of its own
    // (data-gamma-copy). Not while a field has the focus or text is selected
    // (the browser's), nor a paste of files that are no notes (pictures,
    // markup/usePictures.js). The before* events, cancelled, let WebKit
    // offer Copy and Paste with nothing selected.
    const clipboardTurn = (e) => {
      if (!selRef.current.ids.size || !opts.current.enabled || e.defaultPrevented || e.target?.closest?.("[data-gamma-copy]")) return false;
      const active = document.activeElement;
      if (isTextField(active) || active?.closest?.(OWN_KEYS)) return false;
      return window.getSelection()?.isCollapsed !== false;
    };
    function onClipboard(e) {
      if (!clipboardTurn(e)) return;
      const dt = e.clipboardData;
      if (e.type === "paste" && dt?.files?.length && !dt.types?.includes(BLOCKS_TYPE)) return;
      e.preventDefault();
      api.current.run(e.type, dt);
    }
    function onBeforeClipboard(e) {
      if (clipboardTurn(e)) e.preventDefault();
    }
    const CLIPBOARD = ["copy", "cut", "paste"];
    const BEFORE = ["beforecopy", "beforecut", "beforepaste"];

    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("mouseup", onUp, true);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("keydown", onKey, true);
    for (const type of CLIPBOARD) document.addEventListener(type, onClipboard);
    for (const type of BEFORE) document.addEventListener(type, onBeforeClipboard);
    return () => {
      if (press) end();
      acrossList?.classList.remove(TEXT_ACROSS);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("mouseup", onUp, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("keydown", onKey, true);
      for (const type of CLIPBOARD) document.removeEventListener(type, onClipboard);
      for (const type of BEFORE) document.removeEventListener(type, onBeforeClipboard);
    };
  }, []);

  const { run, clear, handleSelect, dragSelection, selectBlock, selectEvery } = api.current;
  return { ids: selection.ids, run, clear, handleSelect, dragSelection, selectBlock, selectEvery };
}
