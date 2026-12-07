import assert from "node:assert/strict";
import { test } from "node:test";
import { changeCount, changePlace, isChange } from "../src/chat/agentActions.js";
import { chipNote, helperStatus, noteChangeText, runningLabel, splitActions, stepsSummary, toolWords, withHelper } from "../src/chat/agentSteps.js";

const actions = [
  { kind: "list", tool: "list_pages", summary: "Listed 12 pages" },
  { kind: "read", tool: "read_page", summary: "Read “A”", page_id: "a" },
  { kind: "rename", tool: "rename_page", summary: "Renamed “A” → “B”", page_id: "a", from: "A", to: "B", title: "A" },
  { kind: "move", tool: "move_page", summary: "Moved “C” → ML", page_id: "c", from: "", to: "ML", title: "C" },
  { kind: "move", tool: "move_page", summary: "ok — page is already there", noop: true },
  { kind: "edit", tool: "edit_block", summary: "Appended to a note in “N”", page_id: "n", block_id: "b1", mode: "append", title: "N" },
  { kind: "error", tool: "rename_page", summary: "error: no such page", error: true },
];

test("the pill sums every step and names the reading ones", () => {
  assert.equal(stepsSummary(actions), "7 steps · listed, read 1 page");
  assert.equal(stepsSummary([actions[1], actions[1]]), "2 steps · read 2 pages");
  assert.equal(stepsSummary([]), "0 steps");
  // A helper's run is one step of the chat, named as what it is.
  assert.equal(stepsSummary([actions[1], { kind: "helper", tool: "read_paper", summary: "Helper read “A”", steps: 5 }]),
    "2 steps · read 1 page, used 1 helper");
  // a call not allowed is counted as a step, never as a read
  assert.equal(stepsSummary([actions[1], { ...actions[1], declined: true }]), "2 steps · read 1 page");
});

test("a computer agent's steps: the files it read and edited, each once, and the commands it ran", () => {
  const steps = [{ kind: "file", path: "a.tex" }, { kind: "file", path: "a.tex" }, { kind: "file", path: "b.tex" },
    { kind: "fileEdit", path: "a.tex" }, { kind: "run", program: "latexmk" }];
  assert.equal(stepsSummary(steps), "5 steps · read 2 files, edited 1 file, ran latexmk");
  assert.equal(stepsSummary([{ kind: "run", program: "latexmk" }, { kind: "run", program: "latexmk" }]), "2 steps · ran latexmk 2 times");
  assert.equal(stepsSummary([{ kind: "run", program: "latexmk" }, { kind: "run" }]), "2 steps · ran 2 commands", "one unnamed: counted");
  assert.equal(stepsSummary([{ kind: "work", summary: "Worked" }]), "1 step");
});

test("a call of Gamma's tools known by its name alone, in Gamma AI's words", () => {
  assert.equal(toolWords("list_annotations"), "Listed the highlights and comments");
  assert.equal(toolWords("list_annotations", true), "Listing the highlights and comments…", "while it runs, runningLabel's");
  assert.equal(toolWords("read_page"), "Read a page");
  assert.equal(toolWords("read_page", true), "Reading a page…");
  assert.equal(toolWords("search_library", true), "Searching your library…", "no query: none quoted");
  assert.equal(toolWords("view_pdf_page", true), "Looking at a PDF page…", "no page: none named");
  assert.equal(toolWords("comment"), "Wrote a comment");
  assert.equal(toolWords("list_workspaces", true), "Listing the workspaces…");
  assert.equal(toolWords("export_page"), "Exported a page");
  assert.equal(toolWords("something_new"), "", "a tool it does not know");
  assert.equal(toolWords("something_new", true), "");
});

