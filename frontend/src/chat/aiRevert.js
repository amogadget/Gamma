// Taking back the agent's note changes from the reply that made them. Each
// edit, new note, move, deletion or highlight the agent made carries
// `revert` (what undoing it needs, recorded by its tool — gamma/ai_tools/),
// and so do a folder or label it deleted and a page tool's rename, move or
// label change (`revert.pages`, one page or many). A change the server
// journaled (`change_id`) is undone by its id (POST
// /api/ai/changes/<id>, chat/noteReview.js), another by its record (POST
// /api/ai/revert); either is a merge into the notes or the library as they
// are now (gamma/ai_revert.py), and the action is marked `reverted` in the
// saved conversation. The next turn's replay tells the model, from the
// journal's state where it holds the change (agent_changes.mark_history). A
// revert or redo that left pages as they were saves how many (`kept`),
// which the replay tells the model. The request's history leaves out
// `revert` and a batch's `items`. The rows that do it are
// chat/AgentChanges.jsx, and the dialog that takes back several at once,
// any of the conversation's, chat/RevertChanges.jsx.
import { t, tn } from "../shared/i18n/i18n.js";
import { changePlace, isChange } from "./agentActions.js";

const REVERTIBLE = new Set(["edit", "create", "move", "delete"]);
// The library changes that record a revert: a deleted folder or label, put
// back with its pages filed in it again (gamma/ai_revert.py _plan_tree_delete).
const LIBRARY_REVERTIBLE = new Set(["delete_folder", "delete_label"]);
// The page tools record each page's title, folders or labels before and
// after, one page or many (`revert.pages`): their row reverts them together
// (gamma/ai_revert.py _plan_pages), and needs no block id.
const PAGE_REVERTIBLE = new Set(["rename_page", "move_page", "label_page"]);
// The page tools that move pages into Recently deleted or out of it record
// those pages (`revert.trash`, `revert.restore`): their row puts each back
// where the call found it (gamma/ai_revert.py _plan_trash).
const TRASH_REVERTIBLE = new Set(["delete_page", "restore_page"]);
// A page create_page made records its id (`revert.made`): its row moves it
// to Recently deleted while it is empty, and its redo brings it back
// (gamma/ai_revert.py _plan_made).
const MADE_REVERTIBLE = "create_page";
const listed = (ids) => Array.isArray(ids) && ids.length > 0;
// A note change's kind as its revert takes it: a highlight is a block the
// agent made, taken back as a new block is (gamma/agent_changes.py
// revert_kind).
const noteKind = (a) => (a?.tool === "highlight" ? "create" : a?.kind);

// A change recorded for reverting (changes saved by an older version have
// no `revert`).
function recorded(a) {
  if (!isChange(a) || !a.revert) return false;
  if (PAGE_REVERTIBLE.has(a.tool)) return listed(a.revert.pages);
  if (TRASH_REVERTIBLE.has(a.tool)) return listed(a.revert.trash) || listed(a.revert.restore);
  if (a.tool === MADE_REVERTIBLE) return typeof a.revert.made === "string" && a.revert.made === a.block_id;
  if (!a.block_id) return false;
  return changePlace(a) === "notes" ? REVERTIBLE.has(noteKind(a)) : LIBRARY_REVERTIBLE.has(a.tool);
}

// The revert endpoint's kind for an action: "pages" for a page tool's
// record (a page move's own kind, "move", is the note move's there; a
// deleted folder's or label's `revert.pages` is its own, kind "delete"),
// "trash" for pages deleted or restored, "made" for a page made, "create"
// for a highlight.
export const revertKind = (a) => (PAGE_REVERTIBLE.has(a?.tool) ? "pages"
  : TRASH_REVERTIBLE.has(a?.tool) ? "trash" : a?.tool === MADE_REVERTIBLE ? "made" : noteKind(a));

// A change this reply can still take back.
export function canRevert(a) {
  return recorded(a) && !a.reverted;
}

