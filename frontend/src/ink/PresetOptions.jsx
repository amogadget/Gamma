// A pen or highlighter preset as the tool strip draws it and edits it
// (docs/dev/handwriting.md "What the user sees"), shared by the strip
// (markup/MarkupToolbar.jsx) and Settings › Handwriting › Your pens
// (settings/PenEditor.jsx), so the two show and change a preset alike:
// - PresetMark: the kind's glyph over a line of the preset's colour, as
//   thick as its width; a near-black or near-white ink's line gets an edge,
//   so a black pen still shows on a dark strip.
// - PresetOptionRows: the options row's three captioned sub-rows, Style (a
//   pen's Style picker and a calligraphy pen's Nib angle, or a
//   highlighter's Straight trio, then the Line trio and the Smoothing
//   ladder), Color (palette + custom) and Width (the dots, then
//   `widthTail`, the caller's own buttons). The Style picker's menu is the
//   caller's (`styleTrigger`, its useMenuTrigger's trigger("style"), and
//   InkStyleMenu rendered outside any InkTooltips host).
// - PresetGhost: a dragged preset riding with the pointer.
// - presetLabel, movedStatus: a preset's name with its width, and the
//   pill after a move.
// The edits themselves are ink/presetList.js's.
import { createPortal } from "react-dom";
import { HighlightIcon, MinusIcon, PenIcon, PlusIcon } from "../shared/ui/Icons";
import { DEFAULT_NIB, NIB_MAX, NIB_MIN, NIB_STEP, defaultOpacity, presetSmoothing, sizesFor, visibleTools } from "./ink.js";
import { ColorChoices, inkToolName } from "./InkLayer";
import { InkLineChoices, InkStylePicker, NibPreview, brushValue } from "./InkStylePicker.jsx";
import { nativeHost } from "../shared/lib/host.js";
import { parseColor, pickerColors } from "../shared/model/palette.js";
import { usePalette } from "../shared/ui/paletteContext.js";
import { t, T } from "../shared/i18n/i18n.js";

const SMOOTHING = [0, 1, 2, 3, 4];
const STRAIGHT = [
  ["hold", T("Hold"), T("Straight highlighter — Hold: keep the pen still at the end of a stroke to straighten it")],
  ["always", T("Always"), T("Straight highlighter — Always: every nearly straight highlight becomes a straight line on lift")],
  ["off", T("Off"), T("Straight highlighter — Off: highlights stay as drawn")],
];

// "Blue pen · 2 pt".
export const presetLabel = (preset) => t("{name} · {size} pt", { name: inkToolName(preset), size: preset.size });

// The pill after a move: "Blue pen is now key 3.", or "Blue pen moved."
// past the digit keys.
export function movedStatus(tools, id) {
  const name = inkToolName(tools.find((x) => x.id === id));
  const n = visibleTools(tools).findIndex((x) => x.id === id) + 1;
  return n <= 9 ? t("{name} is now key {n}.", { name, n }) : t("{name} moved.", { name });
}

// A pill of the options rows: icon + word, pressed when chosen.
export const inkSeg = (on, label, icon, click, title) => (
  <button key={label} type="button" className={"ctlBtn inkSegBtn" + (on ? " modeActive" : "")} onClick={click}
    title={title} aria-label={label} aria-pressed={on}>{icon}<span>{label}</span></button>
);

// An ink the strip's fill could swallow, near black on a dark theme's or
// near white on a light one's: its line gets an edge (app.css .inkEdge).
function inkEdge(color) {
  const c = parseColor(color);
  if (!c) return false;
  const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  return lum < 0.15 || lum > 0.85;
}

// The preset's glyph and its line, a button's content (the strip's, Settings').
export function PresetMark({ preset }) {
  const hl = preset.kind === "highlighter";
  const k = Math.max(0, sizesFor(preset.kind).indexOf(preset.size));
  return <>
    {hl ? <HighlightIcon size={16} /> : <PenIcon size={16} />}
    <span className={`inkToolInk${inkEdge(preset.color) ? " inkEdge" : ""}`}
      style={{ background: preset.color, height: hl ? 3 + Math.round(k / 2) : 2 + Math.round(k / 3), opacity: hl ? 0.85 : 1 }} />
  </>;
}

// The dragged preset's ghost, on the body, out of any transformed strip:
// `drag` useDragOrder's, `tools` the list it is in.
export function PresetGhost({ drag, tools }) {
  const preset = drag && tools.find((x) => x.id === drag.id);
  if (!preset) return null;
  return createPortal(
    <div className="dragGhost inkPresetGhost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
      <PresetMark preset={preset} />
    </div>, document.body);
}

// A captioned sub-row of the options (the caption a 14 px line; gone on a phone).
export function OptRow({ caption, className, children }) {
  return <div className={"inkOptRow " + className}><span className="inkOptCaption" aria-hidden="true">{caption}</span>{children}</div>;
}

