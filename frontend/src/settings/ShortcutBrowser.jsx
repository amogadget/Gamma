// Settings → Keyboard's widgets (SettingsKeyboard.jsx, docs/dev/hotkeys.md):
// KeyBinding, one command's chord to rebind; KeyFinder, the bar's "Find by
// keys", which records a chord to find what answers to it; ShortcutGroup,
// a group's heading that folds its card of rows, the folds remembered in
// this browser (useGroupFolds). A module of its own, with its stylesheet,
// so it ships in the lazy Settings chunk: no other surface records keys.
import React from "react";
import { t } from "../shared/i18n/i18n.js";
import { bindable, chordFromEvent, heldFromEvent } from "../shared/lib/hotkeys.js";
import { KeyCaps } from "../shared/ui/KeyCaps.jsx";
import { KeyboardIcon, UndoIcon, XIcon } from "../shared/ui/Icons";
import { Section } from "./SettingsKit";
import "./keyboard.css";

// One shortcut, VSCode-style: the chord as key caps; click, then press the
// new chord (recorded with the same reader the dispatcher matches with).
// Backspace or Delete alone unbinds, Escape cancels, a bare letter is
// refused (it would replace typing — add a modifier). `modified` shows the
// reset button; `fixed` shows the chord read-only (a command whose keys
// the editor owns, Previous block). `conflict` colours the caps: another
// command answers to the same keys. `held` records a lone modifier instead
// (a held key, docs/dev/hotkeys.md), the first one pressed, and has no
// unbinding.
export function KeyBinding({ chord, label, fixed, held, modified, conflict, onChange, onReset }) {
  const [recording, setRecording] = React.useState(false);
  const [refused, setRefused] = React.useState(false);
  const stop = () => { setRecording(false); setRefused(false); };
  const onKeyDown = (event) => {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") { stop(); return; }
    if (held) {
      const next = heldFromEvent(event.nativeEvent || event);
      if (next) { onChange(next); stop(); }
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      onChange(null); stop(); return;
    }
    const next = chordFromEvent(event.nativeEvent || event);
    if (!next) return; // a modifier alone: keep waiting
    if (!bindable(next)) { setRefused(true); return; }
    onChange(next);
    stop();
  };
  const state = !recording ? null : held ? t("Press a modifier key…") : refused ? t("Add a modifier…") : t("Press keys…");
  const how = held ? t("Click, then press the key to hold · Esc cancels") : t("Click, then press the new keys · Backspace unbinds · Esc cancels");
  const cls = ["uiBtn", "sm", "keyChip", recording ? "recording" : "", !chord && !recording ? "unbound" : "", conflict ? "conflict" : ""]
    .filter(Boolean).join(" ");
  return (
    <span className="keyBinding">
      <button type="button" className={cls} aria-label={fixed ? label : t("Change the shortcut for {name}", { name: label })}
        title={fixed ? t("Built in — cannot be changed") : conflict ? t("Another command uses these keys") : how}
        disabled={fixed} onClick={() => { if (!recording) setRecording(true); }} onKeyDown={onKeyDown} onBlur={stop}>
        {state ? <span className="keyState">{state}</span> : chord ? <KeyCaps chord={chord} /> : <span className="keyState">{t("Not bound")}</span>}
      </button>
      {modified && !fixed ? (
        <button type="button" className="uiBtn sm iconSq" title={t("Reset to default")} aria-label={t("Reset {name} to its default shortcut", { name: label })} onClick={onReset}>
          <UndoIcon size={16} />
        </button>
      ) : null}
    </span>
  );
}

// The chord a fixed key's row shows, read-only, as KeyBinding's caps.
export function FixedKeys({ chords }) {
  return <span className="keyBinding">{chords.map((chord) => <KeyCaps key={chord} chord={chord} />)}</span>;
}

