// The editor dialogs the settings and the app's other surfaces open, and
// the forms in them, beside SettingsKit.jsx's rows: SubDialog ›
// .settingsForm › Step (numbered stages) or Field (label, hint, one
// control), CopyField, a DialogButtons footer, the unsaved-edits guard
// (SettingsDraftContext, useSettingsDraft), and the controls that fill a
// form's width rather than a row's control slot (PictureChoices and
// IconChoices, CharSlider). Only surfaces that load on first use draw them
// (Settings, the share popover, the chat, the import, export, upload and
// folder dialogs, Report a problem), so this module ships in their chunks
// and SettingsKit.jsx, which the first screen draws, stays small.
import React from "react";
import { copyText } from "../shared/lib/utils";
import { CheckIcon, CopyIcon, XIcon } from "../shared/ui/Icons";
import { backdropPress } from "../shared/ui/press.js";
import { tabbables } from "../shared/ui/listKeys.js";
import { CHARS_MAX, CHARS_MIN, SLIDER_STEPS, charsOf, fromSlider, pageCount, toSlider } from "./charBudget.js";
import { t, tn } from "../shared/i18n/i18n.js";
import { DialogOverlay } from "../shared/ui/Surfaces";
import { IconSwap } from "../shared/ui/MotionWidgets";
import { SectionLookContext } from "./SettingsKit";
import { HelpFor } from "../help/HelpButton.jsx";

// The dialog's unsaved edits: {current: Map(key → {discard, label, save}),
// changed()}, provided by SettingsDialog, whose guard asks before a pane
// with one is left or the dialog closed.
export const SettingsDraftContext = React.createContext(null);

// Registers an editor's unsaved edits while `dirty`. `label` names it in the
// question ("Chat › Prompts has unsaved edits."); `save` (may return a
// promise) lets the question offer Save beside Keep editing and Discard
// changes: the navigation goes on once every draft it saved is clean.
export function useSettingsDraft(key, dirty, discard, { label, save } = {}) {
  const drafts = React.useContext(SettingsDraftContext);
  React.useEffect(() => {
    if (!drafts) return undefined;
    if (dirty) drafts.current.set(key, { discard, label, save });
    else drafts.current.delete(key);
    drafts.changed?.();
    return () => { drafts.current.delete(key); drafts.changed?.(); };
  }, [drafts, key, dirty, discard, label, save]);
}