// A calligraphy pen's Style row adds its Nib angle (NIB_MIN … NIB_MAX in
// NIB_STEP steps: − and + around a readout, for a mouse and a finger alike,
// then the nib drawn at the angle) and, under a host whose Pencil reports
// its barrel roll (`pencilRoll`, an Apple Pencil Pro), Lock angle. A
// calligraphy pen whose Smoothing was never set smooths at 2 (ink.js
// CALLIGRAPHY_SMOOTHING, presetSmoothing): a default, not part of the
// edit, so the pen keeps the smoothing it had when it leaves Calligraphy.
function NibAngle({ preset, edit }) {
  const nib = Number.isFinite(preset.nib) ? preset.nib : DEFAULT_NIB;
  const step = (by) => edit({ nib: Math.max(NIB_MIN, Math.min(NIB_MAX, nib + by)) });
  return <>
    <span className="inkNib" role="group" aria-label={t("Nib angle")} title={t("Nib angle: the slant of the flat nib, −60° to 60°")}>
      <button type="button" className="ctlBtn" aria-label={t("Nib angle −15°")} title={t("Nib angle −15°")} disabled={nib <= NIB_MIN}
        onClick={() => step(-NIB_STEP)}><MinusIcon size={16} aria-hidden="true" /></button>
      <span className="inkNibReadout">{`${nib}°`}</span>
      <button type="button" className="ctlBtn" aria-label={t("Nib angle +15°")} title={t("Nib angle +15°")} disabled={nib >= NIB_MAX}
        onClick={() => step(NIB_STEP)}><PlusIcon size={16} aria-hidden="true" /></button>
      <NibPreview nib={nib} />
    </span>
    {nativeHost()?.pencilRoll ? inkSeg(!!preset.nibLock, t("Lock angle"), null, () => edit({ nibLock: !preset.nibLock }),
      t("Lock angle: rolling Apple Pencil Pro does not turn the nib")) : null}
  </>;
}

// The options of `preset`, edited through `edit(patch)`.
export function PresetOptionRows({ preset, edit, styleTrigger, widthTail = null }) {
  const colors = usePalette();
  const palette = pickerColors(colors, preset.kind === "highlighter" ? "highlighter" : "pen");
  const opacity = preset.opacity ?? defaultOpacity(preset.kind);
  return <>
    <OptRow caption={t("Style")} className="inkOptStyle">
      {preset.kind === "pen" ? <>
        <InkStylePicker brush={preset.brush} trigger={styleTrigger} />
        {brushValue(preset.brush) === "calligraphy" ? <><span className="pdfInkSep" /><NibAngle preset={preset} edit={edit} /></> : null}
      </> : (
        <span className="inkStraight" role="group" aria-label={t("Straight highlighter")}>
          {STRAIGHT.map(([value, label, title]) => inkSeg((preset.straight || "hold") === value, t(label), null,
            () => edit({ straight: value }), t(title)))}
        </span>
      )}
      <span className="pdfInkSep" />
      {/* the line, pens and highlighters alike: the dash pattern follows the width */}
      <InkLineChoices value={preset.dash ?? null} onLine={(dash) => edit({ dash })} />
      <span className="pdfInkSep" />
      {/* Smoothing: five hollow dots, Off and the four string lengths (ink/stabilizer.js). */}
      <span className="inkSmoothing" role="group" aria-label={t("Smoothing")}>
        {SMOOTHING.map((level) => {
          const on = presetSmoothing(preset) === level;
          const label = level ? t("Smoothing {level} of 4", { level }) : t("Smoothing off");
          return <button key={level} type="button" className={"ctlBtn inkSizeBtn" + (on ? " modeActive" : "")}
            onClick={() => edit({ stabilize: level })} aria-pressed={on} aria-label={label}
            title={level ? t("Smoothing {level} of 4: the pen pulls the line behind it, so a shaky hand draws a calm line", { level })
              : t("Smoothing off: the line follows the pen exactly")}>
            <span className="inkSizeDot inkSmoothDot" style={{ width: 4 + level * 2, height: 4 + level * 2 }} />
          </button>;
        })}
      </span>
    </OptRow>
    <OptRow caption={t("Color")} className="inkOptColor">
      <ColorChoices colors={palette} color={preset.color} alpha={opacity} onColor={(color, alpha) => edit({ color, opacity: alpha })} />
    </OptRow>
    <OptRow caption={t("Width")} className="inkOptWidth">
      {sizesFor(preset.kind).map((sz, i) => (
        <button key={sz} type="button" className={"ctlBtn inkSizeBtn" + (preset.size === sz ? " modeActive" : "")}
          onClick={() => edit({ size: sz })} title={t("Width {sz} pt · [ ]", { sz })} aria-label={t("Width {sz} pt", { sz })}>
          <span className="inkSizeDot" style={{ width: 4 + i * 2, height: 4 + i * 2, background: preset.color,
            opacity: Math.min(1, opacity + (preset.kind === "highlighter" ? 0.2 : 0)) }} />
        </button>
      ))}
      {widthTail}
    </OptRow>
  </>;
}
