// Settings › Handwriting (docs/dev/settings.md, docs/dev/handwriting.md):
// the tool strip's pens, to change here as on the strip (PenEditor.jsx),
// with Reset; the pen's gestures; how this device draws; the pen's own
// gestures in a native app.
import { MenuSelect } from "../shared/ui/Menus";
import { T, t } from "../shared/i18n/i18n.js";
import { Section, Row, Toggle, Segmented } from "./SettingsKit";
import { IconChoices } from "./DialogKit";
import { PaneHead } from "./SettingsPaneKit";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { DEFAULT_TOOLS, normalizeTools } from "../ink/ink.js";
import { SQUEEZE_HOLDS } from "../ink/pencilActions.js";
import { PenEditor } from "./PenEditor.jsx";
import { nativeHost } from "../shared/lib/host.js";
import { touchScreen } from "../shared/lib/pointer.js";
import { hostCaps } from "./settingsSearch.js";
import {
  BrushIcon, EraseStrokeIcon, EyeIcon, HandIcon, MinimizeIcon, PencilIcon, PenIcon, PressureIcon, ShapesIcon, UndoIcon, ZapIcon,
} from "../shared/ui/Icons";
import "./handwriting.css";

// --- Handwriting's tables: what draws, the pen's gestures and words --------

// What draws on the page with the handwriting tools open: the stored
// preference is "fingers never draw" (inkPenOnly), pictured as two tiles.
const DRAW_WITH = [
  { value: "pen", label: T("Pen only"), hint: T("Fingers scroll and zoom"), Icon: PenIcon },
  { value: "any", label: T("Pen and finger"), hint: T("For screens without a stylus"), Icon: HandIcon },
];
// What the pen's two gestures do in a native app (prefDefs.js inkPencilTap,
// inkPencilSqueeze; ink/pencilActions.js): the Apple Pencil's double tap
// and squeeze in the iPad app, a click of a stylus's button and of its
// second button in the Android app. The first choice follows the action the
// shell sends: on the iPad what its Apple Pencil settings ask for, in the
// Android app its default (the eraser, the last tool). The two hold choices
// are the squeeze's alone, and need a shell that sends its start
// (pencilPhases).
const PENCIL_GESTURES = [
  ["system", T("System setting")], ["eraser", T("Switch to eraser")], ["previous", T("Switch to last tool")],
  ["options", T("Show tool options")], ["undo", T("Undo")], ["none", T("Nothing")],
];
const STYLUS_GESTURES = [["system", T("Default")], ...PENCIL_GESTURES.slice(1)];
const SQUEEZE_WHILE_HELD = [["holdEraser", T("Eraser while held")], ["holdPrevious", T("Last tool while held")]];
// The pen section's words: Apple's in the iPad app, a stylus's under any
// other host (settingsSearch.js hostCaps; its search entries repeat them).
const PEN_WORDS = {
  apple: {
    section: T("Apple Pencil"),
    tap: { label: T("Double tap"), hint: T("What a double tap on the Pencil does"),
      title: T("A double tap on the Apple Pencil's flat side. System setting does what the iPad's Apple Pencil settings ask for: the eraser, the last tool or the tool's options.") },
    squeeze: { label: T("Squeeze"), hint: T("What squeezing Apple Pencil Pro does"),
      title: T("Squeezing an Apple Pencil Pro. System setting does what the iPad's Apple Pencil settings ask for. While held arms the eraser or the last tool only while you squeeze, and the tool you had comes back when you let go; a quick squeeze that draws nothing leaves it armed.") },
    haptics: { hint: T("A tick in Apple Pencil Pro when a shape snaps, the lasso selects or the tool changes"),
      title: T("Apple Pencil Pro ticks in your hand when a held stroke snaps to a shape, when the lasso selects strokes, and when a Pencil gesture switches the tool.") },
  },
  stylus: {
    section: T("Stylus"),
    tap: { label: T("Pen button"), hint: T("What a click of the pen's button does"),
      title: T("A click of the button on the pen's side, with the tip off the screen. Default switches to the eraser and back. Held down while the tip touches the screen, the button erases instead.") },
    squeeze: { label: T("Second pen button"), hint: T("What a click of the pen's second button does"),
      title: T("A click of the pen's second button, on a pen that has one, with the tip off the screen. Default switches to the last tool.") },
    haptics: { hint: T("A tick when a shape snaps, the lasso selects or the tool changes"),
      title: T("The device ticks when a held stroke snaps to a shape, when the lasso selects strokes, and when a pen button switches the tool.") },
  },
};