test("changes are split by where they landed; failures and no-ops are not changes", () => {
  const { library, notes, failed } = splitActions(actions);
  assert.deepEqual(library.map((a) => a.to), ["B", "ML"]);
  assert.deepEqual(notes.map((a) => a.block_id), ["b1"]);
  assert.equal(failed, 1);
  // Chats saved before `tool`, `noop` and the structured fields.
  assert.equal(changePlace({ kind: "move", block_id: "x" }), "notes");
  assert.equal(changePlace({ kind: "rename" }), "library");
  assert.equal(isChange({ kind: "rename", summary: "ok — title already is that" }), false);
  // A call the user did not allow is neither a change nor a failure.
  const declined = { kind: "error", tool: "rename_page", summary: "Not allowed: rename_page", error: true, declined: true };
  assert.deepEqual(splitActions([...actions, declined]).declined, 1);
  assert.equal(splitActions([...actions, declined]).failed, 1);
  assert.equal(isChange(declined), false);
});

test("saved and restored pages are library changes; handwriting and citations are reading steps", () => {
  const more = [
    { kind: "ink", tool: "view_ink", summary: "Looked at handwriting in “N”", page_id: "n", block_id: "i1" },
    { kind: "ink", tool: "view_ink", summary: "Looked at handwriting in “N”", page_id: "n", block_id: "i2" },
    { kind: "cite", tool: "cite", summary: "Cited 3 pages" },
    { kind: "save", tool: "save_paper", summary: "Saved “P” to ML", page_id: "p", title: "P", to: "ML" },
    { kind: "restore", tool: "restore_page", summary: "Restored “Q”", page_id: "q", title: "Q", to: "" },
    { kind: "save", tool: "save_paper", summary: "ok — [P](/?page=p) is already in the library; nothing changed", noop: true },
  ];
  assert.equal(stepsSummary(more), "6 steps · looked at handwriting 2 times, cited");
  const { library, notes } = splitActions(more);
  assert.deepEqual(library.map((a) => a.page_id), ["p", "q"]);
  assert.deepEqual(notes, []);
});

test("deletions are note changes; a note's pictures and clips are reading and clipping steps", () => {
  const deleted = { kind: "delete", tool: "delete_block", summary: "Deleted a note in “N”", page_id: "n", block_id: "b2", title: "N",
    revert: { blocks: [["b2", "n", "a0", "gone", "{}"]] } };
  assert.equal(isChange(deleted), true);
  assert.equal(changePlace(deleted), "notes");
  assert.deepEqual(splitActions([deleted]).notes, [deleted]);
  const steps = [
    { kind: "image", tool: "view_image", summary: "Looked at 2 pictures in a note of “N”", page_id: "n", block_id: "b1" },
    { kind: "clip", tool: "clip_region", summary: "Clipped a picture of PDF page 2 in “N”", page_id: "n", url: "/api/uploads/x.jpg" },
    deleted,
  ];
  assert.equal(stepsSummary(steps), "3 steps · looked at a note's pictures, clipped 1 picture");
  assert.equal(runningLabel({ tool: "view_image", args: { block_id: "b1" } }), "Looking at a note's pictures…");
  assert.equal(runningLabel({ tool: "clip_region", args: { page_id: "n", pdf_page: 2 } }), "Clipping a picture of PDF page 2…");
  assert.equal(runningLabel({ tool: "clip_region", args: { block_id: "b1" } }), "Clipping a picture…");
  assert.equal(runningLabel({ tool: "delete_block", args: { block_id: "b2" } }), "Deleting a note…");
  assert.equal(noteChangeText(deleted, "N"), "Deleted a note in N");
});

