// What a clip depicts of the app (docs/dev/help.md, "Clips"): the anchors
// of the controls it draws, the events of the outcome it shows, the dock
// zones it lands in — for the clips that show a gesture on a real control.
// tests/helpClips.test.mjs holds the anchors, events and zones to
// guide/anchors.js, guide/events.js and scene.js, and tests/guide.test.mjs
// holds a tour step showing the clip to them: it points at one of its
// anchors and advances on one of its events. A clip draws behaviour, not
// pixels, so restyling a control leaves it right; changing what the gesture
// does fails those tests, which name the clip to redraw.
//
// Plain data with no imports, so the tests read it under node.
export const CLIP_SHOWS = {
  "window-dock": { anchors: ["chat.grip"], events: ["window.moved", "window.collapsed"], zones: ["bottom", "left"] },
  "highlight-note": { anchors: ["pdf.viewer", "pdf.highlightColor", "dock.notes", "notes.highlight"], events: ["highlight.created"] },
  "chat-figure": { anchors: ["pdf.viewer", "chat.imageContext", "chat.composer", "chat.citation"], events: ["chat.sent"] },
  "ink-pen": { anchors: ["pdf.inkButton", "pdf.pane", "notes.ink"], events: ["ink.stroke"] },
  "notes-move": { anchors: ["notes.handle"], events: [] },
  "sheet-grow": { anchors: ["notes.sheet"], events: ["sheet.created"] },
  "highlight-jump": { anchors: ["pdf.highlight", "notes.highlight"], events: [] },
  "citation-jump": { anchors: ["chat.citation", "pdf.citation"], events: ["chat.cited", "citation.shown"] },
  "record-replay": { anchors: ["viewer.record", "recording.pill", "recording.card"], events: ["recording.stopped", "recording.played"] },
  "search-filter": { anchors: ["search.input", "search.results"], events: ["search.results", "search.filtered"] },
  "ink-lasso": { anchors: ["pdf.pane", "ink.eraser", "ink.lasso", "ink.selection"], events: ["ink.erased", "ink.selected"] },
  "ink-shape": { anchors: ["ink.more", "ink.shape"], events: [] },
  "table-grow": { anchors: ["notes.tableAdd", "notes.table"], events: ["table.edited"] },
  "share-link": { anchors: ["share.link"], events: ["share.created"] },
  "library-select": { anchors: ["home.select", "home.card"], events: [] },
  "tasks-outlive": { anchors: ["header.tasks", "tasks.row"], events: ["job.started"] },
  "comment-passage": { anchors: ["pdf.highlightColor", "pdf.viewer"], events: ["comment.created"] },
  "zotero-link": { anchors: ["zotero.link", "sync.pill"], events: ["zotero.linked"] },
  "assistant-connect": { anchors: ["settings.assistantSetup"], events: ["mcp.connected"] },
  "tex-follow": { anchors: ["page.pushFile", "pdf.viewer"], events: ["page.fileReplaced"] },
  "paper-fetch": { anchors: ["header.add", "add.urlInput"], events: ["paper.fetched"] },
  "agent-comment": { anchors: ["comments.sendTo", "comments.thread"], events: ["comment.created"] },
  highlighters: { anchors: ["viewer.highlighter", "pdf.viewer"], events: ["highlighter.armed", "highlight.created"] },
  "notes-markdown": { anchors: ["dock.notes", "notes.editor"], events: [] },
  "agent-chat": { anchors: ["chat.agent", "chat.strip", "chat.composer"], events: ["chat.sent"] },
  "agent-ask": { anchors: ["chat.approval"], events: ["agent.asked"] },
  "agent-setup": { anchors: ["settings.localAgents"], events: [] },
  "agent-approve": { anchors: ["chat.approval", "chat.changes"], events: ["approval.shown"] },
  links: { anchors: ["pdf.page", "header.back"], events: ["nav.pushed", "nav.back"] },
  translate: { anchors: ["viewer.translate", "pdf.page"], events: [] },
  metadata: { anchors: ["page.metadata"], events: [] },
  "assistant-edit": { anchors: ["settings.assistantAccess"], events: [] },
  "page-notebook": { anchors: ["sheet.notebookView", "viewer.notesView"], events: [] },
  "text-box": { anchors: ["ink.text"], events: [] },
};
