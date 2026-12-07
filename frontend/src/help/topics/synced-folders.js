// Help topic "Synced folders" (docs/dev/help.md "Topics"): a library folder
// and a directory on this computer kept in step (synced-folder), a project
// directory worked in where it lies (work-folder: Choose files' (?) opens this
// part, index 1), and a page that follows a LaTeX build's PDF (tex-follow).
// Each step's beat is an index into its clip's data-beats.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "synced-folders",
  group: "files",
  ...TITLES["synced-folders"],
  keywords: T("vault, Obsidian, Markdown, disk, directory, this computer, push, pull, sync, project, repository, git, gammaignore, Choose files, Open with Gamma, LaTeX, latexmk, build, main.pdf, work folder"),
  needs: [
    { text: T("The Gamma desktop app, for a folder on this computer"), fact: "desktop", fix: { url: "https://gammapdf.com/#download" } },
  ],
  parts: [
    { clip: "synced-folder", title: T("Keep a folder in step"),
      steps: [
        { beat: 0, text: T("Right-click a folder, then **Sync with this computer…**") },
        { beat: 2, text: T("Set **Push** to everything, so edits on disk come in too") },
        { beat: 3, text: T("Press **Sync**: its pages are written to disk as Markdown notes") },
        { beat: 4, text: T("Edit a note in either place; the other follows") },
      ] },
    { clip: "work-folder", title: T("Work in a project folder"),
      steps: [
        { beat: 0, text: T("**Open with Gamma** on a folder, then tick files in **Choose files**") },
        { beat: 1, text: T("**Save**: each ticked file is a page in the folder's tree") },
        { beat: 2, text: T("Open a file where it lies; nothing is copied") },
        { beat: 3, text: T("Select lines and press the speech bubble to comment on them") },
      ] },
    { clip: "tex-follow", title: T("Follow a LaTeX build"),
      steps: [
        { beat: 0, text: T("Once the page pushes from `main.pdf` (**Document** menu), build as usual") },
        { beat: 1, text: T("Each new `main.pdf` your build writes becomes the page's PDF") },
        { beat: 2, text: T("Highlights move with their text; your notes stay") },
      ] },
  ],
  show: {
    missing: T("Open the library or a page, then press Show me again."),
    steps: [
      { anchor: "files.grip", open: "app.toggleFiles", title: T("Your folders and synced folders' files"),
        body: T("Open a file here; a synced folder's tree follows its directory."),
        scene: [{ point: "files.grip" }] },
      { anchor: "page.pushFile", requires: { desktop: true, hasPdf: true }, optional: true,
        title: T("Push from a file on this computer…"),
        body: T("Pick the PDF your build writes, such as main.pdf.") },
    ],
  },
  guide: "synced-folders-and-files",
  related: ["local-agents", "workspaces", "highlights"],
};
