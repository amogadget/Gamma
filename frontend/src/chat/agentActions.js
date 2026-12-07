// What an agent's tool calls changed (docs/dev/ai.md, chat/agentSteps.js):
// which calls are changes, where each landed and how many pages it counts
// for, and the note-block tools whose calls reload the open page. Apart
// from the chat transcript's wording (agentSteps.js) because App and the
// review buttons (aiRevert.js) read it at startup.
const CHANGE_KINDS = new Set(["rename", "move", "edit", "create", "delete", "save", "restore", "label", "comment",
  "resolve", "highlight"]);
const LIBRARY_TOOLS = new Set(["rename_page", "move_page", "save_paper", "create_page", "restore_page", "delete_page",
  "rename_folder", "create_label", "rename_label", "label_page", "delete_folder", "delete_label"]);
// The note-block mutators: their actions carry the page id(s) they touched,
// so the open page's block tree can reload and show the change. A highlight
// is a block the agent made, and so is each thing it draws or places on a
// page (gamma/ai_draw.py).
export const BLOCK_TOOLS = ["edit_block", "create_block", "move_block", "delete_block", "highlight", "draw",
  "add_text_box", "place_picture", "add_sheet"];

// A call that changed something (listed in the reply, and ChatDock refreshes
// the home feed after one). Actions saved before `noop` existed mark a
// change that changed nothing only by their "ok — …" summary.
export function isChange(a) {
  return !!a && !a.error && !a.noop && CHANGE_KINDS.has(a.kind) && !/^ok\b/.test(a.summary || "");
}

// Where a change landed: "library" (a page renamed, filed, saved, deleted or
// restored, or a folder or label changed) or "notes". Actions saved before
// they named their `tool` can only be renames and moves.
export function changePlace(a) {
  if (a.tool) return LIBRARY_TOOLS.has(a.tool) ? "library" : "notes";
  return a.kind === "rename" || (a.kind === "move" && !a.block_id) ? "library" : "notes";
}

// How many changes an action stands for in "Changed in your library · n":
// each page of a call that changed several (`items`), else one.
export const changeCount = (a) => a?.items?.length || 1;
