// The building blocks every settings pane is composed from — and nothing
// else: PaneHead › Section › Row/Toggle for the panes themselves, SubDialog ›
// Step/Field/DialogButtons for the editor dialogs they open, NavAccountCard
// on the rail, plus the small shared controls (Segmented,
// PictureChoices/IconChoices/GlyphChoices, ToggleGroup, Stepper, UnitInput, CharSlider,
// PasswordInput, TestResult, CopyField, AccountPicker, PersonRow, LogBox, Stat/StatText, Empty, FormNotice,
// WorkspaceFolder, QuotaMeter/PercentMeter, RingMeter/StorageRing,
// KeyCaps/KeyBinding).
// New settings UI should reuse these; bespoke classes are for layout only.
import React from "react";
import { API, apiJson, copyText, fmtBytes } from "../shared/lib/utils";
import { AlertCircleIcon, CheckIcon, CloudCheckIcon, CopyIcon, EyeIcon, EyeOffIcon, MonitorIcon, RefreshIcon, ShieldIcon, UndoIcon, UserIcon, XIcon } from "../shared/ui/Icons";
import { bindable, chordFromEvent, composing, heldFromEvent } from "../shared/lib/hotkeys.js";
import { KeyCaps } from "../shared/ui/KeyCaps.jsx";
import { UsageRing } from "../shared/ui/UsageRing.jsx";
import { useInMenu } from "../shared/ui/Menus";
import { backdropPress } from "../shared/ui/press.js";
import { BROWSER_TAG, profileSyncState } from "./syncState.js";
import { t, tn } from "../shared/i18n/i18n.js";
import { fmtTokens } from "../chat/tokenUsage";
import { DialogOverlay } from "../shared/ui/Surfaces";
import { IconSwap, useSlidingPill } from "../shared/ui/MotionWidgets";

export const SettingsDraftContext = React.createContext(null);

export function useSettingsDraft(key, dirty, discard) {
  const drafts = React.useContext(SettingsDraftContext);
  React.useEffect(() => {
    if (dirty) drafts?.current.set(key, discard);
    else drafts?.current.delete(key);
    return () => drafts?.current.delete(key);
  }, [drafts, key, dirty, discard]);
}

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

// A pane's header: icon, title, one line of context (children). A page one
// level down names its way back as breadcrumbs before the title — `crumbs`
// are [{label, onClick, ariaLabel}] — and `action` is a control at the
// head's right end (the workspace page's Open workspace).
export function PaneHead({ icon: Icon, title, crumbs, action, children }) {
  return (
    <div className="setHead" data-setting={title}>
      <span className="setHeadIcon"><Icon size={16} /></span>
      <span className="settingText">
        <span className="settingsPaneTitle">
          {(crumbs || []).map(({ label, onClick, ariaLabel }) => (
            <React.Fragment key={label}>
              <button type="button" className="crumbBtn setCrumb" aria-label={ariaLabel} title={ariaLabel} onClick={onClick}>{label}</button>
              <span className="crumbSep" aria-hidden="true">›</span>
            </React.Fragment>
          ))}
          {title}
        </span>
        {children ? <span className="settingsPaneHint">{children}</span> : null}
      </span>
      {action ? <span className="setHeadAction">{action}</span> : null}
    </div>
  );
}

// `scope` tags where the section's settings live: "account" (they follow
// the signed-in account, app/prefDefs.js) or "browser" (this device only).
// An account section also names the preferences it holds (`prefs`, from
// settings/sectionPrefs.js), and its tag reads their live sync state from
// SettingsSyncContext ({local, cloud, refresh}, provided by the dialog;
// settings/syncState.js). The tag is an icon and one muted word; the
// sentence is its hover title and accessible name.
export const SettingsSyncContext = React.createContext(null);
const SYNC_ICONS = { monitor: MonitorIcon, check: CheckIcon, cloudCheck: CloudCheckIcon, refresh: RefreshIcon, alert: AlertCircleIcon };

// A save takes about a second; the spinner it starts keeps turning at least
// this long, so the feedback is seen rather than flickered.
const MIN_SPIN_MS = 700;

function useMinimumSpin(spin) {
  const [held, setHeld] = React.useState(false);
  const since = React.useRef(0);
  React.useEffect(() => {
    if (spin) { since.current = Date.now(); setHeld(true); return undefined; }
    const left = MIN_SPIN_MS - (Date.now() - since.current);
    if (left <= 0) { setHeld(false); return undefined; }
    const timer = setTimeout(() => setHeld(false), left);
    return () => clearTimeout(timer);
  }, [spin]);
  return spin || held;
}

