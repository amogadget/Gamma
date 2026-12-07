// The Help topics (docs/dev/help.md "Topics"): one file each in topics/,
// here in Help's order, with the groups Help's home lists them under. Only
// lazy code imports this (HelpPanel's views, the hover card, useWhatsNew by
// import()); a (?) on the first screen names its topic through titles.js,
// where each topic's title and summary are.
//
// A topic: { id, group (a GROUPS id; null for Start here), title, summary
// (...TITLES[id]), keywords? (T(): comma-separated words search also
// matches), since? (the version it came in: "New" on Help's home and
// What's new, help/whatsNew.js), needs?, parts (1-3: { clip, title, steps:
// [{ beat?, text }], since? (a part that came in later than its topic) }),
// show?, tour?, settings? (a settingsNavigation.js SECTIONS key), tryIt?
// ("welcome" | "sketchbook"), guide (a heading id of
// docs/user_guide/user_guide.md), related? }.
import { T } from "../shared/i18n/i18n.js";
import gettingStarted from "./topics/getting-started.js";
import addPapers from "./topics/add-papers.js";
import highlights from "./topics/highlights.js";
import handwriting from "./topics/handwriting.js";
import notebooks from "./topics/notebooks.js";
import recording from "./topics/recording.js";
import reading from "./topics/reading.js";
import notes from "./topics/notes.js";
import pageLinks from "./topics/page-links.js";
import editingModes from "./topics/editing-modes.js";
import aiChat from "./topics/ai-chat.js";
import libraryAgent from "./topics/library-agent.js";
import skills from "./topics/skills.js";
import localAgents from "./topics/local-agents.js";
import agentComments from "./topics/agent-comments.js";
import assistants from "./topics/assistants.js";
import aiServices from "./topics/ai-services.js";
import syncedFolders from "./topics/synced-folders.js";
import zotero from "./topics/zotero.js";
import importExport from "./topics/import-export.js";
import foldersLabels from "./topics/folders-labels.js";
import organize from "./topics/organize.js";
import windowsTabs from "./topics/windows-tabs.js";
import tasks from "./topics/tasks.js";
import sharing from "./topics/sharing.js";
import comments from "./topics/comments.js";
import workspaces from "./topics/workspaces.js";
import cloudSync from "./topics/cloud-sync.js";
import backups from "./topics/backups.js";
import keyboard from "./topics/keyboard.js";

// Help's home lists the groups in this order, each a section label over
// its topics' rows. Start here (the getting-started topic) is no group.
export const GROUPS = [
  { id: "read", label: T("Read & annotate") },
  { id: "notes", label: T("Notes & writing") },
  { id: "ai", label: T("AI & agents") },
  { id: "files", label: T("Files & sync") },
  { id: "library", label: T("Library & windows") },
  { id: "together", label: T("Share & collaborate") },
  { id: "account", label: T("Account & server") },
];

// The topic Start here opens.
export const START_TOPIC = "getting-started";

export const TOPICS = [
  gettingStarted,
  addPapers, highlights, handwriting, notebooks, recording, reading,
  notes, pageLinks, editingModes,
  aiChat, libraryAgent, skills, localAgents, agentComments, assistants, aiServices,
  syncedFolders, zotero, importExport,
  foldersLabels, organize, windowsTabs, tasks,
  sharing, comments, workspaces,
  cloudSync, backups, keyboard,
];

const BY_ID = new Map(TOPICS.map((topic) => [topic.id, topic]));
export const topicById = (id) => BY_ID.get(id) || null;
export const topicsOf = (group) => TOPICS.filter((topic) => topic.group === group);
