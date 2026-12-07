// The dialog's own styles first, so every pane's stylesheet (imported
// with its pane below) comes after them in the chunk's CSS.
import "./settingsDialog.css";
import React from "react";
import { stepList, tabbables } from "../shared/ui/listKeys.js";
import { composing } from "../shared/lib/hotkeys.js";
import { backdropPress } from "../shared/ui/press.js";
import { API, apiJson, getCurrentWorkspace } from "../shared/lib/utils";
import { localeTag, t, tn } from "../shared/i18n/i18n.js";
import { Empty, Section, SectionLookContext, SettingsSyncContext } from "./SettingsKit";
import { SettingsDraftContext } from "./DialogKit";
import { PaneHead, NavAccountCard } from "./SettingsPaneKit";
import { SettingsNavContext, landOn } from "./settingsNav.js";
import { nativeHost } from "../shared/lib/host.js";
import { IS_DESKTOP } from "../shared/lib/connector.js";
import { touchScreen } from "../shared/lib/pointer.js";
import { showsLocalAgents } from "../chat/agents.js";
import { useLocalAgents } from "../chat/useLocalAgents.js";
import { AppearanceSettings } from "./SettingsAppearance";
import { ToolbarSettings } from "./SettingsToolbars";
import { ReadingPane } from "./SettingsReading";
import { HandwritingPane } from "./SettingsHandwriting";
import { KeyboardSettings } from "./SettingsKeyboard";
import { AiSettings } from "./SettingsAi";
import { AiUsagePane } from "./SettingsAiUsage.jsx";
import { SettingsAgents } from "./SettingsAgents";
import { ChatPane } from "./SettingsChat";
import { ToolsPane } from "./SettingsTools";
import { IntegrationSettings } from "./SettingsIntegrations";
import { UsersSettings } from "./SettingsUsers";
import { AccountSettings } from "./SettingsAccount";
import { WorkspacesSettings } from "./SettingsWorkspace";
import { WorkspaceBackups } from "./SettingsBackups";
import { MaintenancePane } from "./SettingsMaintenance";
import { ServerSettings } from "./SettingsServer";
import { HelpPane } from "./SettingsHelp";
import { dotTone } from "../app/notices";
import { PANE_LABELS, resolveSettingsPane, settingsIntent, settingsSection } from "./settingsNavigation";
import { hostCaps, searchSettings } from "./settingsSearch.js";
import { SettingsReadsContext, createSettingsReads, useSettingsRead } from "./settingsReads.js";
import { TranslationSettings } from "./SettingsTranslation";
import { CitationSettings } from "./SettingsCitations";
import {
  ActivityIcon, BookIcon, BotIcon, ChevronLeftIcon, ChevronRightIcon, ContrastIcon, DatabaseIcon, FoldersIcon, HardDriveIcon,
  HelpCircleIcon, KeyboardIcon, LanguagesIcon, LinkIcon, MessageSquareIcon, PanelTopIcon, PenIcon, QuoteMarkIcon, SearchIcon,
  ServerIcon, SlidersIcon, SparklesIcon, UserIcon, UsersIcon, XIcon,
} from "../shared/ui/Icons";
import { DialogOverlay } from "../shared/ui/Surfaces";
import { helpBus } from "../help/helpBus.js";

