// Help topic "Folders and labels" (docs/dev/help.md "Topics"): a folder is
// a dynamic label. Both are tags on the page
// (properties.folders, properties.labels), never copies; a label lists
// exactly the pages that carry it, a folder every page filed in it or
// below it, worked out as it is filed (blocks_store.pages_in_folder), which
// is what its count, share, export, chat and search scope read.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "folders-labels",
  group: "library",
  ...TITLES["folders-labels"],
  keywords: T("tag, tags, label, labels, folder, folders, subfolder, nested, collection, Zotero collection, category, file, filing, organize, sort papers, copy, duplicate, share a folder"),
  parts: [
    { clip: "labels-folders", title: T("One paper, many places"),
      steps: [
        { beat: 0, text: T("Click a paper's label row and type a folder's name") },
        { beat: 1, text: T("Pick a second folder: it is the same paper in both") },
        { beat: 2, text: T("Pick **New label** to tag it with any other word") },
        { beat: 3, text: T("Labels and folders tag a paper; neither copies it") },
      ] },
    { clip: "folder-dynamic", title: T("A folder is a dynamic label"),
      steps: [
        { beat: 0, text: T("Right-click a folder, then **Share…**") },
        { beat: 1, text: T("**Share** makes one link to every paper below the folder") },
        { beat: 2, text: T("Later, drag another paper onto a subfolder") },
        { beat: 3, text: T("The folder above counts it, and its link opens it, by itself") },
      ] },
    { clip: "label-find", title: T("A label is a word you search for"),
      steps: [
        { beat: 0, text: T("Click **Search** or press {key:app.searchAll}, then type the label") },
        { beat: 2, text: T("Press {key:Tab} to make it a filter chip") },
        { beat: 3, text: T("The results are exactly the papers that carry it") },
      ] },
  ],
  show: {
    requires: { view: "home" },
    missing: T("Open the library, then press Show me again."),
    steps: [
      { anchor: "home.labelsView", placement: "bottom", optional: true,
        title: T("**Labels** lists every label, with how many papers carry it"),
        scene: [{ point: "home.labelsView" }] },
      { anchor: "home.filter", placement: "bottom",
        title: T("Or type a label here to pick out its papers"),
        scene: [{ click: "home.filter", at: [0.3, 0.5] }, { type: "home.filter" }] },
    ],
  },
  guide: "labels-or-folders",
  related: ["organize", "sharing", "zotero"],
};
