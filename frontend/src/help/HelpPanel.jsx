// The Help panel (docs/dev/help.md "The Help panel"): Help's home
// (HelpHome.jsx), a topic (HelpTopic.jsx) and What's new
// (WhatsNewView.jsx), their shared parts in panelKit.jsx. A lazy
// surface App mounts once Help first opens (help/useHelp.js); what is
// shown is helpBus's state, which any (?) writes. It renders in one of
// three places:
//   floating  a panel on the window's right edge under the top bar, the
//             app usable beside it (no scrim);
//   docked    while Settings is open, the Settings dialog's own column
//             (SettingsDialog's .settingsHelp), so the modal dialog keeps it
//             reachable and the setting it explains stays in view;
//   phone     App's compact layout: a full panel over the page, whose
//             steps (home, a topic) are history entries, so Android's
//             Back (and a browser's) goes topic → home → closed.
// Presses inside it close nothing behind it (it is a [data-popover], which
// every outside-press rule leaves alone); Escape clears the search first,
// then closes Help, and never reaches Settings' or App's own Escape.
import "./help.css";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { t } from "../shared/i18n/i18n.js";
import { composing } from "../shared/lib/hotkeys.js";
import { ChevronLeftIcon, XIcon } from "../shared/ui/Icons";
import { useLeave } from "../shared/ui/leave.js";
import { MorphText } from "../shared/ui/MotionWidgets.jsx";
import { tabbables } from "../shared/ui/listKeys.js";
import { WHATS_NEW, helpBus } from "./helpBus.js";
import { HELP_PANEL_ID } from "./HelpButton.jsx";
import { topicById } from "./topics.js";
import { Home } from "./HelpHome.jsx";
import { TopicView } from "./HelpTopic.jsx";
import { WhatsNew } from "./WhatsNewView.jsx";

// A Settings jump asked for while the dialog was closed: Settings opens on
// the pane (App's openSettings takes no row), and once its dialog tells the
// bus it is up, it is moved to the row (helpBus.goSettings).
let pendingJump = null;
// The last helpBus `focus` a panel acted on, and whether the panel that
// went last held the focus. A change of place (Settings opening or
// closing, the layout turning) remounts the panel (key={mode}); the new
// one takes the focus only for a request no panel has acted on yet, or
// when the old one had it and it fell to the page with it, never from
// Settings, which has just placed it.
let focusTaken = 0;
let heldFocus = false;
helpBus.subscribe(() => {
  if (!pendingJump || !helpBus.getSnapshot().settingsPane) return;
  const { name, label } = pendingJump;
  pendingJump = null;
  helpBus.goSettings(name, label);
});

// `guide` is App's useGuide (a topic's tour, Show me, the first tour's
// progress, `meets` and `holds` for the facts), `isPhone` App's layout,
// `keybindings` the account's (Settings → Keyboard), `openSettings(name)`
// opens Settings at a settingsNavigation.js name or pane, Help then moving
// into its column, `openSeeded(kind)` the seeded "welcome" page or
// "sketchbook" (false: the user deleted it), `reportProblem()` the Report
// a problem dialog. Optional: `showTips` / `setShowTips` (the
// suggestTours preference: the foot's switch), `version` (the running
// Gamma's, for New).
export default function HelpPanel({ guide, isPhone = false, keybindings, openSettings, openSeeded, reportProblem,
  showTips, setShowTips, version }) {
  const state = useSyncExternalStore(helpBus.subscribe, helpBus.getSnapshot);
  const mode = isPhone ? "phone" : state.docked ? "docked" : "floating";
  const host = mode === "docked" ? state.hostEl : typeof document === "undefined" ? null : document.body;
  if (!state.open || !host) return null;
  const meets = guide?.meets;
  // Settings: the open dialog moves (at the row, a search result's), else
  // App opens it on the pane, and the row follows once it is up. A phone's
  // Help is a full panel over Settings: it gives way.
  const goSettings = openSettings || state.settingsPane ? (name, label) => {
    if (helpBus.goSettings(name, label)) { if (isPhone) helpBus.close(); return; }
    pendingJump = label ? { name, label } : null;
    if (isPhone) helpBus.close();
    openSettings?.(name);
  } : null;
  const app = { openSettings: goSettings, openSeeded, reportProblem, showTips, setShowTips, version, meets, holds: guide?.holds,
    enterNewBlock: !!meets?.({ enterNewBlock: true }), settingsPane: state.settingsPane, settingsPanes: state.settingsPanes };
  return createPortal(<Panel key={mode} state={state} mode={mode} guide={guide} keybindings={keybindings} app={app} />, host);
}

