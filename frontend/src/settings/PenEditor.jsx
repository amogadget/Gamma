// Settings › Handwriting › Your pens (docs/dev/settings.md "Handwriting",
// docs/dev/handwriting.md "What the user sees"): the tool strip's pens and
// highlighters, to change here as on the strip. One bar in the strip's
// fill, its presets drawn with the strip's own controls (.penEditor, which
// app.css styles as .pdfInkBar): the ones the strip shows, in its order,
// each named with the digit key that arms it, then after a rule the
// hidden ones, faded. A press picks a preset; a drag, or the arrow keys
// on a shown one, moves it along the strip (useDragOrder). Under them the
// picked preset's options are the strip's options rows (ink/
// PresetOptions.jsx PresetOptionRows), then a Tool row: Duplicate, Hide or
// Show, Remove and Reset. Every change goes through `setTools`, the
// account's list as the strip writes it (ink/useInkStrip.js setInkTools),
// the edits ink/presetList.js's.
import React from "react";
import { DuplicateIcon, EyeIcon, EyeOffIcon, HistoryIcon, TrashIcon } from "../shared/ui/Icons";
import { useMenuTrigger } from "../shared/ui/Menus";
import { useDragOrder } from "../shared/ui/useDragOrder.js";
import { MAX_TOOLS, visibleTools } from "../ink/ink.js";
import { InkTooltips, inkToolName } from "../ink/InkLayer";
import { InkStyleMenu, brushValue } from "../ink/InkStylePicker.jsx";
import { OptRow, PresetGhost, PresetMark, PresetOptionRows, movedStatus, presetLabel } from "../ink/PresetOptions.jsx";
import {
  canLeave, duplicatePreset, editPreset, hidePreset, movePreset, neighbourOf, removePreset, resetPreset, showPreset,
} from "../ink/presetList.js";
import { t } from "../shared/i18n/i18n.js";

// A Tool row's button: icon and word, as the options rows' pills are.
function ToolAction({ icon: Icon, label, title, disabled = false, onClick }) {
  return (
    <button type="button" className="ctlBtn inkSegBtn" disabled={disabled} title={title} onClick={onClick}>
      <Icon size={14} /><span>{label}</span>
    </button>
  );
}

// `tools` the account's presets (hidden ones included), `setTools(list)`,
// `setStatus` App's pill.
export function PenEditor({ tools, setTools, setStatus }) {
  const visible = visibleTools(tools);
  const hidden = tools.filter((x) => x.hidden);
  // The picked preset: the first the strip shows until another is picked,
  // and again once the picked one is gone.
  const [pickedId, setPicked] = React.useState("");
  const preset = tools.find((x) => x.id === pickedId) || visible[0] || null;
  const rowRef = React.useRef(null);
  const barRef = React.useRef(null);
  const menus = useMenuTrigger();
  const closeMenu = menus.close;
  // The Style menu belongs to the picked pen.
  React.useEffect(() => {
    if (menus.kind === "style" && preset?.kind !== "pen") closeMenu();
  }, [menus.kind, closeMenu, preset]);
  const { sourceProps, keyProps, drag } = useDragOrder({
    containerRef: rowRef, onStatus: setStatus,
    bounds: () => barRef.current?.getBoundingClientRect(),
    onMove: (id, to) => {
      const moved = movePreset(tools, id, to);
      if (moved === tools) return;
      setTools(moved);
      setStatus?.(movedStatus(moved, id));
    },
  });
  if (!preset) return null;
  const id = preset.id;
  const edit = (patch) => setTools(editPreset(tools, id, patch));
  const duplicate = () => {
    const copy = duplicatePreset(tools, id);
    if (!copy.id) return;
    setTools(copy.tools);
    setPicked(copy.id);
  };
  const remove = () => {
    const before = tools;
    setPicked(neighbourOf(tools, id) || "");
    setTools(removePreset(tools, id));
    setStatus?.(t("{name} removed.", { name: inkToolName(preset) }), { label: t("Undo"), run: () => setTools(before) });
  };
  const leaves = canLeave(tools, id);
  // A preset's button: picked or not, its name with its key (a shown one)
  // or "hidden".
  const button = (x, key) => {
    const label = presetLabel(x) + (key > 0 && key <= 9 ? t(" · key {key}", { key }) : "") + (x.hidden ? t(" · hidden") : "");
    return (
      <button key={x.id} type="button" title={label} aria-label={label} aria-pressed={x.id === id}
        className={"ctlBtn inkToolBtn" + (x.id === id ? " modeActive" : "") + (x.hidden ? " off" : "") + (drag?.id === x.id ? " inkDragging" : "")}
        onClick={() => setPicked(x.id)} {...(x.hidden ? {} : { "data-order-id": x.id, ...sourceProps(x.id), ...keyProps(x.id) })}>
        <PresetMark preset={x} />
      </button>
    );
  };
  return <>
    <InkTooltips className="penEditor" ref={barRef}>
      <div className="pdfInkRow" ref={rowRef} role="group" aria-label={t("Pens and highlighters on the tool strip")}>
        {visible.map((x, i) => button(x, i + 1))}
        {hidden.length ? <span className="pdfInkSep" aria-hidden="true" /> : null}
        {hidden.map((x) => button(x, 0))}
        {drag?.bar ? <span className="dropBar" style={drag.bar} aria-hidden="true" /> : null}
      </div>
      <div className="pdfInkSub inkPresetOptions" role="group" aria-label={t("{name}'s options", { name: inkToolName(preset) })}>
        <PresetOptionRows preset={preset} edit={edit} styleTrigger={menus.trigger("style")} />
        <OptRow caption={t("Tool")} className="inkOptTool">
          <ToolAction icon={DuplicateIcon} label={t("Duplicate")} disabled={tools.length >= MAX_TOOLS} onClick={duplicate}
            title={t("Duplicate: a second copy of this tool to give its own colour and width")} />
          {preset.hidden ? (
            <ToolAction icon={EyeIcon} label={t("Show")} title={t("Back on the tool strip")} onClick={() => setTools(showPreset(tools, id))} />
          ) : (
            <ToolAction icon={EyeOffIcon} label={t("Hide")} disabled={!leaves} onClick={() => setTools(hidePreset(tools, id))}
              title={t("Off the tool strip, kept here to show again")} />
          )}
          <ToolAction icon={TrashIcon} label={t("Remove")} disabled={!leaves} title={t("Remove this tool from the strip")} onClick={remove} />
          <ToolAction icon={HistoryIcon} label={t("Reset")} title={t("Its colour, width and style back to the default")}
            onClick={() => setTools(resetPreset(tools, id))} />
        </OptRow>
      </div>
    </InkTooltips>
    {/* The menus, outside the InkTooltips host (a portal's events bubble to it). */}
    {menus.kind === "style" && preset.kind === "pen" ? (
      <InkStyleMenu menu={menus.menu} value={brushValue(preset.brush)} onPick={(brush) => edit({ brush })} />
    ) : null}
    <PresetGhost drag={drag} tools={tools} />
  </>;
}