// --- Your pens --------------------------------------------------------------

// The strip's presets as the defaults are, compared in their stored form.
const DEFAULT_TOOLS_KEY = JSON.stringify(normalizeTools(DEFAULT_TOOLS));
const isDefaultTools = (tools) => JSON.stringify(normalizeTools(tools)) === DEFAULT_TOOLS_KEY;

// --- Handwriting: the pens, the gestures, this device, the pen's gestures --

function HandwritingSettings({ value }) {
  const tools = Array.isArray(value.inkTools) && value.inkTools.length ? value.inkTools : DEFAULT_TOOLS;
  // Reset is the section's action, as every reset in Settings is: off at
  // the defaults, and the pill's Undo puts the list back as it was.
  const resetPens = () => {
    const before = value.inkTools;
    value.setInkTools(DEFAULT_TOOLS.map((tool) => ({ ...tool })));
    value.setStatus?.(t("Pens and highlighters reset."), { label: t("Undo"), run: () => value.setInkTools(before) });
  };
  // A finger's rows only where there is a touch screen to draw on.
  const touch = touchScreen();
  return (
    <>
      {/* The account's pens: the strip's presets, edited here as on the
          strip, with the strip's other account choices that have no row
          (the eraser's Erases and Back to last tool, the Shapes tool's kind
          and fill; docs/dev/handwriting.md "What the user sees"). */}
      <Section title={t("Your pens")} scope="account" prefs={SECTION_PREFS.handwriting["Your pens"]}
        action={(
          <button type="button" className="uiBtn sm" disabled={!value.inkTools || isDefaultTools(value.inkTools)}
            title={t("The tool strip's pens and highlighters, with their colors, widths, smoothing and straightening, go back to the default four pens and three highlighters. Your handwriting is untouched.")}
            onClick={resetPens}>
            {t("Reset pens")}
          </button>
        )}>
        {/* The section's one thing, under its own title: the editor and,
            under it, a caption, no row label to say "Your pens" again, a
            media block of the card (the inset all round). Its data-setting
            is the search's target for the pens. */}
        <div className="penPreview setMedia" data-setting={t("Pens and highlighters")}>
          <PenEditor tools={tools} setTools={value.setInkTools} setStatus={value.setStatus} />
          <span className="settingDesc">{t("Pick one to change it, drag one to reorder; on the tool strip, click the armed pen again")}</span>
        </div>
      </Section>
      <Section title={t("Gestures")} scope="account" prefs={SECTION_PREFS.handwriting["Gestures"]}>
        <Toggle
          label={t("Draw and hold")}
          icon={ShapesIcon}
          hint={t("Hold the pen still to straighten a line or clean up a shape")}
          title={t("Draw a line or a shape and keep the pen still at its end: after a moment the stroke snaps to a straight line, an arrow, a triangle, a rectangle, a regular polygon, a circle or an ellipse. Keep holding and move to resize or rotate it; Undo takes it back.")}
          checked={value.inkDrawHold}
          onChange={value.setInkDrawHold}
        />
        <Toggle
          label={t("Scribble to erase")}
          icon={EraseStrokeIcon}
          hint={t("A dense back-and-forth with the pen erases the ink under it")}
          title={t("A fast, dense back-and-forth with a pen — at least four sharp reversals within two seconds — erases the pen strokes under it, as one undo step. Highlights are never erased this way.")}
          checked={value.inkScribbleErase}
          onChange={value.setInkScribbleErase}
        />
      </Section>
      <Section title={t("This device")} scope="browser">
        {touch ? (
          <Row icon={BrushIcon} label={t("Draws with")} hint={t("What draws while the handwriting tools are open")} className="drawsWithRow" wide>
            <IconChoices label={t("Draws with")} value={value.inkPenOnly ? "pen" : "any"}
              onChange={(choice) => value.setInkPenOnly(choice === "pen")} options={DRAW_WITH} />
          </Row>
        ) : null}
        <Toggle
          icon={PenIcon}
          label={t("Stylus draws on PDFs right away")}
          hint={t("Without opening the tools first")}
          title={t("With a stylus (Apple Pencil, Surface Pen, Wacom…), touching a PDF page draws with the pen even with no tool armed. Off, until you arm a tool the stylus does what the mouse does: it selects text, or draws the rectangle in rectangle mode. On notebook paper a stylus always writes.")}
          checked={value.inkPenWritesPdf}
          onChange={value.setInkPenWritesPdf}
        />
        <Toggle
          icon={PressureIcon}
          label={t("Pressure-sensitive strokes")}
          hint={t("Pen strokes thicken with pressure")}
          title={t("Use the stylus pressure for stroke width, like ink on paper. Off gives even strokes. Mouse and finger strokes are always even.")}
          checked={value.inkPressure}
          onChange={value.setInkPressure}
        />
        {touch ? (
          <Row
            label={t("Undo with fingers")}
            icon={UndoIcon}
            hint={t("Two fingers undo, three redo")}
            title={t("Two fingers tapped together on the page undo the last stroke, three redo it, like the strip's buttons. Tap: one tap is enough; Double tap: two quick taps, so a stray touch never undoes.")}
          >
            <Segmented value={value.inkFingerUndo} onChange={value.setInkFingerUndo}
              options={[["off", T("Off")], ["tap", T("Tap")], ["double", T("Double tap")]]} />
          </Row>
        ) : null}
        <Toggle
          icon={EyeIcon}
          label={t("Hover preview")}
          hint={t("The footprint over the page shows the pen's style")}
          title={t("A mouse or a hovering pen shows the armed pen's footprint over the page in its style: a teardrop for a brush pen, an ellipse that leans with a tilted pencil, a dashed or dotted ring for a dashed or dotted line. Off shows a plain round ring at the pen's width.")}
          checked={value.inkHoverPreview}
          onChange={value.setInkHoverPreview}
        />
      </Section>
      <PencilSettings value={value} />
    </>
  );
}