function ScopeTag({ scope, prefs }) {
  const sync = React.useContext(SettingsSyncContext);
  const read = scope === "account" ? profileSyncState(sync?.local, sync?.cloud, prefs) : BROWSER_TAG;
  const spinning = useMinimumSpin(read.spin);
  const tag = spinning && !read.spin ? { ...read, state: "syncing", icon: "refresh", spin: true } : read;
  const Icon = SYNC_ICONS[tag.icon];
  const where = tag.state === "browser" ? t("Browser setting") : t("Account setting");
  return (
    <span className={`setScope ${tag.tone} ${tag.spin ? "mirrorSpin" : ""}`} data-scope={scope} data-sync={tag.state}
      role="img" aria-label={t("{where}. {title}", { where: where, title: tag.title })} title={tag.title}>
      {Icon ? <Icon size={14} /> : null}{tag.label}
    </span>
  );
}

// `guide`: a data-guide anchor id (guide/anchors.js) for the whole section,
// header and rows, which then sit in one box a tour can point at.
// `tone="danger"`: the "Danger zone" of a pane or dialog — a red label and
// rule over its rows in a red-edged box. Its buttons are `uiBtn sm
// danger` (red at rest) and each row's hint says what is lost.
// `tag`: a uiTag after the title (Backups › Backup destinations' admin tag, a far
// computer's Connected or Offline), so the title stays the section's name.
export function Section({ title, tag, scope, prefs, action, guide, tone, children }) {
  const danger = tone === "danger";
  const body = (
    <>
      <div className={`setSection${danger ? " danger" : ""}`} data-setting={title}>
        <span className="setSectionLabel">{title}{tag}</span>
        <span className="setSectionRule" />
        {scope ? <ScopeTag scope={scope} prefs={prefs} /> : null}
        {action}
      </div>
      {danger ? <div className="setDangerBox">{children}</div> : children}
    </>
  );
  return guide ? <div className="setSectionGroup" data-guide={guide}>{body}</div> : body;
}