function Panel({ state, mode, guide, keybindings, app }) {
  const titleId = useId();
  const rootRef = useRef(null);
  const searchRef = useRef(null);
  const bodyRef = useRef(null);
  const homeScroll = useRef(0);
  const [query, setQuery] = useState("");
  const [top, setTop] = useState(null);
  // The topic's title shows in the header once its h2 has scrolled under it.
  const [titleUnder, setTitleUnder] = useState(false);
  // The head's hairline shows once the body has scrolled under it.
  const [scrolled, setScrolled] = useState(false);
  // A shortcut picked in the search: the keyboard topic opens at its row.
  const [landing, setLanding] = useState(null);
  const leave = useLeave("help", useCallback((node) => { rootRef.current = node; helpBus.setPanel(node); }, []));
  const topic = topicById(state.topic);
  const news = state.topic === WHATS_NEW;

  // Floating: the panel starts under the top bar, measured before it paints.
  useLayoutEffect(() => {
    if (mode !== "floating") return;
    const bar = document.querySelector(".topbar");
    setTop(bar ? Math.round(bar.getBoundingClientRect().bottom) : null);
  }, [mode]);

  // The focus comes in when Help opens, and again on F1 from elsewhere
  // (helpBus `focus`): to the search on the home Help opened on, else to
  // the topic's title. A remount moves it only as `focusTaken` says.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const held = heldFocus;
    heldFocus = false;
    if (!root) return undefined;
    const asked = state.focus !== focusTaken;
    focusTaken = state.focus;
    const now = document.activeElement;
    if (asked || (held && (!now || now === document.body))) {
      if ((state.search || !asked) && !state.topic && searchRef.current) searchRef.current.focus();
      else (root.querySelector(".helpTopicTitle") || root).focus({ preventScroll: true });
    }
    // Still in the page as the panel goes: whether it held the focus.
    return () => { heldFocus = root.contains(document.activeElement); };
  }, [state.focus]); // eslint-disable-line react-hooks/exhaustive-deps
  // Going to a topic or back home inside Help: the focus follows when it
  // was in Help, and home comes back where it was scrolled to.
  const shown = useRef(state.topic);
  useLayoutEffect(() => {
    if (shown.current === state.topic) return;
    shown.current = state.topic;
    setTitleUnder(false);
    const root = rootRef.current;
    if (!state.topic && bodyRef.current) bodyRef.current.scrollTop = homeScroll.current;
    else if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (!root?.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (state.topic) root?.querySelector(".helpTopicTitle")?.focus({ preventScroll: true });
    else (searchRef.current || root)?.focus({ preventScroll: true });
  }, [state.topic]);
  // A part asked for (a (?) on a section of a topic): it comes into view.
  useLayoutEffect(() => {
    if (state.part == null || !state.topic) return;
    const body = bodyRef.current;
    const part = body?.querySelector(`.helpPart[data-part="${Number(state.part)}"]`);
    if (body && part) body.scrollTop += part.getBoundingClientRect().top - body.getBoundingClientRect().top;
  }, [state.topic, state.part, state.focus]);

  usePhoneHistory(mode, state.topic);

  // Another topic (or home, or What's new): `at` a shortcut to land on, `part` the part to bring into view.
  const go = useCallback((id, at = null, part = null) => {
    if (!helpBus.getSnapshot().topic && bodyRef.current) homeScroll.current = bodyRef.current.scrollTop;
    setLanding(at);
    helpBus.go(id, part);
  }, []);
  // The search cleared: the focus goes to its field, which stays, as the
  // Back button or the result that had it goes with the results.
  const clearSearch = () => {
    setQuery("");
    searchRef.current?.focus();
  };
  const back = () => {
    if (state.topic) helpBus.go(null);
    else clearSearch();
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape" && !composing(event)) {
      event.preventDefault();
      event.stopPropagation();
      if (query && !state.topic) clearSearch();
      else helpBus.close();
      return;
    }
    // In Settings' column: past Help's last control, round to the dialog's
    // first, as the dialog's own trap does (its handler is not on Help's way).
    if (event.key === "Tab" && !event.shiftKey && mode === "docked") {
      if (document.activeElement !== tabbables(rootRef.current).at(-1)) return;
      const first = tabbables(rootRef.current.closest('[aria-modal="true"]'))[0];
      if (first) { event.preventDefault(); first.focus(); }
    }
  };

  const canBack = !!state.topic || !!query;
  const headTitle = titleUnder && (topic || news) ? (news ? t("What's new") : t(topic.title)) : t("Help");
  return (
    <section ref={leave} id={HELP_PANEL_ID} className={`helpPanel ${mode}`} role="dialog" aria-modal="false" aria-labelledby={titleId}
      data-popover="help" data-over={mode === "floating" && state.over ? "" : undefined} tabIndex={-1} onKeyDown={onKeyDown} style={top != null ? { "--help-top": `${top}px` } : undefined}>
      <header className="helpHead" data-under={scrolled ? "" : undefined}>
        {canBack ? (
          <button type="button" className="ctlBtn helpBack" aria-label={state.topic ? t("Back to Help") : t("Clear search")} title={t("Back")}
            onClick={back}>
            <ChevronLeftIcon size={16} />
          </button>
        ) : null}
        <div className="helpHeadTitle">
          {/* The dialog's name stays "Help"; the topic's title in its place is what the eye reads. */}
          <span id={titleId} className="srOnly">{t("Help")}</span>
          <span className="helpHeadText" aria-hidden="true"><MorphText>{headTitle}</MorphText></span>
        </div>
        <button type="button" className="uiClose" aria-label={t("Close Help")} title={t("Close")} onClick={helpBus.close}>
          <XIcon size={16} />
        </button>
      </header>
      <div className="helpBody" ref={bodyRef} onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}>
        {news ? (
          <WhatsNew seen={state.news} version={app.version} go={go} bodyRef={bodyRef} onTitleUnder={setTitleUnder} />
        ) : topic ? (
          <TopicView key={topic.id} topic={topic} guide={guide} keybindings={keybindings} app={app} go={go} bodyRef={bodyRef}
            onTitleUnder={setTitleUnder} landing={landing} />
        ) : (
          <Home query={query} setQuery={setQuery} searchRef={searchRef} go={go} app={app} guide={guide} keybindings={keybindings} />
        )}
      </div>
    </section>
  );
}