// Compact visual alternatives for a single preference. Previews are decorative;
// labels, descriptions and the pressed state identify each choice accessibly.
// An option's `title` is its tooltip when that says more than its hint.
export function PictureChoices({ label, value, onChange, onConfirm, options, columns = 3 }) {
  return <div className="setPictureChoices" role="group" aria-label={label} style={{ "--picture-columns": columns }}>
    {options.map(({ value: id, label: name, hint, title, preview }) => (
      <button key={String(id)} type="button" className={`uiBtn setPictureChoice${value === id ? " on" : ""}`}
        aria-label={t(name)} aria-description={t(hint)} title={t(title || hint)} aria-pressed={value === id} onClick={() => onChange(id)}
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
// footer's place. `help`: the dialog's Help topic (HelpButton.jsx helpOf), its
// (?) in the title row before the ×.
export function SubDialog({ title, onClose, children, draft, guard = null, className = "", closeButton = true, guide, help }) {
  const key = React.useId();
  const [initial] = React.useState(() => JSON.stringify(draft));
  const dirty = draft !== undefined && JSON.stringify(draft) !== initial;
  const ask = guard || (dirty ? { label: t("Unsaved changes"), question: t("Discard your unsaved edits?"),
    keep: t("Keep editing"), leave: t("Discard changes") } : null);
  const [confirmClose, setConfirmClose] = React.useState(false);
  if (confirmClose && !ask) setConfirmClose(false); // what it asked about is over (the upload failed)
  const asking = confirmClose && ask;
  const ref = React.useRef(null);
  useSettingsDraft(key, dirty, onClose, { label: title });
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
            const targets = tabbables(ref.current);
            const first = targets[0], last = targets.at(-1);
            if (event.shiftKey && (document.activeElement === first || !targets.includes(document.activeElement))) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || document.activeElement === ref.current)) { event.preventDefault(); first?.focus(); }
          }
        }}>
        {closeButton ? <div className="settingsDialogHeader" inert={!!asking}>
          <div className="reportModalTitle">{title}</div>
          <HelpFor help={help} />
          <button type="button" className="uiClose uiCloseLg" onClick={close} aria-label={t("Close {title}", { title: title })} title={t("Close")}><XIcon size={16} /></button>
        </div> : <div className="reportModalTitle">{title}</div>}
        <div className="settingsDialogContent" inert={!!asking}>
          <SectionLookContext.Provider value="flat">{children}</SectionLookContext.Provider>
        </div>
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
// stays in the DOM for assistive tech). The box is as tall as its text
// wraps at the width it has (a command on a phone takes three lines, a
// code one), measured again when the text or the width changes, so no
// line is cut and nothing scrolls inside it.
export function CopyField({ label, value, action }) {
  const [status, setStatus] = React.useState("");
  const box = React.useRef(null);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let width = -1, frame = 0;
    const fit = () => {
      width = el.clientWidth;
      if (!width) return;  // not laid out yet (a fold opening): measured once it is
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    };
    fit();
    // A new width is fitted on the next frame: a height set inside the
    // observer's own callback would be a loop it reports as an error.
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    watch.observe(el);
    return () => { watch.disconnect(); cancelAnimationFrame(frame); };
  }, [value]);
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
      <textarea ref={box} className="aiKeyInput" aria-label={label} readOnly rows={1} value={value}
        onFocus={(event) => event.target.select()} />
      <button type="button" className={`uiBtn sm iconSq integrationCopy${copied ? " on" : ""}`} aria-label={action} title={action} onClick={copy}>
        <IconSwap swap={copied} from={<CopyIcon size={16} />} to={<CheckIcon size={16} />} />
      </button>
    </div>
    <span className={`settingDesc integrationCopyStatus${copied ? " srOnly" : ""}`} role="status">{status}</span>
  </div>;
}

// An editor dialog's footer: its buttons at the end, 8 apart, 24 below
// the block before (settings.css .setDialogBtns), and, while the primary
// one is disabled for want of input, a `footnote` at the start saying what
// is missing ("Fill in the server and its token to continue.").
export function DialogButtons({ footnote, children }) {
  return (
    <div className="reportModalBtns setDialogBtns">
      {footnote ? <span className="setFootnote" role="status">{footnote}</span> : null}
      {children}
    </div>
  );
}

// A character budget (settings/charBudget.js: log-scaled, snapping to round
// numbers; the box next to it still accepts any exact value), compact: the
// chat popover's. Settings' rows read theirs in pages (BudgetSlider.jsx).
// The number box commits on blur/Enter, not per keystroke — the range clamp
// must not fight half-typed values (typing "20000" would snap to 100 at "2").
// The slider stays live; grabbing it blurs the box, committing any draft first.
// `label` names both controls.
export function CharSlider({ value, onChange, label }) {
  const [draft, setDraft] = React.useState(null); // non-null only while the box is being edited
  const commit = () => {
    if (draft == null) return;
    const next = charsOf(draft);
    if (next != null) onChange(next);
    setDraft(null);
  };
  return (
    <span className="setSlider">
      <input
        type="range" min="0" max={SLIDER_STEPS} step="1" className="setRange" aria-label={label}
        value={toSlider(value)}
        onChange={(event) => onChange(fromSlider(Number(event.target.value)))}
      />
      <input
        className="aiKeyInput setNum" type="number" min={CHARS_MIN} max={CHARS_MAX} step="1000"
        aria-label={label ? t("{label}, characters", { label }) : undefined}
        value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
    </span>
  );
}

// A budget in pages (charBudget.js pageCount: ~1800 characters a page),
// which makes an abstract character budget mean something.
export const approxPages = (chars) => { const n = pageCount(chars); return tn("≈ {n} page", "≈ {n} pages", n); };