// Keep the row compact: icon, label, short hint, and a shared control.
// Longer explanations use the native hover tooltip. `scope="browser"` tags
// the one row of an account section whose value stays with this browser.
// `wide`: the control goes on a second line under the text, spanning to the
// row's end — a list to type (a textarea) or a pair of fields
// (.setFieldPair); a lone field and its button stay in the control slot.
// With no `icon` (a dialog's switch) the row is `noIcon` and gives up the
// icon's column.
export function Row({ icon: Icon, label, hint, title, scope, wide = false, className = "", children }) {
  return (
    <div className={`settingRow setRow${wide ? " wide" : ""}${Icon ? "" : " noIcon"} ${className}`} data-setting={label} title={title}>
      {Icon ? <span className="setIcon"><Icon size={16} /></span> : null}
      <div className="settingText">
        <span className="settingLabel">{label}{scope ? <ScopeTag scope={scope} /> : null}</span>
        {hint ? <span className="settingDesc">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

// A name typed in place (a colour group's, a highlight preset's): the field
// keeps what is typed, spaces and all, and hands it on trimmed when it
// loses the focus or on Enter; an empty one leaves the name as it was
// (with `allowEmpty`, hands on "": a name that may be none, a text
// highlighter's), and Escape puts it back. A value that normalizes as it
// is set (trimming each keystroke) would eat a space typed before the next
// word.
export function NameInput({ value, onCommit, allowEmpty = false, ...rest }) {
  const [draft, setDraft] = React.useState(null);
  const commit = () => {
    if (draft === null) return;
    const next = draft.trim();
    setDraft(null);
    if ((next || allowEmpty) && next !== value) onCommit(next);
  };
  return (
    <input type="text" {...rest} value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (composing(e)) return; // an IME's Enter picks its candidate
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape" && draft !== null) { e.stopPropagation(); setDraft(null); }
      }} />
  );
}

export function Toggle({ checked, onChange, disabled, label, ...row }) {
  return (
    <Row label={label} {...row}>
      <span className="switch">
        <input
          type="checkbox" checked={checked} disabled={disabled} aria-label={label}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="switchTrack" />
      </span>
    </Row>
  );
}

// Joined pill buttons for a single mutually-exclusive choice; the chosen
// one's frame slides to the next one chosen (useSlidingPill).
// `options` are [value, label, Icon, tooltip]. An option with an icon has
// a compact form, the icon alone with its word kept as the button's name
// (and tooltip, without one of its own): a narrow dock window's header
// turns it on (app.css .dockWindowHeader).
export function Segmented({ value, onChange, options, disabled }) {
  // In a menu (the table column menu's alignment) its choices are the
  // menu's radio items; anywhere else, pressed buttons.
  const inMenu = useInMenu();
  const ref = React.useRef(null);
  useSlidingPill(ref, value);
  return (
    <span className="segGroup" ref={ref}>
      <span className="slidePill" aria-hidden="true" />
      {options.map(([val, label, Icon, tip]) => (
        <button
          key={val} type="button" title={t(tip || label)} disabled={disabled}
          aria-label={Icon ? t(label) : undefined}
          role={inMenu ? "menuitemradio" : undefined}
          aria-checked={inMenu ? value === val : undefined}
          aria-pressed={inMenu ? undefined : value === val}
          className={`uiBtn sm ${value === val ? "on" : ""}`}
          onClick={() => onChange(val)}
        >
          {Icon ? <><Icon size={14} /><span className="segLabel">{t(label)}</span></> : t(label)}
        </button>
      ))}
    </span>
  );
}

// Compact visual alternatives for a single preference. Previews are decorative;
// labels, descriptions and the pressed state identify each choice accessibly.
export function PictureChoices({ label, value, onChange, onConfirm, options, columns = 3 }) {
  return <div className="setPictureChoices" role="group" aria-label={label} style={{ "--picture-columns": columns }}>
    {options.map(({ value: id, label: name, hint, preview }) => (
      <button key={String(id)} type="button" className={`uiBtn setPictureChoice${value === id ? " on" : ""}`}
        aria-label={t(name)} aria-description={t(hint)} title={t(hint)} aria-pressed={value === id} onClick={() => onChange(id)}
        onDoubleClick={onConfirm ? () => onConfirm(id) : undefined}>
        {preview}
        <span className="setPictureCaption">
          <span className="setPictureName">{t(name)}</span>
          {hint ? <span className="setPictureHint">{t(hint)}</span> : null}
          <span className="setPictureCheck" aria-hidden="true">{value === id ? <CheckIcon size={14} /> : null}</span>
        </span>
      </button>
    ))}
  </div>;
}

// Picture choices whose picture is an icon tile: stacked glyph / name / hint,
// three or four to a row — an audience, an input mode, any small exclusive
// set that reads faster as tiles than as a dropdown. `options` are
// [{value, label, hint, Icon}].
export function IconChoices({ label, value, onChange, options, columns }) {
  return <div className="setIconTiles">
    <PictureChoices label={label} value={value} onChange={onChange} columns={columns || options.length}
      options={options.map(({ value: id, label: name, hint, Icon }) => ({
        value: id, label: name, hint,
        preview: <span className="setTileIcon" aria-hidden="true"><Icon size={20} /></span>,
      }))} />
  </div>;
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

// Draft-aware editor dialog opened from inside the settings surface — same shape as
// the PDF export dialog (reportModal), stacked above the settings overlay.
// Every editor dialog is composed the same way: a title row with its ×,
// then SubDialog › .settingsForm › Step (numbered stages, for flows) or
// Field (label, hint, one control), closed by a DialogButtons footer.
// `closeButton={false}` drops the × (while a step must not be interrupted).
// A close by the backdrop, Escape or × asks first while the draft is edited,
// or while `guard` ({question, keep, leave}) names other work it would lose
// (an upload under way); the footer's Cancel asks only for a draft, or when
// the guard says the Cancel itself destroys something (`cancel: true`: a
// work folder still being made, which it removes). The question takes the
// footer's place.
export function SubDialog({ title, onClose, children, draft, guard = null, className = "", closeButton = true, guide }) {
  const key = React.useId();
  const [initial] = React.useState(() => JSON.stringify(draft));
  const dirty = draft !== undefined && JSON.stringify(draft) !== initial;
  const ask = guard || (dirty ? { label: t("Unsaved changes"), question: t("Discard your unsaved edits?"),
    keep: t("Keep editing"), leave: t("Discard changes") } : null);
  const [confirmClose, setConfirmClose] = React.useState(false);
  if (confirmClose && !ask) setConfirmClose(false); // what it asked about is over (the upload failed)
  const asking = confirmClose && ask;
  const ref = React.useRef(null);
  useSettingsDraft(key, dirty, onClose);
  const close = () => ask ? setConfirmClose(true) : onClose();
  const backdrop = backdropPress(close);
  React.useEffect(() => {
    const previous = document.activeElement;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => previous?.focus?.();
  }, []);
  // The focused control gone (the question answered, or what it asked
  // about over; a button disabled while its work runs): the dialog takes
  // the focus back, so Escape and Tab stay its own.
  React.useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.disabled) ref.current?.focus({ preventScroll: true });
  });
  return (
    <DialogOverlay className="subDialog" {...backdrop} onClick={(event) => { event.stopPropagation(); backdrop.onClick(event); }}>
      <div className={`reportModal ${className}`} role="dialog" aria-modal="true" aria-label={title} data-guide={guide}
        ref={ref} tabIndex={-1} onClick={(event) => event.stopPropagation()}
        onClickCapture={(event) => {
          if ((dirty || guard?.cancel) && event.target.closest("button")?.textContent.trim() === t("Cancel")) {
            event.preventDefault(); event.stopPropagation(); close();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault(); event.stopPropagation();
            if (confirmClose) setConfirmClose(false); else close();
          }
          if (event.key === "Tab") {
            event.stopPropagation();
            // a tree's or a list's one row in the tab order counts (tabindex 0)
            const targets = [...ref.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]')]
              .filter((el) => el.getClientRects().length && !el.closest("[inert]"));
            const first = targets[0], last = targets.at(-1);
            if (event.shiftKey && (document.activeElement === first || !targets.includes(document.activeElement))) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || document.activeElement === ref.current)) { event.preventDefault(); first?.focus(); }
          }
        }}>
        {closeButton ? <div className="settingsDialogHeader" inert={!!asking}>
          <div className="reportModalTitle">{title}</div>
          <button type="button" className="uiClose uiCloseLg" onClick={close} aria-label={t("Close {title}", { title: title })} title={t("Close")}><XIcon size={16} /></button>
        </div> : <div className="reportModalTitle">{title}</div>}
        <div className="settingsDialogContent" inert={!!asking}>{children}</div>
        {asking ? <div className="settingsUnsaved" role="alertdialog" aria-label={ask.label || ask.question}>
          <span>{ask.question}</span>
          <span className="settingsUnsavedBtns">
            <button className="uiBtn" autoFocus onClick={() => setConfirmClose(false)}>{ask.keep}</button>
            <button className="uiBtn danger" onClick={onClose}>{ask.leave}</button>
          </span>
        </div> : null}
      </div>
    </DialogOverlay>
  );
}