test("what the agent writes as itself is a note change, named by what it wrote", () => {
  const written = [
    { kind: "comment", tool: "comment", summary: "Commented on “N”", page_id: "n", block_id: "h", thread_id: "t",
      title: "N", reply: false },
    { kind: "comment", tool: "comment", summary: "Replied in a thread in “N”", page_id: "n", block_id: "h",
      thread_id: "t", title: "N", reply: true },
    { kind: "resolve", tool: "resolve", summary: "Resolved a thread in “N”", page_id: "n", thread_id: "t", title: "N" },
    { kind: "highlight", tool: "highlight", summary: "Highlighted a passage in “N”", page_id: "n", block_id: "h2",
      title: "N" },
  ];
  for (const a of written) {
    assert.equal(isChange(a), true, `${a.tool} is a change`);
    assert.equal(changePlace(a), "notes", `${a.tool} landed in the notes`);
  }
  assert.deepEqual(written.map((a) => noteChangeText(a, "N")), ["Commented in N", "Replied in a comment thread in N",
    "Resolved a comment thread in N", "Highlighted a passage in N"]);
  // a resolve of a resolved thread changed nothing
  assert.equal(isChange({ kind: "resolve", tool: "resolve", summary: "ok — thread t was resolved already", noop: true }),
    false);
  assert.equal(runningLabel({ tool: "comment", args: { page_id: "n" } }), "Writing a comment…");
  assert.equal(runningLabel({ tool: "comment", args: { thread_id: "t" } }), "Replying in a comment thread…");
  assert.equal(runningLabel({ tool: "resolve", args: { thread_id: "t" } }), "Resolving a comment thread…");
  assert.equal(runningLabel({ tool: "highlight", args: { page_id: "n", pdf_page: 2 } }), "Highlighting a passage…");
});

test("folder and label changes are library changes", () => {
  const made = [
    { kind: "rename", tool: "rename_folder", summary: "Renamed the folder “ML” → “ML2”", title: "ML", from: "ML", to: "ML2" },
    { kind: "label", tool: "create_label", summary: "Made the label “Qubits”", title: "Qubits", to: "Qubits" },
    { kind: "rename", tool: "rename_label", summary: "Renamed the label “A” → “B”", title: "A", from: "A", to: "B" },
    { kind: "label", tool: "label_page", summary: "Labels of “Attention”: +ML", page_id: "a", title: "Attention",
      added: ["ML"], removed: [] },
    { kind: "delete", tool: "delete_folder", summary: "Deleted the folder “Old”", block_id: "f", title: "Old", count: 2,
      chats: 0, revert: { tree: "folders", blocks: [], pages: {} } },
    { kind: "delete", tool: "delete_label", summary: "Deleted the label “ML”", block_id: "l", title: "ML", count: 1,
      revert: { tree: "labels", blocks: [], pages: {} } },
  ];
  for (const a of made) {
    assert.equal(isChange(a), true, `${a.tool} is a change`);
    assert.equal(changePlace(a), "library", `${a.tool} landed in the library`);
  }
  const { library, notes } = splitActions(made);
  assert.deepEqual(library.map((a) => a.tool), made.map((a) => a.tool));
  assert.deepEqual(notes, []);
  // A label call that changed nothing is not a change.
  assert.equal(isChange({ kind: "label", tool: "label_page", summary: "ok — the page's labels already are that; nothing changed",
    noop: true }), false);
  const titleOf = (id) => (id === "a" ? "Attention" : "");
  assert.equal(runningLabel({ tool: "delete_folder", args: { folder: "ML" } }), "Deleting the folder ML…");
  assert.equal(runningLabel({ tool: "delete_folder", args: {} }), "Deleting a folder…");
  assert.equal(runningLabel({ tool: "label_page", args: { page_id: "a" } }, titleOf), "Changing the labels of “Attention”…");
  assert.equal(runningLabel({ tool: "label_page", args: { page_id: "zz" } }, titleOf), "Changing a page's labels…");
  assert.equal(runningLabel({ tool: "rename_folder", args: { folder: "ML" } }), "Renaming the folder ML…");
  assert.equal(runningLabel({ tool: "rename_label", args: { label: "to-read" } }), "Renaming the label “to-read”…");
  assert.equal(runningLabel({ tool: "create_label", args: { label: "Qubits" } }), "Making the label “Qubits”…");
  assert.equal(runningLabel({ tool: "delete_label", args: {} }), "Deleting a label…");
});