// One rail: the account card on top (the Account & sync pane), then
// captioned groups — everyday preferences, AI, the library's housekeeping
// and, for admins only, Administration (it changes the server for everyone)
// — with Help & diagnostics pinned to the bottom. Every pane is one click
// from any other; nothing opens a second dialog. A pane holds one subject:
// how things look (Appearance) apart from what the bars offer (Toolbars),
// papers and notes (Reading & editing) apart from the pen (Handwriting) and
// from what citing them makes (Citations, Zotero's Cite pane),
// the agents on the account's computers (Local agents, offered only with
// one to show) apart from the models and the AI services that supply them
// (Models). A pane's head says its rail label (the e2e harness's
// settingsPane() opens a pane by it).
// (Each pane's label is settingsNavigation.js PANE_LABELS.)
const railItem = (id, Icon) => [id, PANE_LABELS[id], Icon];
const ACCOUNT_NAV = railItem("account", UserIcon);
const PREFERENCE_NAV = [
  railItem("appearance", ContrastIcon),
  railItem("toolbars", PanelTopIcon),
  railItem("reading", BookIcon),
  railItem("handwriting", PenIcon),
  railItem("citations", QuoteMarkIcon),
  railItem("translation", LanguagesIcon),
  railItem("keyboard", KeyboardIcon),
];
const AI_NAV = [
  railItem("agents", BotIcon),
  railItem("ai", SparklesIcon),
  railItem("usage", ActivityIcon),
  railItem("assistant", MessageSquareIcon),
  railItem("tools", SlidersIcon),
  railItem("integrations", LinkIcon),
];
const LIBRARY_NAV = [
  railItem("workspaces", FoldersIcon),
  railItem("backups", DatabaseIcon),
  railItem("maintenance", HardDriveIcon),
];
const ADMIN_NAV = [
  railItem("users", UsersIcon),
  railItem("server", ServerIcon),
];
const HELP_NAV = railItem("diagnostics", HelpCircleIcon);

// The dialog's own phone layout (settings.css): the rail is the index then.
const PHONE_LAYOUT = "(max-width: 620px)";

