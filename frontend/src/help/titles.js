// Every Help topic's title and one-line summary by id, for what names a
// topic before Help itself loads: a (?)'s accessible name ("Help: {title}")
// and its description. It is in the startup chunk with HelpButton, so it
// holds these words only; the topics themselves (topics.js) are lazy, and
// each takes its title and summary from here (...TITLES[id]).
import { T } from "../shared/i18n/i18n.js";

export const TITLES = {
  "getting-started": { title: T("Getting started"), summary: T("Add a paper, highlight it and keep notes beside it.") },
  "add-papers": { title: T("Add papers"), summary: T("Bring papers in by link, DOI, arXiv id, file or from your browser.") },
  highlights: { title: T("Highlights"), summary: T("Mark passages in a PDF and find them again from your notes.") },
  handwriting: { title: T("Handwriting"), summary: T("Write and draw on PDFs and sheets with a pen, a mouse or a finger.") },
  notebooks: { title: T("Notebooks"), summary: T("Pages of paper to write on, among your notes or full size.") },
  recording: { title: T("Recording"), summary: T("Record a lecture while you write, and play it back from your strokes.") },
  reading: { title: T("Reading a paper"), summary: T("Follow links, translate pages and check a paper's details.") },
  notes: { title: T("Notes"), summary: T("Write in Markdown, move notes around and add tables.") },
  "page-links": { title: T("Links between pages"), summary: T("Link pages and notes, and keep pages inside pages.") },
  "editing-modes": { title: T("Editing, reviewing and reading"), summary: T("Suggest changes for someone else to accept, or read without editing.") },
  "ai-chat": { title: T("AI chat"), summary: T("Ask about the paper you are reading, with answers that cite it.") },
  "library-agent": { title: T("The library agent"), summary: T("Let the chat find, rename and file pages, asking before it changes anything.") },
  skills: { title: T("Skills"), summary: T("Saved instructions you run with /name in a message.") },
  "local-agents": { title: T("Agents on your computer"), summary: T("Let Codex or Claude Code on this computer work on your files from Gamma's chat.") },
  "agent-comments": { title: T("Agents in comments"), summary: T("Ask an agent in a comment, and it answers in the thread.") },
  assistants: { title: T("Assistants"), summary: T("Connect Claude Code, Codex or another assistant to your library.") },
  "ai-services": { title: T("AI services"), summary: T("Connect a service with your sign-in or key, and choose a model for each task.") },
  "synced-folders": { title: T("Synced folders"), summary: T("A library folder and a folder on your disk, kept in step.") },
  zotero: { title: T("Zotero"), summary: T("Link a Zotero library; highlights and notes travel both ways.") },
  "import-export": { title: T("Import and export"), summary: T("Bring in notes from other apps, and take everything with you.") },
  "folders-labels": { title: T("Folders and labels"), summary: T("Both tag a paper without copying it. A label is a word you search for; a folder is a label that nests, and holds everything filed below it.") },
  organize: { title: T("Organize your library"), summary: T("Act on several papers at once, and search the whole library.") },
  "windows-tabs": { title: T("Windows and tabs"), summary: T("Dock windows, put pages side by side and group your tabs.") },
  tasks: { title: T("Background tasks"), summary: T("Exports, imports and downloads run on the server while you work.") },
  sharing: { title: T("Sharing"), summary: T("Share a page or a folder by link, and work on it together.") },
  comments: { title: T("Comments"), summary: T("Discuss a passage with the people you share it with.") },
  workspaces: { title: T("Workspaces"), summary: T("Separate libraries: your own, shared ones and offline copies.") },
  "cloud-sync": { title: T("Gamma Cloud"), summary: T("Sign in with Gamma Cloud and carry your settings to every server you link.") },
  backups: { title: T("Backups"), summary: T("Snapshots to roll a workspace back to, taken on a schedule.") },
  keyboard: { title: T("Keyboard shortcuts"), summary: T("Every shortcut, and how to change it.") },
};

export const titleOf = (id) => TITLES[id] || null;
