// Every guide by id: the first tour (Your first paper, with its welcome
// deck), the two setup guides, each started from its Help topic, then the
// tips (hints.js). Everything else Gamma teaches is a Help topic
// (help/topics/).
//
// The order is the priority: of two guides one moment could offer, the one
// listed first wins the load's one offer. Add a guide to its file, and a
// new file here.
import firstRun from "./firstRun.js";
import zoteroLink from "./zoteroLink.js";
import assistants from "./assistants.js";
import hints from "./hints.js";

export const TOURS = Object.fromEntries([firstRun, zoteroLink, assistants, ...hints].map((t) => [t.id, t]));