test("the running step reads as what the agent is doing", () => {
  const titleOf = (id) => (id === "a" ? "Attention" : "");
  assert.equal(runningLabel({ tool: "search_library", args: { query: "scaled dot-product" } }), "Searching library for “scaled dot-product”…");
  assert.equal(runningLabel({ tool: "read_page", args: { page_id: "a" } }, titleOf), "Reading “Attention”…");
  assert.equal(runningLabel({ tool: "read_page", args: { page_id: "zz" } }, titleOf), "Reading a page…");
  assert.equal(runningLabel({ tool: "something_new", args: {} }), "Working…");
  assert.equal(runningLabel({ tool: "search_web", args: { query: "raman lab" } }), "Searching the web for “raman lab”…");
  assert.equal(runningLabel({ tool: "fetch_url", args: { url: "https://www.example.org/docs/a?b=1" } }), "Reading example.org…");
  assert.equal(runningLabel({ tool: "fetch_url", args: { url: "not a url" } }), "Reading a web page…");
  assert.equal(runningLabel({ tool: "related_papers", args: { source: "doi:10.1/x" } }), "Following citations of doi:10.1/x…");
  assert.equal(runningLabel({ tool: "related_papers", args: {} }), "Following citations of a paper…");
  // The arguments a change is about: the new title, the folder, the edit's mode.
  assert.equal(runningLabel({ tool: "rename_page", args: { page_id: "a", title: "Ada2019" } }, titleOf), "Renaming “Attention” to “Ada2019”…");
  assert.equal(runningLabel({ tool: "rename_page", args: { page_id: "zz", title: "Ada2019" } }, titleOf), "Renaming to “Ada2019”…");
  assert.equal(runningLabel({ tool: "move_page", args: { page_id: "a", folder: "ML/Generative" } }, titleOf), "Moving “Attention” to ML/Generative…");
  assert.equal(runningLabel({ tool: "move_page", args: { page_id: "a", folder: "" } }, titleOf), "Moving “Attention”…");
  assert.equal(runningLabel({ tool: "edit_block", args: { mode: "append" } }), "Appending to a note…");
  assert.equal(runningLabel({ tool: "edit_block", args: {} }), "Editing a note…");
  // read_block names the page when its block id is one; list_pages its filter.
  assert.equal(runningLabel({ tool: "read_block", args: { block_id: "a" } }, titleOf), "Reading notes of “Attention”…");
  assert.equal(runningLabel({ tool: "read_block", args: { block_id: "b7" } }, titleOf), "Reading notes…");
  assert.equal(runningLabel({ tool: "list_pages", args: { folder: "ML" } }), "Listing pages in ML…");
  assert.equal(runningLabel({ tool: "list_pages", args: { label: "to-read", folder: "ML" } }), "Listing pages labelled “to-read”…");
  assert.equal(runningLabel({ tool: "view_ink", args: { block_id: "i1" } }), "Looking at handwriting…");
  assert.equal(runningLabel({ tool: "save_paper", args: { source: "arXiv:2601.1", title: "Attention" } }), "Saving Attention to your library…");
  assert.equal(runningLabel({ tool: "save_paper", args: { source: "arXiv:2601.1" } }), "Saving arXiv:2601.1 to your library…");
  assert.equal(runningLabel({ tool: "restore_page", args: { page_id: "a" } }, titleOf), "Restoring “Attention”…");
  assert.equal(runningLabel({ tool: "list_deleted", args: {} }), "Looking in Recently deleted…");
});

test("a batch of calls reads as how many, not as one of them", () => {
  assert.equal(runningLabel({ tool: "fetch_paper", batch: 4 }), "Fetching 4 documents…");
  assert.equal(runningLabel({ tool: "fetch_url", batch: 3 }), "Reading 3 web pages…");
  assert.equal(runningLabel({ tool: "read_page", batch: 2 }), "Reading 2 pages…");
  assert.equal(runningLabel({ tool: "", batch: 3, tools: ["read_page", "search_library"] }),
    "Running 3 steps at once…");
  // One call still names what it is doing.
  assert.equal(runningLabel({ tool: "fetch_paper", batch: 1, args: { source: "doi:10.1/x" } }),
    "Fetching doi:10.1/x…");
});

