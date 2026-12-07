// The settings building blocks only the panes use, beside SettingsKit.jsx
// (the rows, in the startup chunk) and DialogKit.jsx (the editor dialogs
// and forms the app's other surfaces open too): PaneHead, NavAccountCard on
// the rail (with QuotaMeter), PercentMeter, Stat/StatText, GlyphChoices,
// ToggleGroup, Stepper, UnitInput, NameInput, TestResult, Caption,
// WorkspaceFolder and useDraftOf. These ship with the lazy Settings chunk,
// so a widget no other surface needs goes here.
import React from "react";
import { fmtBytes } from "../shared/lib/utils";
import { CheckIcon, ChevronRightIcon, XIcon } from "../shared/ui/Icons";
import { composing } from "../shared/lib/hotkeys.js";
import { t } from "../shared/i18n/i18n.js";
import { INDEX_MIN, PaneIndex, usePaneSections } from "./PaneIndex.jsx";
import { Section, Segmented, Empty, StorageRing } from "./SettingsKit";
import { HelpLink } from "../help/HelpButton.jsx";
import { PictureChoices } from "./DialogKit";

// A form's draft over a value read from the server (`saved`, null until it
// is in): it starts from `initial(saved)`, `empty` before, and follows the
// value when it is read again in place or another section saves it,
// unless it was edited since (it then differs from what the earlier value
// gave), so a refresh never takes away what is being typed. It follows in
// the render that brings the value, so no frame shows the form as edited.
const sameDraft = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function useDraftOf(saved, initial, empty) {
  const [state, setState] = React.useState(() => ({ base: saved, draft: saved ? initial(saved) : empty }));
  if (state.base !== saved) {
    const was = state.base;
    const follow = !!saved && (!was || sameDraft(state.draft, initial(was)));
    setState({ base: saved, draft: follow ? initial(saved) : state.draft });
  }
  const setDraft = React.useCallback((next) => {
    setState((now) => ({ ...now, draft: typeof next === "function" ? next(now.draft) : next }));
  }, []);
  return [state.draft, setDraft];
}

// A pane's header: icon, title (the pane's h2), one line of context
// (children). A page one level down names its way back as breadcrumbs
// before the title — `crumbs` are [{label, onClick, ariaLabel}] — and
// `action` is a control at the head's end (the workspace page's Open
// workspace). On the grid (settings.css): the icon tile on the column's
// start, the title 12 after it, the head gap below its hairline.
// A pane's summary tiles (Server's, Users'): a plain Section, its `title`
// "Overview", so the pane's index starts at it as at any section, the tiles
// one `.setStats` row (`className` the pane's grid, `rest` on it); `status`
// stands in their place while they are read or could not be (a loading
// line, a notice), the heading kept so the index does not shift.
export function PaneOverview({ title, className = "", status = null, children, ...rest }) {
  return (
    <Section title={title} plain>
      {status || <div className={`setStats ${className}`.trim()} {...rest}>{children}</div>}
    </Section>
  );
}

// Under the head, the pane's section index (PaneIndex.jsx), drawn from the
// pane's own sections once it has INDEX_MIN of them; `index={false}` for a
// head over what is no pane's sections (the search results). `help`: the
// pane's Help topic (HelpButton.jsx helpOf), an inline "Learn more" at the
// end of the line of context.
export function PaneHead({ icon: Icon, title, crumbs, action, index = true, help, children }) {
  const headRef = React.useRef(null);
  const sections = usePaneSections(headRef, index);
  return (
    <>
      <div ref={headRef} className="setHead" data-setting={title}>
        <span className="setHeadIcon"><Icon size={16} /></span>
        <div className="settingText">
          <h2 className="settingsPaneTitle">
            {(crumbs || []).map(({ label, onClick, ariaLabel }) => (
              <React.Fragment key={label}>
                <button type="button" className="crumbBtn setCrumb" aria-label={ariaLabel} title={ariaLabel} onClick={onClick}>{label}</button>
                <span className="crumbSep" aria-hidden="true">›</span>
              </React.Fragment>
            ))}
            {title}
          </h2>
          {children || help ? (
            <span className="settingsPaneHint">
              {children}{children && help ? " " : null}{help ? <HelpLink help={help} /> : null}
            </span>
          ) : null}
        </div>
        {action ? <span className="setHeadAction">{action}</span> : null}
      </div>
      {index && sections.length >= INDEX_MIN ? <PaneIndex sections={sections} /> : null}
    </>
  );
}

