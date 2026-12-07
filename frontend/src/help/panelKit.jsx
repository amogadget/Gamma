// What the Help panel's views share (help/HelpPanel.jsx; docs/dev/help.md
// "The Help panel"): a topic's row and its mark, the user guide's link,
// the Settings panes this account may open, which element of a list is
// most in view, the header's title once a view's h2 has gone under it, and
// the actions Home and a topic both have (a seeded page, Show me).
import { useEffect, useState } from "react";
import { T, t } from "../shared/i18n/i18n.js";
import { IS_DESKTOP } from "../shared/lib/connector.js";
import {
  BookIcon, BotIcon, BracesIcon, ClockIcon, CloudIcon, DatabaseIcon, ExportIcon, EyeIcon, FileTextIcon, FilePlusIcon,
  FoldersIcon, HighlightIcon, KeyIcon, KeyboardIcon, LabelIcon, LanguagesIcon, LayoutIcon, LinkIcon, MessageSquareIcon, MicIcon,
  NotebookIcon, PenIcon, PlayIcon, QuoteMarkIcon, SearchIcon, ShareIcon, ShieldIcon, SlashIcon, SparklesIcon, SyncedFolderIcon,
  TerminalIcon, UserIcon, UsersIcon,
} from "../shared/ui/Icons";
import { PANE_LABELS } from "../settings/settingsNavigation.js";
import { WHATS_NEW, helpBus } from "./helpBus.js";

// The user guide on the site; a topic's link goes to its section there.
export const GUIDE_URL = "https://gammapdf.com/docs/";
export const guideLink = (topic) => (topic?.guide ? `${GUIDE_URL}#${topic.guide}` : GUIDE_URL);

// Each topic's mark on its row's disc; a topic not listed takes its group's.
const TOPIC_ICONS = {
  "getting-started": PlayIcon,
  "add-papers": FilePlusIcon, highlights: HighlightIcon, handwriting: PenIcon, notebooks: NotebookIcon, recording: MicIcon,
  reading: LanguagesIcon,
  notes: FileTextIcon, "page-links": LinkIcon, "editing-modes": EyeIcon,
  "ai-chat": SparklesIcon, "library-agent": ShieldIcon, skills: SlashIcon, "local-agents": TerminalIcon,
  "agent-comments": BotIcon, assistants: BracesIcon, "ai-services": KeyIcon,
  "synced-folders": SyncedFolderIcon, zotero: QuoteMarkIcon, "import-export": ExportIcon,
  "folders-labels": LabelIcon, organize: SearchIcon, "windows-tabs": LayoutIcon, tasks: ClockIcon,
  sharing: ShareIcon, comments: MessageSquareIcon, workspaces: UsersIcon,
  "cloud-sync": CloudIcon, backups: DatabaseIcon, keyboard: KeyboardIcon,
};
const GROUP_ICONS = { read: BookIcon, notes: FileTextIcon, ai: SparklesIcon, files: SyncedFolderIcon, library: FoldersIcon,
  together: UsersIcon, account: UserIcon };
const iconOf = (topic) => topic?.icon || TOPIC_ICONS[topic?.id] || GROUP_ICONS[topic?.group] || BookIcon;
// What's new as the search finds it: a row after the topics it ties with.
export const NEWS_ROW = { id: WHATS_NEW, icon: SparklesIcon, parts: [], title: T("What's new"),
  summary: T("What came in the latest versions of Gamma"), keywords: T("new, release, update, version, changes, changelog") };

export function TopicDisc({ topic, tone }) {
  const Icon = iconOf(topic);
  return <span className="helpDisc" data-tone={tone} aria-hidden="true"><Icon size={16} /></span>;
}

export function TopicRow({ topic, title, summary, go, result = false }) {
  return (
    <button type="button" className="helpRow" data-topic={topic.id} data-result={result ? "" : undefined} onClick={() => go(topic.id)}>
      <TopicDisc topic={topic} />
      <span className="helpRowText">
        <span className="helpRowTitle">{title || t(topic.title)}</span>
        <span className="helpRowSummary">{summary || t(topic.summary)}</span>
      </span>
    </button>
  );
}

// The panes only an admin has (Settings' own rule is SettingsDialog's
// `available`; App's `settingsPanes`, when it passes them, wins).
const ADMIN_PANES = new Set(["users", "server"]);
// The panes this account may open, for the search's Settings entries and a
// topic's "Open Settings ›": the open dialog's rail, else Settings' rule
// as far as Help can tell (no admin's panes; Local agents in the desktop
// app, where Gamma finds the agents; no Integrations or Account for a
// guest).
export function panesFor(app) {
  if (Array.isArray(app.settingsPanes)) return app.settingsPanes;
  const guest = !!app.meets?.({ guest: true });
  return Object.keys(PANE_LABELS).filter((id) => !ADMIN_PANES.has(id)
    && !(id === "agents" && !IS_DESKTOP) && !((id === "integrations" || id === "account") && guest));
}

// The seeded pages Help opens (Start here's Practise on, a topic's Try it):
// App's openSeeded(kind) is false once the user has deleted the page, and
// Help then says so in its note.
export const SEEDED = {
  welcome: { missing: T("The Welcome page is not in your library any more."), tryIt: T("Try it on the Welcome page") },
  sketchbook: { missing: T("The Sketchbook is not in your library any more."), tryIt: T("Try it in the Sketchbook") },
};
export function openSeeded(app, kind, setNote) {
  if (app.openSeeded?.(kind)) helpBus.close();
  else setNote(t(SEEDED[kind].missing));
}

// Show me (a topic's, a tip's in the search): the guide rings the real
// control (guide.show, a transient run, which closes Help), or says
// `missing` when it cannot start here.
export function showOr(guide, id, steps, requires, missing, setNote) {
  if (!guide?.show?.(id, steps, requires)) setNote(missing);
}

// Which of `selector`'s elements under `boxRef` is most in view of the
// scroller around them (the data-index on it or around it: its part's,
// its card's), or -1 while none is half in view; of two as far in view,
// the first. `count` is how many there are, so a new set is observed again.
export function useMostInView(boxRef, selector, count) {
  const [active, setActive] = useState(-1);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof IntersectionObserver !== "function") return undefined;
    const ratios = new Map();
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) ratios.set(Number(entry.target.closest("[data-index]")?.dataset.index), entry.intersectionRatio);
      let best = -1, most = 0.5;
      for (const [i, ratio] of ratios) if (ratio >= most && (best < 0 || ratio > most || i < best)) { best = i; most = ratio; }
      setActive(best);
    }, { root: box.closest(".helpBody"), threshold: [0, 0.25, 0.5, 0.75, 1] });
    for (const el of box.querySelectorAll(selector)) io.observe(el);
    return () => io.disconnect();
  }, [boxRef, selector, count]);
  return active;
}

// The header takes a view's title once its h2 has gone under it.
export function useTitleUnder(titleRef, bodyRef, onTitleUnder) {
  useEffect(() => {
    const title = titleRef.current, body = bodyRef.current;
    if (!title || !body || typeof IntersectionObserver !== "function") return undefined;
    // The latest entry: one delivery may carry several crossings, oldest first.
    const io = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      onTitleUnder(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0));
    }, { root: body, threshold: 0 });
    io.observe(title);
    return () => { io.disconnect(); onTitleUnder(false); };
  }, [titleRef, bodyRef, onTitleUnder]);
}