test("a call naming several pages reads as how many, and counts each page as a change", () => {
  assert.equal(runningLabel({ tool: "move_page", items: 12, args: { folder: "QEC" } }), "Moving 12 pages to QEC…");
  assert.equal(runningLabel({ tool: "move_page", items: 12, args: { folder: "" } }), "Moving 12 pages…");
  assert.equal(runningLabel({ tool: "rename_page", items: 37, args: {} }), "Renaming 37 pages…");
  assert.equal(runningLabel({ tool: "label_page", items: 2, args: {} }), "Changing the labels of 2 pages…");
  assert.equal(runningLabel({ tool: "restore_page", items: 5, args: {} }), "Restoring 5 pages…");
  // cite takes page_ids too: its label stays its own.
  assert.equal(runningLabel({ tool: "cite", items: 3, args: {} }), "Looking up citation records…");
  // One page: the server lifts it into the one-page arguments, which read as before.
  const titleOf = (id) => (id === "a" ? "Attention" : "");
  assert.equal(runningLabel({ tool: "rename_page", items: 1, args: { page_id: "a", title: "Ada2019" } }, titleOf),
    "Renaming “Attention” to “Ada2019”…");
  assert.equal(runningLabel({ tool: "move_page", items: 1, args: { page_id: "a", folder: "QEC" } }, titleOf),
    "Moving “Attention” to QEC…");
  assert.equal(runningLabel({ tool: "label_page", args: { page_id: "a" } }, titleOf), "Changing the labels of “Attention”…");
  assert.equal(changeCount({ items: [1, 2, 3] }), 3);
  assert.equal(changeCount({}), 1);
  assert.equal(changeCount({ items: [] }), 1);
  const batch = { kind: "label", tool: "label_page", summary: "Labels of 3 pages: +x", added: ["x"], removed: [], changes: 3,
    items: [{ page_id: "a", title: "A", added: ["x"], removed: [] }, { page_id: "b", title: "B", added: ["x"], removed: [] },
      { page_id: "c", title: "C", added: ["x"], removed: [] }] };
  assert.equal(isChange(batch), true);
  assert.equal(changePlace(batch), "library");
  assert.deepEqual(splitActions([batch]).library, [batch]);
});

test("a call that hands a document to a helper says so, and each helper says what it is doing", () => {
  assert.equal(runningLabel({ tool: "read_paper", args: { source: "arXiv:1905.00450", title: "Cat qubits" } }),
    "A helper is reading “Cat qubits”…");
  assert.equal(runningLabel({ tool: "read_paper", args: { source: "arXiv:1905.00450" } }), "A helper is reading arXiv:1905.00450…");
  assert.equal(runningLabel({ tool: "read_paper", batch: 3 }), "3 helpers are reading documents…");
  const helper = { id: "h1", label: "Cat qubits", state: "reading", steps: 0 };
  assert.equal(helperStatus(helper), "Starting…");
  assert.equal(helperStatus({ ...helper, step: { tool: "fetch_paper", args: { source: "arXiv:1905.00450" } } }),
    "Fetching arXiv:1905.00450…");
  assert.equal(helperStatus({ ...helper, steps: 2 }), "Thinking…");
  assert.equal(helperStatus({ ...helper, state: "answering", steps: 2 }), "Writing its answer…");
  assert.equal(helperStatus({ ...helper, state: "done", steps: 2 }), "Done · 2 steps");
  assert.equal(helperStatus({ ...helper, state: "failed" }), "Could not read it");
  // A wall is what the row ends on, whatever the helper answered about it.
  assert.equal(helperStatus({ ...helper, state: "done", steps: 1, blocked: "journals.example.org" }),
    "Needs your browser: journals.example.org · 1 step");
});

