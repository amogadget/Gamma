// The Help panel's one store (docs/dev/help.md): whether Help is open, on
// which topic and part, where it renders and what opened it. It imports
// nothing, so a (?) anywhere (the startup chunk's settings rows, a dialog,
// the vault chip) opens Help without a prop handed down to it; App reads
// it through useHelp, the Settings dialog and HelpPanel through
// useSyncExternalStore.
//
// state:
//   open    Help is up.
//   topic   the topic shown (a help/topics id), null on Help's home.
//   part    the part of that topic to bring into view (an index), or null.
//   from    the element that had the focus when Help opened (a (?), a menu
//           row): the focus goes back to it when Help closes from inside.
//   hostEl  the Settings dialog's column for Help while it is open
//           (setHost), else null.
//   over    an editor dialog stood over Settings when Help opened or F1
//           last moved the focus in: Help floats over it.
//   docked  Help renders in that column: there is one, the layout is not
//           the phone's, and Help is not `over` (the dialog would cover
//           the column).
//   phone   App's compact layout (useHelp keeps it): a full panel.
//   search  Help opened on its home with the search field to focus (F1).
//   focus   bumped when Help should take the focus (opened, or F1 again
//           with the focus elsewhere); HelpPanel moves it in on a change.
//   settingsPane   the pane the Settings dialog shows while it is open
//           (setSettings), else null: a topic offers no "Open Settings ›"
//           for the pane already beside it.
//   settingsPanes  the panes that dialog offers this account (its rail),
//           else null: Help offers no way into a pane it would not open.
//   news    the version this account had seen when Help opened by itself
//           on What's new (showNews), whose view lists what came since;
//           null otherwise, and the view lists what Help's home calls new.
let state = {
  open: false, topic: null, part: null, from: null, news: null,
  hostEl: null, docked: false, over: false, phone: false,
  search: false, focus: 0, settingsPane: null, settingsPanes: null,
};
const listeners = new Set();
// The view in Help's place of a topic that lists what is new in Gamma
// (help/whatsNew.js); it goes through `topic` as a topic does, so Back and
// a phone's history treat it as one.
export const WHATS_NEW = "whats-new";
let panel = null; // the panel's root while it is rendered (setPanel)
let settingsGo = null; // the open Settings dialog's go(name, label) (setSettings)

function set(patch) {
  const next = { ...state, ...patch };
  next.docked = !!next.hostEl && !next.phone && !next.over;
  state = next;
  for (const fn of listeners) fn();
}

const active = () => (typeof document === "undefined" ? null : document.activeElement);
// An editor dialog (SubDialog) over the Settings dialog: Help opened from
// it floats above it rather than in Settings' column under its backdrop.
const subDialogUp = () => typeof document !== "undefined"
  && !!document.querySelector(".subDialog:not([data-leaving])");
const focusInside = () => !!panel && panel.contains(active());

export const helpBus = {
  getSnapshot: () => state,
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  // Open Help on `topic` (null: its home) and `part`. `from` defaults to
  // what has the focus, the (?) that was pressed. Whether an editor dialog
  // stands over Settings is asked again on each open, Help already open
  // too: a (?) in a dialog opened since brings Help up over it.
  open(topic = null, part = null, from = active()) {
    const keep = state.open && focusInside() ? state.from : from;
    set({ open: true, topic: topic || null, part: part ?? null, from: keep, over: subDialogUp(),
      search: !topic, focus: state.focus + 1, news: null });
  },
  // Help opening by itself on What's new, the first load of a newer
  // version (help/useWhatsNew.js): `seen` is the version seen before. The
  // focus stays where it is (F1 moves it in).
  showNews(seen) {
    if (state.open) return;
    set({ open: true, topic: WHATS_NEW, part: null, from: active(), over: subDialogUp(), search: false, news: seen || null });
  },
  // Another topic (or home: null) inside Help that is open; the focus and
  // what opened it stay.
  go(topic = null, part = null) {
    if (!state.open) return;
    set({ topic: topic || null, part: part ?? null, search: false });
  },
  // Close Help. When the focus was inside it, it goes back to what opened
  // Help, if that is still on the page.
  close() {
    if (!state.open) return;
    const back = focusInside() ? state.from : null;
    set({ open: false, search: false, over: false });
    if (back?.isConnected) back.focus?.();
  },
  // F1 / Ctrl+Shift+/ (app.help): closed, Help opens on its home with the
  // search focused; open with the focus elsewhere, the focus moves into
  // Help; with the focus inside it, Help closes.
  key() {
    if (!state.open) helpBus.open(null, null);
    else if (focusInside()) helpBus.close();
    else set({ focus: state.focus + 1, over: subDialogUp() });
  },
  // Whether Help is open on `topic` (a (?) shows itself pressed then).
  showing: (topic) => state.open && state.topic === topic,
  // The Settings dialog's column for Help (a callback ref: the element, or
  // null as it goes). Help docked there floats once Settings closes; it
  // stays open, as it does until its ×, Esc or F1 (a ref is also detached
  // and attached again in a development build's double mount).
  setHost(el) {
    if (el === state.hostEl) return;
    set({ hostEl: el || null, over: el ? state.over : false });
  },
  setPhone(phone) {
    if (!!phone !== state.phone) set({ phone: !!phone });
  },
  // The Settings dialog, while it is open: `{ pane, panes, go }` (the pane
  // shown, the ids its rail offers, its go(name, label): a pane or a
  // settingsNavigation.js name, at a row's label); null as it closes. A
  // render follows only when the pane or the panes change.
  setSettings(info) {
    settingsGo = info?.go || null;
    const pane = info?.pane || null;
    const panes = info && Array.isArray(info.panes) ? [...info.panes] : null;
    if (pane === state.settingsPane && String(panes) === String(state.settingsPanes)) return;
    set({ settingsPane: pane, settingsPanes: panes });
  },
  // Move the open Settings dialog to `name` (at `label`): false when none
  // is open.
  goSettings(name, label) {
    if (!settingsGo) return false;
    settingsGo(name, label);
    return true;
  },
  // HelpPanel's root, for the F1 focus test; no render follows.
  setPanel(el) { panel = el || null; },
  contains: (el) => !!panel && !!el && panel.contains(el),
};