// The phone's panel: home and a topic are history entries over the page's,
// so Back goes topic → home → closed. Help closed another way takes its
// entries back off.
function usePhoneHistory(mode, topic) {
  const depth = useRef(0);
  const popping = useRef(false);
  useEffect(() => {
    if (mode !== "phone" || typeof window === "undefined") return undefined;
    window.history.pushState({ gammaHelp: "" }, "");
    depth.current = 1;
    if (helpBus.getSnapshot().topic) { window.history.pushState({ gammaHelp: helpBus.getSnapshot().topic }, ""); depth.current = 2; }
    const onPop = (event) => {
      const at = event.state?.gammaHelp;
      popping.current = true;
      if (typeof at !== "string") { depth.current = 0; helpBus.close(); }
      else { depth.current = at ? 2 : 1; helpBus.go(at || null); }
      popping.current = false;
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (depth.current > 0 && typeof window.history.state?.gammaHelp === "string") window.history.go(-depth.current);
      depth.current = 0;
    };
  }, [mode]);
  const entered = useRef(topic);
  useEffect(() => {
    if (mode !== "phone" || entered.current === topic) return;
    entered.current = topic;
    if (popping.current || !depth.current) return;
    if (topic && depth.current === 1) { window.history.pushState({ gammaHelp: topic }, ""); depth.current = 2; }
    else if (topic) window.history.replaceState({ gammaHelp: topic }, "");
    else if (depth.current === 2) { depth.current = 1; window.history.back(); }
  }, [mode, topic]);
}