// Whether the window is a phone's for the dialog's layout, followed as it
// changes (a turned phone, a narrowed window).
function usePhoneLayout() {
  const [phone, setPhone] = React.useState(() => window.matchMedia(PHONE_LAYOUT).matches);
  React.useEffect(() => {
    const query = window.matchMedia(PHONE_LAYOUT);
    const follow = () => setPhone(query.matches);
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
  return phone;
}

// --- the dialog -------------------------------------------------------------

// The label with each query word marked where it occurs.
function MarkedText({ text, words }) {
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  if (!pattern) return text;
  return text.split(new RegExp(`(${pattern})`, "gi")).map((part, i) => (i % 2
    ? <mark key={i} className="settingsSearchMark">{part}</mark> : part));
}

// Search results that explain themselves: per match the pane's icon, the
// label with the query marked, the row's hint, and "Pane › Section" on the
// right, the matches one card of rows. More than six results fall into one
// card per pane under its caption (the right side then names only the
// section).
function SearchResults({ results, query, nav, onPick }) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const paneOf = (id) => nav.find(([key]) => key === id);
  const grouped = results.length > 6;
  const panes = grouped ? [...new Set(results.map((r) => r.pane))] : [null];
  return <SectionLookContext.Provider value="card">{panes.map((group) => {
    const [, paneLabel] = group ? paneOf(group) : [];
    return (
      <Section key={group || "all"} title={group ? t(paneLabel) : undefined}>
        {results.filter((r) => !group || r.pane === group).map((r) => {
          const [, label, Icon] = paneOf(r.pane);
          const where = grouped ? r.section || "" : [t(label), r.section].filter(Boolean).join(" › ");
          return (
            <button key={`${r.pane}:${r.label}`} type="button" className={`uiBtn settingsSearchResult${r.hint ? " hasHint" : ""}`}
              onClick={() => onPick(r.pane, r.target)}>
              <span className="setIcon"><Icon size={16} /></span>
              <span className="settingText">
                <span className="settingLabel"><MarkedText text={r.label} words={words} /></span>
                {r.hint ? <span className="settingDesc">{r.hint}</span> : null}
              </span>
              <small>{where}</small>
            </button>
          );
        })}
      </Section>
    );
  })}</SectionLookContext.Provider>;
}

// What the unsaved-edits question says: the drafts by name when every one
// has one ("Chat › Prompts has unsaved edits."), else the general sentence.
function unsavedLine(drafts) {
  const labels = [...new Set(drafts.map((draft) => draft.label))];
  if (!labels.length || labels.some((label) => typeof label !== "string" || !label)) {
    return t("You have unsaved edits. Keep editing or discard them to continue.");
  }
  const what = new Intl.ListFormat(localeTag(), { type: "conjunction" }).format(labels);
  return labels.length === 1 ? t("{what} has unsaved edits.", { what }) : t("{what} have unsaved edits.", { what });
}

const SYNC_POLL_MS = 15000;
const SYNC_SOON_MS = 6000; // the server pushes to Gamma Cloud 5 s after a change lands

// How long a pane opened from the sidebar waits for its reads before it
// shows with what it has: about a round trip and a half on a slow link.
const HOLD_MS = 250;

// The account profile's sync state for the section tags while the dialog is
// open: this browser's (useProfileSync, `local`, per preference name) plus
// this server's with Gamma Cloud (GET /api/auth/cloud/sync-status, `cloud`,
// account-wide), polled every 15 s, again as soon as a local change has been
// saved, and sooner while a push waits. Every answer also goes to the local
// hook's noteCloud, which then knows when its last push reached the cloud.
// `refresh()` polls again at once (after Settings → Account & sync synced by hand).
function useCloudSyncStatus(open, local) {
  const [cloud, setCloud] = React.useState(null);
  const [tick, setTick] = React.useState(0);
  const refresh = React.useCallback(() => setTick((n) => n + 1), []);
  const signedIn = !!local && local.state !== "signed-out";
  const saved = local?.state === "loaded";
  const noteCloud = local?.noteCloud;
  React.useEffect(() => {
    if (!open || !signedIn) { setCloud(null); return undefined; }
    let stopped = false;
    let timer = null;
    const poll = () => {
      apiJson(`${API}/auth/cloud/sync-status`).catch(() => null).then((d) => {
        if (stopped) return;
        if (d) { setCloud(d); noteCloud?.(d.profile); }
        const soon = d?.profile?.state === "pending" && !d.profile.error;
        timer = setTimeout(poll, soon ? SYNC_SOON_MS : SYNC_POLL_MS);
      });
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [open, signedIn, saved, noteCloud, tick]);
  return React.useMemo(() => ({ local, cloud, refresh }), [local, cloud, refresh]);
}

// `activePane` "home" (settingsNavigation.js): Settings was opened without
// naming a pane (the account menu's Settings… with no notice, Ctrl+,), so a
// phone shows the category index first; a pane asked for (a notice, a link,
// an entry point) opens on it.
export default function SettingsDialog({
  activePane, onPaneChange, onClose, papers, keyboard, library, ai, prompts,
  context, users, workspace, backups, server, diagnostics, profileSync, notices,
}) {
  const syncState = useCloudSyncStatus(!!activePane, profileSync);
  // What the panes read, kept while the dialog is open (settingsReads.js).
  const reads = React.useMemo(() => createSettingsReads(), [!!activePane]); // eslint-disable-line react-hooks/exhaustive-deps
  const who = React.useMemo(() => ({ admin: !!users?.isAdmin, signedIn: !!users?.me && !users.isGuest, desktop: IS_DESKTOP,
    lang: papers?.translateLang }),
    [users?.isAdmin, users?.me, users?.isGuest, papers?.translateLang]);
  const [query, setQuery] = React.useState("");
  // Help opened while Settings is open renders in Settings' own column
  // (help/HelpPanel.jsx portals into it, help/helpBus.js `docked`): inside
  // this modal dialog it stays reachable, and the pane it explains stays
  // in view beside it, reflowed to its narrow layout.
  const help = React.useSyncExternalStore(helpBus.subscribe, helpBus.getSnapshot);
  const [mobileIndex, setMobileIndex] = React.useState(false);
  const phone = usePhoneLayout();
  // The index on a phone: no pane is shown, so none is marked current.
  const indexShown = mobileIndex && phone;
  const [jump, setJump] = React.useState(null);
  const [pending, setPending] = React.useState(null);
  const [saving, setSaving] = React.useState(false);
  const paneRef = React.useRef(null);
  const resultsRef = React.useRef(null);
  const modalRef = React.useRef(null);
  const searchRef = React.useRef(null);
  // The navigation the question's Save was pressed for: it goes on once
  // every draft is clean (the drafts tell, `changed`, after each change;
  // a microtask later, so a draft re-registered in the same commit counts).
  const afterSave = React.useRef(null);
  const drafts = React.useMemo(() => {
    const registry = { current: new Map() };
    registry.changed = () => queueMicrotask(() => {
      const next = afterSave.current;
      if (!next || registry.current.size) return;
      afterSave.current = null;
      setSaving(false); setPending(null); next();
    });
    return registry;
  }, []);
  // A phone opens on the index when no pane was asked for (`home`); a
  // wider window opens on the pane, and keeps it when narrowed later.
  const [wasOpen, setWasOpen] = React.useState(false);
  if (!!activePane !== wasOpen) {
    setWasOpen(!!activePane);
    setMobileIndex(activePane === "home" && phone);
  }
  const requested = resolveSettingsPane(activePane);
  // Local agents is offered only with a section to show (chat/agents.js
  // showsLocalAgents), by the listing App reads for the window and the
  // account's computers, read through the dialog's store, whose answer the
  // pane takes. While neither has shown one and a read is out, the rail
  // keeps what it offered at the last opening (nothing at the first), and
  // offers the pane when Settings opens on it; hidden, a request for it
  // opens Models.
  const readsAgents = !!activePane && who.signedIn;
  const { listing, error: listingError } = useLocalAgents(readsAgents, { withError: true });
  const computers = useSettingsRead(readsAgents ? "/computers" : null, { store: reads });
  // The account card's storage: the account's own, its personal workspaces
  // together (GET /workspaces/mine `account`, what Account › Storage breaks
  // down), read each time the dialog opens; not /api/quota, which answers
  // for the open workspace's billing (a shared one has a quota of its own).
  const ownStorage = useSettingsRead(activePane && users ? "/workspaces/mine" : null, { store: reads }).data?.account;
  const agentsShown = who.signedIn ? showsLocalAgents(listing ?? (listingError ? null : undefined),
    computers.data ?? (computers.error ? null : undefined)) : false;
  const agentsBefore = React.useRef(false);
  if (agentsShown !== null) agentsBefore.current = agentsShown;
  const available = (id) => {
    if (id === "integrations") return !!users && !users.isGuest;
    if (["account", "users"].includes(id)) return !!users && (id !== "users" || users.isAdmin);
    if (["workspaces", "backups"].includes(id)) return !!workspace;
    if (id === "server") return !!server;
    if (id === "agents") return agentsShown ?? (agentsBefore.current || requested === "agents");
    return true;
  };
  const allNav = [ACCOUNT_NAV, ...PREFERENCE_NAV, ...AI_NAV, ...LIBRARY_NAV, ...ADMIN_NAV, HELP_NAV];
  const allowed = allNav.filter(([id]) => available(id));
  const pane = allowed.some(([id]) => id === requested) ? requested : requested === "agents" ? "ai" : "appearance";
  const guard = (action) => {
    if (drafts.current.size) setPending(() => action);
    else action();
  };
  // A pane asked for from the sidebar, a search result or a pane's own link
  // (useSettingsNav's go) takes the place of the one shown once its reads are
  // in (they all go out now, if the pointer or the focus on its button has
  // not sent them already), or after HOLD_MS with what it has; the one
  // before stays meanwhile, the new button already marked. A pane whose
  // reads are in (a second visit) shows at once and reads them again in
  // place. Leaving a pane with unsaved edits asks first; staying on it (a
  // search result or a link into the pane shown) does not, since nothing
  // unmounts. `label` is the data-setting the jump focuses, `intent` what
  // its useJumpIntent is handed. Staying on the pane keeps the name App
  // opened it by (`skills` is Chat's): renaming it would start over what
  // App keys on it, Chat's prompt drafts, behind the question's back.
  const [heading, setHeading] = React.useState(null);
  const headingRef = React.useRef(null);
  const navigate = (id, label, intent) => {
    const open = () => {
      headingRef.current = null; setHeading(null);
      setQuery(""); setMobileIndex(false);
      if (resolveSettingsPane(activePane) !== id) onPaneChange(id);
      setJump(label ? { label, intent } : null);
      if (!label) paneRef.current?.scrollTo(0, 0);
    };
    if (id === pane && !heading) { open(); return; }
    guard(() => {
      const visit = reads.pane(id, who);
      if (reads.ready(id, who)) { open(); return; }
      headingRef.current = id; setHeading(id);
      Promise.race([visit, new Promise((done) => { setTimeout(done, HOLD_MS); })])
        .then(() => { if (headingRef.current === id) open(); });
    });
  };
  const prefetch = (id) => { reads.pane(id, who, { missing: true }); };
  // The panes' way to the rest of the dialog (settingsNav.js): a section
  // entry point's name (topbar, skills…) opens its pane at its section.
  const go = (id, label, intent) => {
    const section = settingsSection(id);
    navigate(resolveSettingsPane(id), label ?? (section ? t(section) : undefined), intent ?? settingsIntent(id));
  };
  const goRef = React.useRef(go);
  goRef.current = go;
  const allowedIds = allowed.map(([id]) => id).join(" ");
  const nav = React.useMemo(() => ({
    go: (...args) => goRef.current(...args),
    has: (id) => allowedIds.split(" ").includes(resolveSettingsPane(id)),
    pane, jump,
  }), [allowedIds, pane, jump]);
  // The pane shown reads what it needs together, also when it was opened
  // from outside the sidebar (Settings opening on it, a notice's link).
  const shownPane = activePane ? pane : "";
  React.useEffect(() => { if (shownPane) reads.pane(shownPane, who); }, [reads, shownPane]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!activePane) {
      headingRef.current = null; setHeading(null); afterSave.current = null;
      setQuery(""); setPending(null); setSaving(false); setMobileIndex(false); setJump(null); return;
    }
    // A section entry point opens its pane at the section's row, handing
    // the row its intent (the server log's errors).
    const label = settingsSection(activePane);
    if (label) setJump({ label: t(label), intent: settingsIntent(activePane) });
  }, [activePane]);
  // Help beside Settings (help/helpBus.js setSettings): the pane shown, the
  // panes the rail offers and the way to one (a pane or a section name, at a
  // row's label), for Help's "Open Settings ›" and its search's Settings rows.
  React.useEffect(() => {
    helpBus.setSettings(activePane ? { pane, panes: allowedIds.split(" "), go: (...args) => goRef.current(...args) } : null);
  }, [activePane, pane, allowedIds]);
  React.useEffect(() => () => helpBus.setSettings(null), []);
  // Looking at a pane resolves the notices pointing at it (app/useNotices.js):
  // not while search results cover it, nor while a phone shows the index.
  React.useEffect(() => {
    if (!activePane || query || indexShown) return;
    notices?.markSeen(pane);
  }, [activePane, pane, query, indexShown, notices]);
  React.useEffect(() => {
    if (!jump || query || !activePane) return;
    const focusTarget = () => {
      const target = [...(paneRef.current?.querySelectorAll("[data-setting]") || [])]
        .find((element) => element.dataset.setting === jump.label);
      if (!target) return false;
      landOn(target);
      // A section's header lands at the pane's top inset (under a PaneIndex,
      // under its bar: its scroll margin, settings.css); a row, in view's middle.
      target.scrollIntoView({ block: target.classList.contains("setSection") ? "start" : "center", behavior: "instant" });
      return true;
    };
    if (focusTarget() || !paneRef.current) return;
    // A target that renders after a fetch (the Backups pane draws its
    // sections once its workspace list arrives) is focused when it appears.
    const observer = new MutationObserver(() => { if (focusTarget()) observer.disconnect(); });
    observer.observe(paneRef.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [jump, pane, query, activePane]);
  // Keep keyboard navigation inside the settings surface; Escape uses the same
  // draft guard as Close and clicking the backdrop. What had the focus as
  // Settings opened is read while it renders, and gets it back on close: by
  // the commit, a dialog that opened with Settings (the chat's AI tiles open
  // the connect dialog) may hold it. Settings takes the focus before any such
  // dialog's own effect runs, so the dialog hands it back to Settings, not to
  // what is behind; one that already holds it keeps it.
  const openedFrom = React.useRef(null);
  if (!activePane) openedFrom.current = null;
  else if (!openedFrom.current) openedFrom.current = document.activeElement;
  React.useLayoutEffect(() => {
    if (!activePane) return;
    const previous = openedFrom.current;
    if (!modalRef.current?.contains(document.activeElement)) modalRef.current?.focus();
    return () => previous?.focus?.();
  }, [!!activePane]);
  if (!activePane) return null;
  // Search results lie over the pane, which stays mounted (hidden from
  // assistive tech meanwhile): typing never unmounts a draft, so it never
  // asks; picking a result navigates, which does.
  const searching = !!query.trim();
  const results = searching ? searchSettings(query, allowed.map(([id]) => id), { host: hostCaps(nativeHost()), desktop: IS_DESKTOP, touch: touchScreen() }) : [];

  const aiValue = { ...ai, aiInfo: prompts.aiInfo };
  const dot = (id) => (notices?.panes?.[id]
    ? <i className={`noticeDot inline ${dotTone(notices.panes[id])}`} data-tone={notices.panes[id]} aria-hidden="true" /> : null);
  // The rail marks the pane shown (or the one on its way), none while
  // search results cover it or a phone shows the index.
  const marked = heading || (query || indexShown ? null : pane);
  const navButton = ([id, label, Icon]) => <button key={id} type="button"
    className={`settingsNavBtn ${marked === id ? "active" : ""}`}
    aria-current={marked === id ? "page" : undefined} onClick={() => navigate(id)}
    onPointerEnter={() => prefetch(id)} onFocus={() => prefetch(id)}>
    <Icon size={16} /><span>{t(label)}</span>
    {dot(id)}
    <ChevronRightIcon size={16} className="settingsNavGo" aria-hidden="true" />{/* the phone index's › */}
  </button>;
  const navGroup = (caption, items) => {
    const shown = items.filter(([id]) => available(id));
    return shown.length ? <React.Fragment key={caption}>
      <div className="settingsNavGroup">{caption}</div>
      {shown.map(navButton)}
    </React.Fragment> : null;
  };
  const unsaved = pending ? [...drafts.current.values()] : [];
  const canSave = unsaved.length > 0 && unsaved.every((draft) => typeof draft.save === "function");
  const keepEditing = () => { afterSave.current = null; setSaving(false); setPending(null); };
  const discardAndGo = () => {
    const action = pending;
    afterSave.current = null;
    drafts.current.forEach(({ discard }) => discard()); drafts.current.clear();
    setSaving(false); setPending(null); action();
  };
  // Save every draft; the navigation goes on once they are all clean
  // (drafts.changed). One a save leaves edited keeps the question up, its
  // pane saying why behind it.
  const saveAndGo = () => {
    afterSave.current = pending;
    setSaving(true);
    Promise.allSettled(unsaved.map((draft) => Promise.resolve().then(draft.save)))
      .then(() => { setSaving(false); drafts.changed(); });
  };
  return (
    <SettingsDraftContext.Provider value={drafts}>
      <SettingsReadsContext.Provider value={reads}>
      <SettingsSyncContext.Provider value={syncState}>
      <SettingsNavContext.Provider value={nav}>
      <DialogOverlay {...backdropPress(() => guard(onClose))}>
        <div className={`settingsModal${mobileIndex ? " settingsIndexOpen" : ""}${searching ? " settingsSearching" : ""}`}
          role="dialog" aria-modal="true" aria-label={t("Settings")}
          tabIndex={-1} ref={modalRef} onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (searching && stepList(event, searchRef.current,
              [...(resultsRef.current?.querySelectorAll(".settingsSearchResult") || [])])) return;
            if (event.key === "Escape") {
              event.stopPropagation(); event.preventDefault();
              if (pending) keepEditing();
              else if (query) setQuery("");
              else guard(onClose);
            }
            if (event.key === "Tab") {
              const targets = tabbables(modalRef.current);
              const first = targets[0], last = targets.at(-1);
              if (event.shiftKey && (document.activeElement === first || document.activeElement === modalRef.current)) { event.preventDefault(); last?.focus(); }
              else if (!event.shiftKey && (document.activeElement === last || document.activeElement === modalRef.current)) { event.preventDefault(); first?.focus(); }
            }
          }}>
          <div className="settingsTopbar">
            {/* A phone's way from a pane back to the index; the pane stays
                mounted under it, so its edits wait there. */}
            <button type="button" className="uiBtn sm ghost settingsMobileBack" aria-label={t("Back to Settings")}
              onClick={() => { setMobileIndex(true); setQuery(""); }}>
              <ChevronLeftIcon size={16} />{t("Settings")}
            </button>
            <span className="settingsTopTitle">{t("Settings")}</span>
            <div className="settingsSearch">
              <SearchIcon size={16} />
              <input className="aiKeyInput" type="search" aria-label={t("Search settings")} placeholder={t("Search settings…")} value={query}
                ref={searchRef} data-find
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  // Enter opens the first match; the arrows walk the list (the modal's onKeyDown).
                  if (event.key === "Enter" && searching && results.length && !composing(event)) {
                    event.preventDefault(); navigate(results[0].pane, results[0].target);
                  }
                }} />
              {query ? <button className="uiClose uiCloseSm" aria-label={t("Clear search")} onClick={() => setQuery("")}><XIcon size={14} /></button> : null}
            </div>
            <button className="uiClose uiCloseLg" onClick={() => guard(onClose)} aria-label={t("Close settings")}><XIcon size={16} /></button>
          </div>
          <div className="settingsBody" inert={!!pending}>
            <nav className="settingsSidebar" aria-label={t("Settings categories")}>
              {available("account") ? (
                <NavAccountCard name={users.me} usedBytes={ownStorage?.used_bytes} quotaMb={ownStorage?.quota_mb}
                  label={t(ACCOUNT_NAV[1])} active={marked === "account"} dot={dot("account")}
                  onClick={() => navigate("account")} onIntent={() => prefetch("account")} />
              ) : null}
              {/* The groups scroll between the account card and Help when
                  the window is too short for them. */}
              <div className="settingsNavList">
                {navGroup(t("Preferences"), PREFERENCE_NAV)}
                {navGroup(t("AI"), AI_NAV)}
                {navGroup(t("Library"), LIBRARY_NAV)}
                {navGroup(t("Administration"), ADMIN_NAV)}
              </div>
              <div className="settingsNavBottom">{navButton(HELP_NAV)}</div>
            </nav>
            <div className="settingsMain">
              <main className={`settingsPane${searching ? " searchCovered" : ""}`} ref={paneRef} key={pane}
                inert={searching} aria-hidden={searching || undefined}>
                <SectionLookContext.Provider value="card">
                  {pane === "appearance" ? <AppearanceSettings value={papers} /> : null}
                  {pane === "toolbars" ? <ToolbarSettings value={papers} /> : null}
                  {pane === "reading" ? <ReadingPane value={papers} /> : null}
                  {pane === "handwriting" ? <HandwritingPane value={papers} /> : null}
                  {pane === "citations" ? <>
                    <PaneHead icon={QuoteMarkIcon} title={t("Citations")} />
                    <CitationSettings value={papers} keybindings={keyboard?.keybindings} setStatus={library?.setStatus} />
                  </> : null}
                  {pane === "translation" ? <>
                    <PaneHead icon={LanguagesIcon} title={t("Language & translation")} help={{ topic: "reading", part: 1 }} />
                    <TranslationSettings value={papers} keybindings={keyboard?.keybindings} />
                  </> : null}
                  {pane === "keyboard" && keyboard ? <KeyboardSettings value={keyboard} /> : null}
                  {pane === "maintenance" ? <MaintenancePane value={library} admin={who.admin} /> : null}
                  {pane === "agents" ? <>
                    <PaneHead icon={BotIcon} title={t("Local agents")} help="local-agents" />
                    <SettingsAgents signedIn={who.signedIn} setStatus={workspace?.setStatus} />
                  </> : null}
                  {pane === "ai" ? <>
                    <PaneHead icon={SparklesIcon} title={t("Models")} help="ai-services" />
                    <AiSettings value={aiValue} admin={!!users?.isAdmin} confirm={workspace?.confirm || server?.confirm}
                      setStatus={workspace?.setStatus || server?.setStatus} />
                  </> : null}
                  {pane === "usage" ? <>
                    <PaneHead icon={ActivityIcon} title={t("Usage")} />
                    <AiUsagePane value={aiValue} confirm={workspace?.confirm} setStatus={workspace?.setStatus} />
                  </> : null}
                  {pane === "assistant" ? <ChatPane value={context} prompts={prompts}
                    canEdit={who.signedIn} confirm={workspace?.confirm} setStatus={workspace?.setStatus} /> : null}
                  {pane === "tools" ? <ToolsPane value={context} connections={aiValue.aiKeysInfo} /> : null}
                  {pane === "integrations" ? <IntegrationSettings key={getCurrentWorkspace()} workspaceId={getCurrentWorkspace()} setStatus={library?.setStatus}
                    closeSettings={workspace?.closeSettings} /> : null}
                  {pane === "account" ? <AccountSettings value={users} workspace={workspace} /> : null}
                  {pane === "users" ? <UsersSettings value={users} /> : null}
                  {pane === "workspaces" ? <WorkspacesSettings value={workspace} /> : null}
                  {pane === "backups" && backups ? <WorkspaceBackups value={backups} /> : null}
                  {pane === "server" ? <ServerSettings value={server} /> : null}
                  {pane === "diagnostics" ? <HelpPane value={diagnostics} tours={papers} /> : null}
                </SectionLookContext.Provider>
              </main>
              {searching ? (
                <div className="settingsSearchLayer" ref={resultsRef} role="region" aria-label={t("Search settings")}>
                  <PaneHead icon={SearchIcon} title={t("Search settings")} index={false}>{tn("{n} matching setting", "{n} matching settings", results.length)}</PaneHead>
                  {results.length ? <SearchResults results={results} query={query} nav={allNav} onPick={navigate} />
                    : <Empty icon={SearchIcon}>{t('No settings found. Try "model", "PDF", or "storage".')}</Empty>}
                </div>
              ) : null}
            </div>
            <div className="settingsHelp" ref={helpBus.setHost} hidden={!(help.open && help.docked)} />
          </div>
          {pending ? <div className="settingsUnsaved" role="alertdialog" aria-label={t("Unsaved changes")}>
            <span>{unsavedLine(unsaved)}</span>
            <span className="settingsUnsavedBtns">
              <button className="uiBtn" autoFocus onClick={keepEditing}>{t("Keep editing")}</button>
              <button className="uiBtn danger" disabled={saving} onClick={discardAndGo}>{t("Discard changes")}</button>
              {canSave ? <button className="uiBtn primary" disabled={saving} onClick={saveAndGo}>{saving ? t("Saving…") : t("Save")}</button> : null}
            </span>
          </div> : null}
        </div>
      </DialogOverlay>
      </SettingsNavContext.Provider>
      </SettingsSyncContext.Provider>
      </SettingsReadsContext.Provider>
    </SettingsDraftContext.Provider>
  );
}