// The pen's gestures and haptics, this browser's: only in a native app
// whose shell forwards the gestures (nativeHost().pencil), each row only
// where it forwards that one (pencilGestures, read through hostCaps), the
// haptics where it plays them (nativeHost().haptics), in the host's words
// (PEN_WORDS). Its choices are MenuSelects: the settings pane has no
// InkTooltips host, and six or eight choices are too many for a Segmented.
function PencilSettings({ value }) {
  const host = hostCaps(nativeHost());
  if (!host?.pencil) return null;
  const words = host.apple ? PEN_WORDS.apple : PEN_WORDS.stylus;
  const choices = host.apple ? PENCIL_GESTURES : STYLUS_GESTURES;
  const holds = !!host.pencilPhases || SQUEEZE_HOLDS.includes(value.inkPencilSqueeze);
  return (
    <Section title={t(words.section)} scope="browser">
      {host.pencilTap ? (
        <Row icon={PencilIcon} label={t(words.tap.label)} hint={t(words.tap.hint)} title={t(words.tap.title)}>
          <MenuSelect label={t(words.tap.label)} value={value.inkPencilTap} onChange={value.setInkPencilTap} options={choices} />
        </Row>
      ) : null}
      {host.pencilSqueeze ? (
        <Row icon={MinimizeIcon} label={t(words.squeeze.label)} hint={t(words.squeeze.hint)} title={t(words.squeeze.title)}>
          <MenuSelect label={t(words.squeeze.label)} value={value.inkPencilSqueeze} onChange={value.setInkPencilSqueeze}
            options={holds ? [...choices, ...SQUEEZE_WHILE_HELD] : choices} />
        </Row>
      ) : null}
      {host.haptics ? (
        <Toggle
          icon={ZapIcon}
          label={t("Haptics")}
          hint={t(words.haptics.hint)}
          title={t(words.haptics.title)}
          checked={value.inkHaptics}
          onChange={value.setInkHaptics}
        />
      ) : null}
    </Section>
  );
}

export function HandwritingPane({ value }) {
  return <>
    <PaneHead icon={PenIcon} title={t("Handwriting")} help="handwriting" />
    <HandwritingSettings value={value} />
  </>;
}
