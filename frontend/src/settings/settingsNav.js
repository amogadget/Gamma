// Moving around the Settings dialog from inside a pane (docs/dev/settings.md
// "The Settings dialog"): a tile, a count or a link that leads to what it
// summarizes asks the dialog to open a pane (or stay on this one), focus the
// element whose `data-setting` is `label`, and hand `intent` to whatever is
// there (the log's level filter, a list's search). The dialog provides it
// (SettingsDialog.jsx), through the same navigation as the rail, so leaving
// a pane with unsaved edits asks first; outside the dialog the hooks are
// inert (useSettingsNav() is null).
import React from "react";

// {go(paneId, label?, intent?), pane, has(paneId), jump}: `pane` is the pane
// shown, `has` whether this person is offered a pane (Server for an admin),
// `jump` the last go() with a label, {label, intent}, for useJumpIntent.
export const SettingsNavContext = React.createContext(null);

export const useSettingsNav = () => React.useContext(SettingsNavContext);

// The go()s whose intent was handed over: each once, however many times its
// target mounts again (a list that renders after its read, StrictMode).
const delivered = new WeakSet();

// Called by the target of a jump: `onIntent(intent)` runs when a go() with
// an intent arrives for `label` — at once on the pane shown, or as the
// target first mounts after the pane switched (or after its read landed).
export function useJumpIntent(label, onIntent) {
  const jump = React.useContext(SettingsNavContext)?.jump;
  const handler = React.useRef(onIntent);
  React.useEffect(() => { handler.current = onIntent; });
  React.useEffect(() => {
    if (!jump || jump.intent === undefined || jump.label !== label || delivered.has(jump)) return;
    delivered.add(jump);
    handler.current(jump.intent);
  }, [jump, label]);
}

// The jumps a folded target was opened for: each once, like `delivered`.
const unfolded = new WeakSet();

// Called by what holds targets that are not drawn until it opens (a
// disclosure, an accordion): `onArrive(label)` runs once when a jump to one
// of `labels` arrives — a search result or a go(), with an intent or
// without — so it can open; the jump then focuses the target as it
// appears (the dialog watches for it).
export function useJumpTo(labels, onArrive) {
  const jump = React.useContext(SettingsNavContext)?.jump;
  const handler = React.useRef(onArrive);
  React.useEffect(() => { handler.current = onArrive; });
  const key = labels.join("\n");
  React.useEffect(() => {
    if (!jump?.label || unfolded.has(jump) || !key.split("\n").includes(jump.label)) return;
    unfolded.add(jump);
    handler.current(jump.label);
  }, [jump, key]);
}

// Where a jump lands (the dialog's go() and search results, a PaneIndex
// chip): the element takes the focus, without scrolling (the caller
// scrolls), made focusable by script if it is not (a Section's header, a
// row) and left in the Tab order if it is (a tile, a chip), and the mark
// (settings.css [data-landed]): a tint that shows at once, holds a moment,
// then fades and is gone (at once under reduced motion, whose transitions
// end at once). A second jump to the same element starts it over.
export const LANDED_HOLD_MS = 900;
const LANDED_FADE_MS = 1200; // tokens.css --dur-landed, the mark's transition
const landedTimers = new WeakMap();
// The element the last jump landed on, for a moment after: what a section
// index drawn a render after the jump (PaneIndex) brings out from under it.
let lastLanding = null;
const LANDING_FRESH_MS = 1500;
export const recentLanding = () => (lastLanding && performance.now() - lastLanding.at < LANDING_FRESH_MS && lastLanding.el.isConnected
  ? lastLanding.el : null);

export function landOn(el) {
  if (!el) return;
  lastLanding = { el, at: performance.now() };
  if (!el.hasAttribute("tabindex") && el.tabIndex < 0) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  clearTimeout(landedTimers.get(el));
  el.dataset.landed = "on";
  landedTimers.set(el, setTimeout(() => {
    el.dataset.landed = "off";
    landedTimers.set(el, setTimeout(() => { delete el.dataset.landed; landedTimers.delete(el); }, LANDED_FADE_MS));
  }, LANDED_HOLD_MS));
}