// Numbered stage of a dialog flow (the add/edit-key wizard).
export function Step({ n, title, hint, children }) {
  return (
    <div className="setStep">
      <div className="setStepHead">
        <span className="setStepNum">{n}</span>
        <span className="settingText">
          <span className="setStepTitle">{title}</span>
          {hint ? <span className="settingDesc">{hint}</span> : null}
        </span>
      </div>
      <div className="setStepBody">{children}</div>
    </div>
  );
}

// One labeled control: the label on its own line, one muted hint line under
// it, the control below. A `group` holds several controls (a CopyField and
// a link), so it is a named group rather than a <label>.
export function Field({ label, hint, group = false, children }) {
  const Frame = group ? "div" : "label";
  return (
    <Frame className="setField" {...(group ? { role: "group", "aria-label": label } : {})}>
      <span className="setFieldLabel">{label}</span>
      {hint ? <span className="settingDesc setFieldHint">{hint}</span> : null}
      {children}
    </Frame>
  );
}

const COPIED = t("Copied. You can paste it now.");
const COPY_MANUALLY = t("Select the text above and copy it manually.");

// A read-only code box with the copy button in its corner. A successful copy
// swaps the icon for a check; the status text is visible only when the
// clipboard was refused (the check already says the rest, but the sentence
// stays in the DOM for assistive tech).
export function CopyField({ label, value, action, rows = 2 }) {
  const [status, setStatus] = React.useState("");
  React.useEffect(() => setStatus(""), [value]);
  React.useEffect(() => {
    if (status !== COPIED) return undefined;
    const timer = setTimeout(() => setStatus(""), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  const copy = async () => {
    try { setStatus(await copyText(value) ? COPIED : COPY_MANUALLY); }
    catch { setStatus(COPY_MANUALLY); }
  };
  const copied = status === COPIED;
  return <div className="integrationDetails">
    <div className="integrationCode">
      <textarea className="aiKeyInput" aria-label={label} readOnly rows={rows} value={value}
        onFocus={(event) => event.target.select()} />
      <button type="button" className={`uiBtn sm iconSq integrationCopy${copied ? " on" : ""}`} aria-label={action} title={action} onClick={copy}>
        <IconSwap swap={copied} from={<CopyIcon size={16} />} to={<CheckIcon size={16} />} />
      </button>
    </div>
    <span className={`settingDesc integrationCopyStatus${copied ? " srOnly" : ""}`} role="status">{status}</span>
  </div>;
}

// An editor dialog's footer: its buttons on the right and, while the
// primary one is disabled for want of input, a `footnote` on the left
// saying what is missing ("Fill in the server and its token to continue.").
export function DialogButtons({ footnote, children }) {
  return (
    <div className="reportModalBtns">
      {footnote ? <span className="setFootnote" role="status">{footnote}</span> : null}
      {children}
    </div>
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

// A password box with a show/hide eye at its right edge. `className` is the
// input's own class (aiKeyInput in settings forms, loginInput on the login
// page); everything else is passed through to the <input>. The eye is kept
// out of the Tab order so Enter/Tab flow stays input → next control.
// `inputRef` reaches the <input> itself (the login page focuses it).
export function PasswordInput({ className = "aiKeyInput", inputRef, ...props }) {
  const [shown, setShown] = React.useState(false);
  return (
    <span className="pwField">
      <input {...props} ref={inputRef} className={className} type={shown ? "text" : "password"} />
      <button
        type="button" className="ctlBtn pwToggle" tabIndex={-1}
        title={shown ? t("Hide password") : t("Show password")}
        aria-label={shown ? t("Hide password") : t("Show password")}
        aria-pressed={shown}
        onMouseDown={(event) => event.preventDefault()} // keep the input's focus + caret
        onClick={() => setShown((v) => !v)}
      >
        <IconSwap swap={shown} from={<EyeIcon size={16} />} to={<EyeOffIcon size={16} />} />
      </button>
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
    // run under it, so it keeps the number's side of the box clear.
    <span className={`unitInput${String(unit || "").length > 6 ? " wideUnit" : ""}`}>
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
// `uiBtn sm iconSq` buttons around a tabular readout. `format` renders the
// value (e.g. as a percentage); steps clamp to [min, max] and round away
// float drift. Click the readout to jump back to `reset` when given.
export function Stepper({ value, onChange, min, max, step, format, reset }) {
  const clamp = (n) => Math.round(Math.min(max, Math.max(min, n)) * 1000) / 1000;
  return (
    <span className="stepper">
      <button type="button" className="uiBtn sm iconSq" aria-label={t("Smaller")}
        disabled={value <= min} onClick={() => onChange(clamp(value - step))}>−</button>
      <button type="button" className="stepperValue" disabled={reset == null || value === reset}
        title={reset != null ? t("Reset to default") : undefined}
        onClick={() => reset != null && onChange(reset)}>{format ? format(value) : value}</button>
      <button type="button" className="uiBtn sm iconSq" aria-label={t("Larger")}
        disabled={value >= max} onClick={() => onChange(clamp(value + step))}>+</button>
      {reset != null ? <button type="button" className="uiBtn sm" disabled={value === reset}
        onClick={() => onChange(reset)}>{t("Reset")}</button> : null}
    </span>
  );
}

// Character budgets span 100 … 1 000 000, so the slider is log-scaled and snaps
// to round numbers; the box next to it still accepts any exact value. The max
// matches the backend's request-model ceiling (READ_CHARS_MAX in
// gamma/ai_tools/base.py) — keep the two in sync.
const SLIDER_MIN = 100, SLIDER_MAX = 1000000, SLIDER_SPAN = Math.log(SLIDER_MAX / SLIDER_MIN);
const toSlider = (v) => Math.round((1000 * Math.log(Math.max(SLIDER_MIN, v) / SLIDER_MIN)) / SLIDER_SPAN);
const fromSlider = (s) => {
  const raw = SLIDER_MIN * Math.exp((s / 1000) * SLIDER_SPAN);
  const step = raw < 10000 ? 100 : raw < 100000 ? 1000 : 10000;
  return Math.min(SLIDER_MAX, Math.max(SLIDER_MIN, Math.round(raw / step) * step));
};

// The number box commits on blur/Enter, not per keystroke — the range clamp
// must not fight half-typed values (typing "20000" would snap to 100 at "2").
// The slider stays live; grabbing it blurs the box, committing any draft first.
export function CharSlider({ value, onChange }) {
  const [draft, setDraft] = React.useState(null); // non-null only while the box is being edited
  const commit = () => {
    if (draft == null) return;
    const next = Number.parseInt(draft, 10);
    if (Number.isFinite(next)) onChange(Math.min(SLIDER_MAX, Math.max(SLIDER_MIN, next)));
    setDraft(null);
  };
  return (
    <span className="setSlider">
      <input
        type="range" min="0" max="1000" step="1" className="setRange"
        value={toSlider(value)}
        onChange={(event) => onChange(fromSlider(Number(event.target.value)))}
      />
      <input
        className="aiKeyInput setNum" type="number" min={SLIDER_MIN} max={SLIDER_MAX} step="1000"
        value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
    </span>
  );
}

// ~1800 characters is about one dense page of a paper — enough to make an
// abstract character budget mean something.
export const approxPages = (chars) => { const n = Math.max(1, Math.round(chars / 1800)); return tn("≈ {n} page", "≈ {n} pages", n); };

// Coverage tile: big count, what it counts, and how far along it is.
export function Stat({ icon: Icon, label, value, total, title }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  const tone = pct >= 100 ? "ok" : pct < 60 ? "warn" : "";
  return (
    <div className="setStat" title={title}>
      <span className="setStatTop">
        <span className="setStatNum">{value}</span>
        <span className="setStatOf">/ {total}</span>
      </span>
      <span className="setStatLabel"><Icon size={14} />{label}</span>
      <span className="setStatBar"><i className={tone} style={{ width: `${Math.max(pct, 2)}%` }} /></span>
    </div>
  );
}

// A text-valued tile beside Stat's numeric ones: a version, an uptime, a
// pair of counts. `tone` "warn" / "error" colours the frame. `hint` is the
// line under it, or a list of lines (the empty ones left out); `children`
// come last (the Usage pane's quota bars of each subscription).
export function StatText({ icon: Icon, label, value, hint, tone = "", title, children }) {
  return (
    <div className={`setStat setStatText ${tone}`} title={title}>
      <span className="setStatTop"><span className="setStatNum">{value}</span></span>
      <span className="setStatLabel"><Icon size={14} />{label}</span>
      {[].concat(hint || []).filter(Boolean).map((line) => <span key={line} className="setStatHint">{line}</span>)}
      {children}
    </div>
  );
}

// Newest-first log list with a Copy button — one rendering for the session
// log (Advanced) and the admin server log (Server). Entries are normalized
// to {key, timeMs, text, tone?} — tone "warn" / "error" adds a badge.
// `extra` sits before the Copy button (a level filter).
// `loading`: the empty text says the log is being read, and fades in only
// after a moment (.loadingHint).
export function LogBox({ icon, label, description, entries, emptyText, loading = false, copyStatus, setStatus, extra }) {
  const prefix = (entry) => (entry.tone ? `[${entry.tone === "error" ? "ERROR" : "WARNING"}] ` : "");
  function copy() {
    const text = entries
      .map((entry) => `${new Date(entry.timeMs).toLocaleTimeString([], { hour12: false })} ${prefix(entry)}${entry.text}`)
      .join("\n");
    copyText(text).then((ok) => setStatus(ok ? copyStatus : t("Copy failed—copy manually.")));
  }
  return (
    <>
      <Row icon={icon} label={label} hint={description}>
        <span className="setRowControls">
          {extra}
          <button className="uiBtn sm" disabled={!entries.length} onClick={copy}>{t("Copy")}</button>
        </span>
      </Row>
      <div className="sysLogBox">
        {entries.length ? [...entries].reverse().map((entry) => (
          <div key={entry.key} className="sysLogRow">
            <span className="sysLogTime">{new Date(entry.timeMs).toLocaleTimeString([], { hour12: false })}</span>
            {entry.tone ? <span className={`sysLogLevel ${entry.tone}`}>{entry.tone === "error" ? "ERR" : "WARN"}</span> : null}
            <span className="sysLogMsg">{entry.text}</span>
          </div>
        )) : <div className={`sysLogEmpty${loading ? " loadingHint" : ""}`}>{emptyText}</div>}
      </div>
    </>
  );
}

// `loading`: a placeholder for what is being read, which fades in only
// after a moment (.loadingHint, motion.css), so a quick answer never shows it.
export function Empty({ icon: Icon, loading = false, children }) {
  return <div className={`setEmpty${loading ? " loadingHint" : ""}`}><Icon size={20} />{children}</div>;
}

// The one line a pane, a form or a dialog says what went wrong or wants
// care: an error (--danger, role="alert", so a screen reader says it at
// once), a warning (--warn) or a note (muted). It goes in the section the
// thing happened in, just above the actions it came from; a success is the
// status pill's (setStatus), never a line. A button may follow the words
// (Try again).
const NOTICE_TONES = { error: "aiKeysError", warn: "shareWarn", info: "" };
export function FormNotice({ tone = "error", className = "", children }) {
  return (
    <p className={["settingsPaneHint", NOTICE_TONES[tone], className].filter(Boolean).join(" ")}
      role={tone === "error" ? "alert" : undefined}>{children}</p>
  );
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

// One person in a list of who has access or who is invited: their glyph
// (`active` fills it: you, an owner), the name with an optional tag, one line
// under it, and the row's controls at its end.
export function PersonRow({ name, tag, sub, icon: Icon, active, children }) {
  return (
    <div className="aiProvRow">
      <span className={`aiProvAvatar ${active ? "active" : ""}`}><Icon size={16} /></span>
      <span className="aiProvMeta">
        <span className="aiProvName">
          {name}
          {tag ? <span className="uiTag">{tag}</span> : null}
        </span>
        <span className="aiProvDesc">{sub}</span>
      </span>
      <span className="aiProvActions">{children}</span>
    </div>
  );
}

// Notion-style people picker: a search box over the account directory with
// the matches listed beneath as selectable rows (avatar · name · admin tag).
// `accounts` is the directory (null while loading), `exclude` the usernames
// already in (members, the owner); `value` is the picked username and
// `onChange` receives it (or "" again when the text no longer names one).
// Typing filters; Enter picks the first match; ↑/↓ move the highlight.
// `compact` keeps the list closed until the box is focused or has text —
// for a popover, where an always-open list would crowd the rest.
// An empty directory is a hidden one (a share host lists no accounts, only
// the one named exactly): the typed name is then looked up as
// `GET /api/accounts?q=`.
export function AccountPicker({ accounts, exclude = [], value, onChange, placeholder, autoFocus, compact }) {
  const [query, setQuery] = React.useState(value || "");
  const [cursor, setCursor] = React.useState(0);
  const [focused, setFocused] = React.useState(false);
  const [found, setFound] = React.useState([]);
  const hidden = Array.isArray(accounts) && accounts.length === 0;
  const typed = query.trim();
  React.useEffect(() => {
    if (!hidden || !typed) { setFound([]); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      apiJson(`${API}/accounts?q=${encodeURIComponent(typed)}`)
        .then((d) => { if (live) setFound(d.accounts || []); })
        .catch(() => { if (live) setFound([]); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [hidden, typed]);
  const directory = hidden ? found : accounts;
  const skip = new Set(exclude);
  const q = query.trim().toLowerCase();
  const matches = (directory || []).filter((a) => !skip.has(a.username) && (!q || a.username.toLowerCase().includes(q)));
  const shown = matches.slice(0, 8);
  const open = !compact || focused || !!q;
  // a looked-up name arrives after the typing: spelled exactly, it is picked
  React.useEffect(() => {
    const exact = hidden && found.find((a) => a.username === typed && !skip.has(a.username));
    if (exact && exact.username !== value) onChange(exact.username);
  }, [found]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(name) {
    setQuery(name);
    onChange(name);
    setCursor(0);
  }
  function type(text) {
    setQuery(text);
    setCursor(0);
    // the text may spell an account exactly — that counts as picking it
    const exact = matches.find((a) => a.username === text.trim());
    onChange(exact ? exact.username : "");
  }
  function onKeyDown(event) {
    if (composing(event)) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setCursor((c) => Math.min(c + 1, shown.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    else if (event.key === "Enter" && shown[cursor] && shown[cursor].username !== value) { event.preventDefault(); pick(shown[cursor].username); }
  }

  return (
    <span className="setPick">
      <input
        className="aiKeyInput" type="text" spellCheck={false} autoComplete="off" autoCapitalize="none" autoCorrect="off" autoFocus={autoFocus}
        placeholder={placeholder || t("Search accounts…")} value={query}
        onChange={(event) => type(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 120)} // let a click on a row land first
        aria-label={placeholder || t("Search accounts")}
      />
      {open ? (
        <span className="setPickList" role="listbox">
          {accounts == null ? <span className="setPickEmpty">{t("Loading accounts…")}</span> : null}
          {accounts != null && !shown.length ? (
            <span className="setPickEmpty">{q ? t("No account matches \"{query}\"", { query: query.trim() }) : hidden ? t("Type an exact username") : t("No other accounts")}</span>
          ) : null}
          {shown.map((a, i) => (
            <button
              key={a.username} type="button" role="option" aria-selected={a.username === value}
              className={`setPickItem ${a.username === value ? "picked" : ""} ${i === cursor ? "cursor" : ""}`}
              onMouseDown={(event) => event.preventDefault()} // keep the box focused
              onClick={() => pick(a.username)}
              onMouseEnter={() => setCursor(i)}
            >
              <span className="setPickAvatar">{a.is_admin ? <ShieldIcon size={14} /> : <UserIcon size={14} />}</span>
              <span className="setPickName">{a.username}</span>
              {a.is_admin ? <span className="uiTag admin">{t("admin")}</span> : null}
              {a.username === value ? <CheckIcon size={14} className="setPickCheck" /> : null}
            </button>
          ))}
          {matches.length > shown.length ? (
            <span className="setPickEmpty">{t("{n} more — keep typing", { n: matches.length - shown.length })}</span>
          ) : null}
        </span>
      ) : null}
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
            ? t("{used} of {quota} used ({pct}%)", { used: fmtBytes(usedBytes), quota: fmtBytes(quotaBytes), pct: Math.round(pct) })
            : t("{used} used — no quota", { used: fmtBytes(usedBytes) })}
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

// One capacity ring in the account popover's user row (shared/ui/UsageRing,
// the chat's context ring): small, its label, "used of total" and the
// percentage in the hover tooltip and the hidden text. `fraction` null = no
// limit: the bare track.
export function RingMeter({ fraction, label, value, title }) {
  const pct = fraction == null ? "" : ` (${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%)`;
  return (
    <span className="ringMeter" title={`${label}: ${value}${pct}\n${title}`}>
      <UsageRing fraction={fraction} size={18} />
      <span className="srOnly">{`${label}: ${value}${pct}`}</span>
    </span>
  );
}

// The account's storage against its quota, as a RingMeter.
export function StorageRing({ usedBytes, quotaMb }) {
  if (usedBytes == null) return null;
  const quotaBytes = (quotaMb || 0) * 1024 * 1024;
  return <RingMeter fraction={quotaBytes ? usedBytes / quotaBytes : null} label={t("Storage")}
    title={t("Storage used by your uploaded PDFs and images")}
    value={quotaBytes ? t("{used} of {quota}", { used: fmtBytes(usedBytes), quota: fmtBytes(quotaBytes) })
      : t("{used} · no quota", { used: fmtBytes(usedBytes) })} />;
}

// The keys of a chord as <kbd> caps (shared/ui/KeyCaps.jsx, which the
// guide's copy draws too).
export { KeyCaps };

// One shortcut, VSCode-style: the chord as key caps; click, then press the
// new chord (recorded with the same reader the dispatcher matches with).
// Backspace or Delete alone unbinds, Escape cancels, a bare letter is
// refused (it would replace typing — add a modifier). `modified` shows the
// reset button; `fixed` shows the chord read-only. `conflict` colours the
// caps: another command answers to the same keys. `held` records a lone
// modifier instead (a held key, docs/dev/hotkeys.md), the first one pressed,
// and has no unbinding.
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
      <button
        type="button"
        className={cls}
        aria-label={fixed ? label : t("Change the shortcut for {name}", { name: label })}
        title={fixed ? t("Built in — cannot be changed") : conflict ? t("Another command uses these keys") : how}
        disabled={fixed}
        onClick={() => { if (!recording) setRecording(true); }}
        onKeyDown={onKeyDown}
        onBlur={stop}
      >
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