// A reverted change that can be put back. A new note needs the place it
// was made in, which older actions did not record; a page made needs none,
// and a paste of several notes records every block it made (`blocks`).
export function canRedo(a) {
  return recorded(a) && !!a.reverted
    && (noteKind(a) !== "create" || a.tool === MADE_REVERTIBLE || typeof a.revert.parent === "string"
      || Array.isArray(a.revert.blocks));
}

// The actions as the request's history sends them for the replay: the
// texts kept for reverting stay with the saved conversation.
export function forReplay(actions) {
  return actions.map((a) => {
    if (!a?.revert && !a?.items) return a;
    const { revert: _kept, items: _pages, ...rest } = a;
    return rest;
  });
}

// Every change of a conversation that can still be taken back, as
// `{id, index, action}` (the reply's message id, the action's index in it),
// newest first — the latest reply's last change first, so a later change to
// the same note or page comes out before the one it was made on top of.
export function revertible(messages = []) {
  const out = [];
  for (const m of messages) {
    if (!m?.id || m.role === "user") continue;
    (m.actions || []).forEach((action, index) => { if (canRevert(action)) out.push({ id: m.id, index, action }); });
  }
  return out.reverse();
}

// `messages` with the actions at `indexes` of the message `id` marked
// reverted, or with `reverted` false unmarked again after a redo, with
// `fields` in place of the last ones (`kept`: the pages a page tool's revert
// or redo left as they were; the same list when nothing changes).
export function markReverted(messages, id, indexes, reverted = true, fields = {}) {
  const marks = new Set(indexes);
  let changed = false;
  const next = messages.map((m) => {
    if (m.id !== id || !m.actions?.length) return m;
    return { ...m, actions: m.actions.map((a, i) => {
      if (!marks.has(i) || !!a.reverted === reverted) return a;
      changed = true;
      const { reverted: _was, kept: _left, ...rest } = a;
      return reverted ? { ...rest, reverted: true, ...fields } : { ...rest, ...fields };
    }) };
  });
  return changed ? next : messages;
}

// A refused revert (the API error, whose `data` is `{detail, conflict?,
// preview?}`) as its row shows it: `{detail, status, conflict, preview}`.
// A 409 `conflict` "changed", "filled" or "moved" can be forced, "gone"
// and "kept" cannot.
export function revertRefusal(err) {
  const data = err?.data && typeof err.data === "object" ? err.data : {};
  return {
    detail: err?.message || String(err),
    status: err?.status || 0,
    conflict: err?.status === 409 ? data.conflict || "" : "",
    preview: data.preview || null,
  };
}

// What a refusal (`revertRefusal`) says where it stopped (a reply's row,
// the dialog, a note's review bar, a connection's list in Settings), and
// the button that reverts (or redoes) anyway — none when it can't be forced.
export function refusalCopy({ conflict, preview, detail, status }, redo) {
  if (conflict === "changed") {
    return redo
      ? { text: t("The note was changed since. Redoing anyway makes this change:"), force: t("Redo anyway") }
      : { text: t("The note was changed since. Undoing anyway makes this change:"), force: t("Undo anyway") };
  }
  if (conflict === "filled") {
    if (preview?.page) {
      return { text: t("Notes, pages or comments were added to the page since. Undoing moves it to Recently deleted with them."),
        force: t("Move to Recently deleted anyway") };
    }
    return {
      text: preview?.children ? t("Notes were added under it since. Undoing deletes it with them.")
        : preview?.drawn ? t("Strokes were added to it since. Undoing deletes them with it.")
          : preview?.threads ? t("It was commented on since. Undoing deletes it, and its comments with it.")
            : t("It was typed in since. Undoing deletes what it says now:"),
      force: t("Delete anyway"),
    };
  }
  if (conflict === "moved") {
    return redo
      ? { text: t("The note was moved since. Redoing puts it where the AI moved it."), force: t("Move anyway") }
      : { text: t("The note was moved since. Undoing puts it back where the AI found it."), force: t("Move back anyway") };
  }
  if (conflict === "kept") {
    return { text: tn("The page changed since, or was deleted, and was left as it is.",
      "These {n} pages changed since, or were deleted, and were left as they are.", preview?.kept || 1) };
  }
  return { text: status === 404 ? t("The note was deleted since.") : detail };
}