// "Find by keys": a press records the next chord (any, a bare key too: the
// fixed keys are found that way) and hands it to `onChord`, which narrows
// the list to what answers to it; a modifier pressed and let go alone is a
// held key. Escape, or leaving the button, cancels. The chord found shows
// on the button, with a × that clears it. On a narrow pane its words are
// the short "Keys" (keyboard.css swaps .keyFinderLabel for
// .keyFinderShort), still beside the glyph, so it never reads as the
// pane's own icon.
export function KeyFinder({ chord, onChord }) {
  const [recording, setRecording] = React.useState(false);
  const lone = React.useRef(""); // a modifier down with nothing else yet
  // A chord taken on its keydown: that key's keyup, still to come, must not
  // press the button again (Space, Enter). A held key is taken on its keyup,
  // which has come already, so it arms nothing.
  const swallow = React.useRef(false);
  const stop = () => { setRecording(false); lone.current = ""; };
  const take = (next, onKeyDown) => { swallow.current = onKeyDown; onChord(next); stop(); };
  const onKeyDown = (event) => {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === "Escape") { stop(); return; }
    const next = chordFromEvent(event.nativeEvent || event);
    if (next) take(next, true);
    else lone.current = heldFromEvent(event.nativeEvent || event);
  };
  const onKeyUp = (event) => {
    if (swallow.current) { swallow.current = false; event.preventDefault(); return; }
    if (!recording || !lone.current) return;
    event.preventDefault();
    event.stopPropagation();
    if (heldFromEvent(event.nativeEvent || event) === lone.current) take(lone.current, false);
  };
  return (
    <span className="keyFinder">
      <button type="button" className={`uiBtn sm keyChip${recording ? " recording" : ""}`}
        aria-label={chord ? t("The shortcuts on these keys. Press other keys to find theirs") : t("Find by keys")}
        title={t("Press a shortcut to see what answers to it · Esc cancels")}
        onClick={() => { if (!recording) { swallow.current = false; setRecording(true); } }}
        onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={() => { swallow.current = false; stop(); }}>
        {chord && !recording ? <KeyCaps chord={chord} /> : (
          <>
            <KeyboardIcon size={14} />
            <span className={`keyFinderLabel${recording ? " keyState" : ""}`}>{recording ? t("Press keys…") : t("Find by keys")}</span>
            <span className={`keyFinderShort${recording ? " keyState" : ""}`} aria-hidden="true">{recording ? t("Keys…") : t("Keys")}</span>
          </>
        )}
      </button>
      {chord && !recording ? (
        <button type="button" className="uiClose uiCloseSm" aria-label={t("Clear the keys")} title={t("Clear")} onClick={() => onChord("")}>
          <XIcon size={14} />
        </button>
      ) : null}
    </span>
  );
}

// Which groups this browser folded: {group: open}, a group not named at
// its default (`closed` names the ones folded at first). A per-browser
// convenience, so a storage that fails is no matter.
const FOLDS_KEY = "gamma-keyboard-groups";
function readFolds() {
  try { return JSON.parse(localStorage.getItem(FOLDS_KEY) || "{}") || {}; } catch { return {}; }
}
export function useGroupFolds(closed = []) {
  const [folds, setFolds] = React.useState(readFolds);
  const [moved, setMoved] = React.useState(""); // the group a click folded or opened: it alone moves
  const isOpen = (key) => folds[key] ?? !closed.includes(key);
  const toggle = (key) => {
    setMoved(key);
    setFolds((now) => {
      const next = { ...now, [key]: !(now[key] ?? !closed.includes(key)) };
      try { localStorage.setItem(FOLDS_KEY, JSON.stringify(next)); } catch { /* kept for this visit */ }
      return next;
    });
  };
  return { isOpen, toggle, moved };
}

// A group: a folding Section (the kit's `fold`): its title the button that
// folds it, how many it holds or "3 of 12" while the list is narrowed and
// a `note` after it, the chevron at the line's end, then its rows in one
// card, a compact list's. While `forced` (the list narrowed) it shows open
// and the title folds nothing; `still` opens or folds it at once.
export function ShortcutGroup({ label, count, total, note, open, forced, still, onToggle, children }) {
  return (
    <Section title={label} plain fold={{ open, onToggle, disabled: forced, still }} tag={<>
      <span className="keyGroupCount">{count < total ? t("{shown} of {total}", { shown: count, total }) : total}</span>
      {note ? <span className="keyGroupNote">{note}</span> : null}
    </>}>
      <div className="keyCard setRows compact">{children}</div>
    </Section>
  );
}