// A name typed in place (a colour group's, a highlight preset's): the field
// keeps what is typed, spaces and all, and hands it on trimmed when it
// loses the focus or on Enter; an empty one leaves the name as it was
// (with `allowEmpty`, hands on "": a name that may be none, a text
// highlighter's), and Escape puts it back. A value that normalizes as it
// is set (trimming each keystroke) would eat a space typed before the next
// word. `onDone`: a field shown only while a name is being changed (Local
// agents' Rename): called once the field is left, after Enter or a blur has
// handed the name on, or after Escape, which hands nothing on.
export function NameInput({ value, onCommit, onDone, allowEmpty = false, ...rest }) {
  const [draft, setDraft] = React.useState(null);
  const cancelled = React.useRef(false);
  const commit = () => {
    if (draft === null) return;
    const next = draft.trim();
    setDraft(null);
    if ((next || allowEmpty) && next !== value) onCommit(next);
  };
  const leave = () => {
    if (cancelled.current) { cancelled.current = false; setDraft(null); } else commit();
    onDone?.();
  };
  return (
    <input type="text" {...rest} value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onBlur={leave}
      onKeyDown={(e) => {
        if (composing(e)) return; // an IME's Enter picks its candidate
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape" && onDone) { e.stopPropagation(); cancelled.current = true; e.currentTarget.blur(); }
        else if (e.key === "Escape" && draft !== null) { e.stopPropagation(); setDraft(null); }
      }} />
  );
}

// Picture choices as compact named tiles: a 20 px glyph (a provider's logo)
// beside a one-line name with its hint under it, every tile one height, as
// many to a row as fit at any width — a longer set of named choices (the
// AI connect dialog's services). `options` are [{value, label, hint, glyph}].
export function GlyphChoices({ label, value, onChange, options }) {
  return <div className="setGlyphTiles">
    <PictureChoices label={label} value={value} onChange={onChange}
      options={options.map(({ glyph, ...option }) => ({
        ...option, preview: <span className="setTileGlyph" aria-hidden="true">{glyph}</span>,
      }))} />
  </div>;
}

// A row of small icon + short-name chips, each an independent on/off switch
// (the multi-select counterpart of Segmented): the agent's per-tool
// permissions, any "which of these" choice. `options` are
// [value, label, Icon, tooltip]; `selected` lists the values that are on.
// Chips wrap when the row is narrow, so it fits a settings row's control
// slot and a chat popover alike.
export function ToggleGroup({ selected, onToggle, options, disabled }) {
  const on = new Set(selected || []);
  return (
    <span className="toggleGroup" role="group">
      {options.map(([val, label, Icon, tip]) => (
        <button
          key={val} type="button" title={t(tip || label)} disabled={disabled}
          className={`uiBtn sm ${on.has(val) ? "on" : ""}`}
          aria-pressed={on.has(val)}
          onClick={() => onToggle(val, !on.has(val))}
        >
          {Icon ? <Icon size={14} /> : null}{t(label)}
        </button>
      ))}
    </span>
  );
}

// A Test button's answer, in the AI editor's key-check look: testing, ✓
// what was found, or ✗ why it failed. `test` is null (nothing tried), {busy}
// or {ok, message}; the message may be an element (Network proxy's lines
// carry a route tag). It is its own live region unless `live` is false:
// lines inside one region that reads them out together.
export function TestResult({ test, live = true }) {
  if (!test) return null;
  return (
    <span className={`aiKeyCheck ${test.busy ? "" : test.ok ? "aiTestOk" : "aiKeysError"}`} role={live ? "status" : undefined}>
      {test.busy ? <><span className="transferSpin inline" /> {t("Testing…")}</>
        : <>{test.ok ? <CheckIcon size={14} /> : <XIcon size={14} />} {test.message}</>}
    </span>
  );
}