test("a helper's newest state replaces its last; a second run on a document takes the finished row", () => {
  const a = { id: "h1", label: "A", state: "reading", steps: 0 };
  const b = { id: "h2", label: "B", state: "reading", steps: 0 };
  let helpers = withHelper(withHelper([], a), b);
  helpers = withHelper(helpers, { ...a, state: "done", steps: 1, blocked: "example.org" });
  assert.deepEqual(helpers.map((h) => [h.id, h.state]), [["h1", "done"], ["h2", "reading"]]);
  // The browser delivered A, so the same call runs again with a new helper.
  helpers = withHelper(helpers, { id: "h3", label: "A", state: "reading", steps: 0 });
  assert.deepEqual(helpers.map((h) => h.id), ["h2", "h3"]);
  // Two helpers still at work on one document keep a row each.
  assert.deepEqual(withHelper([a], { id: "h4", label: "A", state: "reading", steps: 0 }).map((h) => h.id), ["h1", "h4"]);
});

test("a chip says which copy was read, how it came and how long it took", () => {
  assert.equal(chipNote({ version: "publisher", ms: 2400 }), "publisher PDF · 2.4s");
  assert.equal(chipNote({ version: "submitted" }), "open-access, preprint");
  assert.equal(chipNote({ probe: true }), "front matter only");
  assert.equal(chipNote({ delivered: true }), "from your browser");
  // Reads of one document are told apart by their pages; a page read says its own in its summary.
  assert.equal(chipNote({ kind: "fetch", version: "publisher", pdf_pages: [3, 6] }), "publisher PDF · pp. 3–6");
  assert.equal(chipNote({ kind: "fetch", pdf_pages: [7, 7], ms: 1200 }), "p. 7 · 1.2s");
  assert.equal(chipNote({ kind: "read", pdf_pages: [1, 5] }), "");
  // A helper's chip counts its calls.
  assert.equal(chipNote({ kind: "helper", steps: 4, version: "preprint", ms: 50600 }), "4 steps · arXiv preprint · 50.6s");
  // Nothing worth saying: a fast call of unknown version.
  assert.equal(chipNote({ ms: 120 }), "");
  assert.equal(chipNote(null), "");
});

test("what the agent draws or places on a page is a note change; a page it makes is a library one", () => {
  const placed = ["draw", "add_text_box", "place_picture", "add_sheet"].map((tool) => (
    { kind: "create", tool, summary: "Drew a line on “N”", page_id: "n", block_id: "b", title: "N",
      revert: { after: "", parent: "n", position: "a0", props: {} } }));
  for (const a of placed) {
    assert.equal(isChange(a), true, a.tool);
    assert.equal(changePlace(a), "notes", a.tool);
  }
  assert.deepEqual(placed.map((a) => noteChangeText(a, "N")),
    ["Drew on N", "Added a text box to N", "Placed a picture on N", "Added a page of paper to N"]);
  assert.equal(noteChangeText({ kind: "highlight", tool: "highlight", area: true }, "N"), "Highlighted an area in N");
  const page = { kind: "create", tool: "create_page", summary: "Made the page “P”", page_id: "p", block_id: "p",
    title: "P", to: "readout", revert: { made: "p" } };
  assert.equal(isChange(page), true);
  assert.equal(changePlace(page), "library");
  // showing a page and an export are steps, never changes
  const shown = { kind: "show", tool: "show_page", summary: "Showed “N”", page_id: "n", show: { page_id: "n" } };
  const exported = { kind: "export", tool: "export", summary: "Exported “N” as Markdown", job: { id: "j" } };
  assert.equal(isChange(shown) || isChange(exported), false);
  assert.equal(stepsSummary([shown, exported]), "2 steps · showed you a page, exported 1 file");
  assert.equal(runningLabel({ tool: "draw", args: { page_id: "n", pdf_page: 3 } }), "Drawing on PDF page 3…");
  assert.equal(runningLabel({ tool: "draw", args: { sheet_id: "s" } }), "Drawing on a page of paper…");
});