// Number input with a fixed unit suffix, so "MB" never has to live in the
// label text. Empty string means "inherit" wherever the caller says so.
// Two modes: live (onChange fires per keystroke — for draft state the caller
// buffers itself) or deferred (onCommit fires the raw text on blur/Enter —
// for handlers that clamp into range, so the clamp doesn't fight half-typed
// values: typing "25" into a 1–32 field must not snap at "2").
export function UnitInput({ value, onChange, onCommit, unit, placeholder, min, max, step, onEnter, disabled, label }) {
  const [draft, setDraft] = React.useState(null); // non-null only while editing deferred
  // The draft stays on screen until the commit settles (an async save), then
  // the stored value shows — the parent never needs a `key` remount to reset
  // the box, which would drop a value typed while the save was landing. A
  // value typed after this commit started stays: it is the next commit.
  const commit = async () => {
    if (draft == null) return;
    const sent = draft;
    try { await onCommit(sent); } finally { setDraft((now) => (now === sent ? null : now)); }
  };
  return (
    // A long unit ("M tokens") needs more room than "MB" before the digits
    // run under it: the box keeps clear the suffix's length (settings.css).
    <span className="unitInput" style={unit ? { "--unit-ch": String(unit).length } : undefined}>
      <input
        className="aiKeyInput" type="number" min={min} max={max} step={step} disabled={disabled} aria-label={label}
        placeholder={placeholder} value={onCommit ? (draft ?? String(value ?? "")) : value}
        onChange={(event) => (onCommit ? setDraft(event.target.value) : onChange(event.target.value))}
        onBlur={onCommit ? commit : undefined}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          if (onCommit) event.currentTarget.blur(); // commit via onBlur
          onEnter?.();
        }}
      />
      <span className="unitSuffix">{unit}</span>
    </span>
  );
}

// A −/+ stepper for a small numeric range (the control size): two square
// `uiBtn sm iconSq` buttons around a tabular readout, which says each new
// value to a screen reader (a polite live region). `format` renders the
// value (e.g. as a percentage); steps clamp to [min, max] and round away
// float drift. With `reset` a Reset button follows, off at that value: the
// one way back to it. `label` (the row's label) names the stepper as a
// group, so a screen reader says which number Smaller, Larger and Reset
// change where two steppers follow each other. `disabled`: every button
// off (a stepper whose switch above is off).
export function Stepper({ value, onChange, min, max, step, format, reset, label, disabled = false }) {
  const clamp = (n) => Math.round(Math.min(max, Math.max(min, n)) * 1000) / 1000;
  return (
    <span className="stepper" role={label ? "group" : undefined} aria-label={label}>
      <button type="button" className="uiBtn sm iconSq" aria-label={t("Smaller")}
        disabled={disabled || value <= min} onClick={() => onChange(clamp(value - step))}>−</button>
      <span className="stepperValue" aria-live="polite">{format ? format(value) : value}</span>
      <button type="button" className="uiBtn sm iconSq" aria-label={t("Larger")}
        disabled={disabled || value >= max} onClick={() => onChange(clamp(value + step))}>+</button>
      {reset != null ? <button type="button" className="uiBtn sm" disabled={disabled || value === reset}
        onClick={() => onChange(reset)}>{t("Reset")}</button> : null}
    </span>
  );
}

// A tile's value: a string or a number, or a list of parts, strings and
// {text, tone}, a toned part coloured (tone "warn", "danger", "ok" or
// "muted": "2 warnings · 1 error" with the error count in --danger).
const partText = (part) => (part && typeof part === "object" ? part.text : part);

const valueText = (value) => [].concat(value ?? "").map(partText).join("");

function StatValue({ value }) {
  if (!Array.isArray(value)) return value;
  let at = 0;
  return value.map((part) => {
    const key = at;
    at += String(partText(part) ?? "").length + 1;
    return part && typeof part === "object"
      ? <span key={key} className={`setStatPart ${part.tone || ""}`.trim()}>{part.text}</span>
      : <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

// A tile that leads to what it sums up (`onClick`: the section, the list
// filtered) is a button, a quiet › in its corner at rest saying so, named
// by its label and value and `actionLabel` (what the click does). With
// `pressed` it is a filter instead, on or off (aria-pressed): a quiet ring
// in its corner while off (so it differs at rest from a tile that only
// reads), the ring filled with a check and the chosen look while on; its
// `tone` then colours its value, not its edge, which is the choice's
// alone (settings.css). Without `onClick` it is a plain reading. `setting` is its data-setting, which a
// search entry or a jump lands on (Usage's Shared allowance).
function StatFrame({ className, title, onClick, pressed, name, setting, children }) {
  if (!onClick) return <div className={className} title={title} data-setting={setting}>{children}</div>;
  const filter = pressed != null;
  return (
    <button type="button" className={`${className} setStatBtn${filter && pressed ? " on" : ""}`} title={title} data-setting={setting}
      aria-label={name} aria-pressed={filter ? !!pressed : undefined} onClick={onClick}>
      {children}
      {!filter ? <span className="setStatGo" aria-hidden="true"><ChevronRightIcon size={14} /></span>
        : <span className={`setStatGo mark${pressed ? " check" : ""}`} aria-hidden="true">{pressed ? <CheckIcon size={10} /> : null}</span>}
    </button>
  );
}

// A tile's accessible name, its words in the translator's order and
// punctuation: "Log: 2 warnings · 1 error. Show in the log".
const statName = (label, value, actionLabel) => {
  const name = t("{label}: {value}", { label, value });
  return actionLabel ? t("{name}. {action}", { name, action: actionLabel }) : name;
};

// Coverage tile: what it counts, the count, and how far along it is. A
// tile reads label → value → detail ("Accounts · 4", not "4 · Accounts").
export function Stat({ icon: Icon, label, value, total, title, onClick, pressed, actionLabel, "data-setting": setting }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  const tone = pct >= 100 ? "ok" : pct < 60 ? "warn" : "";
  return (
    <StatFrame className="setStat" title={title} onClick={onClick} pressed={pressed} setting={setting}
      name={statName(label, `${value} / ${total}`, actionLabel)}>
      <span className="setStatLabel"><Icon size={14} />{label}</span>
      <span className="setStatTop">
        <span className="setStatNum">{value}</span>
        <span className="setStatOf">/ {total}</span>
      </span>
      <span className="setStatBar"><i className={tone} style={{ width: `${Math.max(pct, 2)}%` }} /></span>
    </StatFrame>
  );
}

// A text-valued tile beside Stat's numeric ones: a version, an uptime, a
// pair of counts. `value` may be parts (StatValue). `tone` "warn" /
// "error" colours the frame. `hint` is the line under it, or a list of
// lines (the empty ones left out); `children` come last (the Usage pane's
// Shared tile's allowance meter). `onClick`, `pressed`, `actionLabel` and
// `data-setting` as Stat's.
export function StatText({ icon: Icon, label, value, hint, tone = "", title, onClick, pressed, actionLabel, children,
  "data-setting": setting }) {
  const lines = [].concat(hint || []).filter(Boolean);
  return (
    <StatFrame className={`setStat setStatText ${tone}`.trim()} title={title} onClick={onClick} pressed={pressed} setting={setting}
      name={statName(label, valueText(value), actionLabel)}>
      <span className="setStatLabel"><Icon size={14} />{label}</span>
      <span className="setStatTop"><span className="setStatNum"><StatValue value={value} /></span></span>
      {lines.length || children ? <span className="setStatDetail">
        {lines.map((line) => <span key={line} className="setStatHint">{line}</span>)}
        {children}
      </span> : null}
    </StatFrame>
  );
}

// An instruction in a widget's quiet caption voice (what to do here, why a
// tray is empty: "Select a button to change it", "Nothing hidden"): the
// rows' hint look, one line, never a box. In a card it keeps the rows'
// inset. Anything else (a `title` saying more) goes on the paragraph.
export function Caption({ className = "", children, ...rest }) {
  return <p className={`setCaption settingDesc ${className}`.trim()} {...rest}>{children}</p>;
}

// A workspace's folder in the server's data directory (workspaces/<id>/),
// shown in its row's detail line so the files can be found on disk.
export function WorkspaceFolder({ id }) {
  return (
    <span className="wsFolder" title={t("Folder in the server's data directory")}>
      {`workspaces/${id}`}
    </span>
  );
}

// Cloud-drive-style storage meter: thin bar + "used of total" caption.
// quotaMb 0/undefined = unlimited → caption only, no bar (no denominator).
// barOnly renders just the bar (the rail's account card and the Library
// card put the numbers beside it). Shared by the Users pane, the Library
// and the workspace manager; the account popover draws StorageRing.
export function QuotaMeter({ usedBytes, quotaMb, barOnly }) {
  if (usedBytes == null) return null;
  const quotaBytes = (quotaMb || 0) * 1024 * 1024;
  const pct = quotaBytes ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
  const state = pct >= 95 ? " full" : pct >= 80 ? " warn" : "";
  return (
    <span className="quotaMeter">
      {quotaBytes ? (
        <span className="quotaBar">
          <span className={`quotaBarFill${state}`} style={{ width: `${usedBytes ? Math.max(pct, 2) : 0}%` }} />
        </span>
      ) : null}
      {barOnly ? null : (
        <span className="settingDesc">
          {quotaBytes
            ? t("{used} of {quota}", { used: fmtBytes(usedBytes), quota: fmtBytes(quotaBytes) })
            : t("{used} used", { used: fmtBytes(usedBytes) })}
        </span>
      )}
    </span>
  );
}

// The account at the top of the Settings rail, where every app puts it:
// avatar initial, name, "Account · 4 KB used" and the storage bar (with a
// quota). It opens the account pane, whose name (`label`) is its accessible
// name; `dot` is that pane's notice dot.
export function NavAccountCard({ name, usedBytes, quotaMb, label, active, dot, onClick, onIntent }) {
  return (
    <button type="button" className={`setNavAccount${active ? " active" : ""}`} aria-label={label}
      aria-current={active ? "page" : undefined} onClick={onClick} onPointerEnter={onIntent} onFocus={onIntent}>
      <span className="setNavAvatar" aria-hidden="true">{(name || "?").slice(0, 1).toUpperCase()}</span>
      <span className="setNavAccountText">
        <span className="setNavAccountName"><span>{name}</span>{dot}</span>
        <span className="settingDesc">{usedBytes != null ? t("Account · {used} used", { used: fmtBytes(usedBytes) }) : t("Account")}</span>
        <QuotaMeter usedBytes={usedBytes} quotaMb={quotaMb} barOnly />
      </span>
    </button>
  );
}

// Percentage-only variant of QuotaMeter. It deliberately shares the exact
// quotaMeter/quotaBar markup and warning thresholds so provider allowance and
// storage quota read as the same kind of capacity indicator.
export function PercentMeter({ percent, barOnly, caption = "" }) {
  const value = Number(percent);
  if (!Number.isFinite(value)) return null;
  const pct = Math.max(0, Math.min(100, value));
  const state = pct >= 95 ? " full" : pct >= 80 ? " warn" : "";
  return (
    <span className="quotaMeter">
      <span className="quotaBar">
        <span className={`quotaBarFill${state}`} style={{ width: `${pct ? Math.max(pct, 2) : 0}%` }} />
      </span>
      {barOnly ? null : <span className="settingDesc">{caption || t("{pct}% used", { pct: Math.round(pct) })}</span>}
    </span>
  );
}
