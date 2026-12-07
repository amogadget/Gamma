// The markup tool strip (docs/dev/handwriting.md, docs/dev/text_boxes.md),
// over the PDF, the notebook view or the notes. The tool state is
// ink/useInkStrip.js's and the stroke history ink/useInkDocument.js's;
// the layers read the armed tool through PageToolsContext
// (markup/PageTools.jsx).
import { useEffect, useRef } from "react";
import {
  CheckIcon, ChevronLeftIcon, ChevronRightIcon, DuplicateIcon, ErasePartialIcon, EraserIcon, EraseStrokeIcon, EyeIcon, EyeOffIcon, HandIcon,
  HighlightIcon, HistoryIcon, ImageIcon, LassoIcon, MoreIcon, PaintBucketIcon, PenIcon, RectSelectIcon, RedoIcon, RulerIcon,
  SettingsIcon, ShapeArrowIcon, ShapeEllipseIcon, ShapeLineIcon, ShapeRectIcon, ShapesIcon, StampLineIcon, TrashIcon, TypeIcon, UndoIcon,
  XIcon, ZoomWindowIcon,
} from "../shared/ui/Icons";
import { ContextMenu, MenuDivider, MenuItem, SubMenuItem, useMenuTrigger } from "../shared/ui/Menus";
import { CommandMenuItem } from "../app/CommandMenuItem.jsx";
import { MAX_TOOLS, visibleTools } from "../ink/ink";
import { ERASER_SIZES, InkTooltips, inkColorName, inkToolName } from "../ink/InkLayer";
import { InkStyleMenu, brushValue } from "../ink/InkStylePicker.jsx";
import { PresetGhost, PresetMark, PresetOptionRows, inkSeg, movedStatus, presetLabel } from "../ink/PresetOptions.jsx";
import {
  canLeave, duplicatePreset, editPreset, hidePreset, movePreset, neighbourOf, removePreset, resetPreset, showPreset, stepPreset,
} from "../ink/presetList.js";
import { useDragOrder } from "../shared/ui/useDragOrder.js";
import { TextStyleChoices } from "./TextBoxLayer";
import { t, T } from "../shared/i18n/i18n.js";

const SIZE_LABELS = [t("Small"), t("Medium"), t("Large")];

// The tool strip above the page, Notability-style: a row of tool presets
// (each pen / highlighter with its own colour and width), the eraser, the
// lasso, the Text tool, the Picture button, a hand, More (⋯) and close,
// Undo / Redo last.
// Tapping the armed tool again opens its options row — for a preset three
// captioned sub-rows, Style (a pen's Style picker — Pen, Ballpoint, Brush,
// Pencil, Calligraphy, ink/InkStylePicker.jsx — or a highlighter's Straight trio, then
// the Line trio and the Smoothing ladder), Color (palette + custom) and Width
// (eight dots, duplicate, remove and the Tool menu: move, hide, hidden
// tools, reset), the rows Settings › Handwriting › Your pens shows too
// (ink/PresetOptions.jsx, the edits ink/presetList.js's); whole / partial + size for the eraser; freeform / box and
// the Pictures toggle for the lasso (`lassoPictures`, onLassoPictures(on):
// whether it takes pictures with the strokes); size, colour and background
// of new text boxes for the Text tool.
// `tools`: the presets, hidden ones included (`visibleTools` filters the
// row); `active`: a preset id, "eraser", "select", "text", "shape" (the
// Shapes tool) or null (the hand); `options`: which row is open — false,
// true (the armed tool's) or "ruler" (the ruler's); `textStyle`: the selected
// box's style, else that of new boxes, which onTextStyle(patch) sets (and
// the selected box's). onChangeTools(list | fn) writes the preset list
// (ids stable; a pill's deferred action passes an updater). Undo / Redo
// step the stroke history, or with `blockHistory` the page's block history
// (the Text tool armed, a box selected or edited, a picture selected; the
// strip's keys, ink/useStripKeys.js, route Ctrl+Z the same way).
// onPicture(): the Picture button, not a tool that stays armed: the file
// picker for a picture on the surface in view (markup/usePictures.js);
// no button without it (a read-only page). onStatus(text,
// action?) is App's setStatus; cmdCtx and
// bindings feed the More menu's command rows (app/CommandMenuItem.jsx);
// onOpenSettings() opens Settings at its Handwriting section.
// A preset's row also carries its Smoothing ladder (`stabilize` 0–4,
// ink/stabilizer.js) and a highlighter's Straight trio (`straight`: hold /
// always / off, ink/finishStroke.js). The eraser's row carries, after the
// sizes, the account's Erases filter (`eraserFilter`) and the Back to last
// tool toggle (`eraserReturn`), both through onEraser({filter} | {return}).
// The modifiers (docs/dev/handwriting.md "What the user sees"): `ruler`
// (useInkRuler.js's inkRuler, or null), `rulerUnits` and onToggleRuler(),
// onRulerOptions({snap} | {units} | {hide: true}), onStampLine(); the Shapes
// tool's `shapeKind`, `shapeFill`, onShape({kind} | {fill}),
// onToggleShape() and `stylusPen` (the preset a stylus writes with, whose
// look its shapes take); the zoom window's `zoomOpen`, `zoomAvailable` (a
// PDF page is in view), `phone` and onToggleZoom(). Each shows in the second
// group as a pressed button only while on, and has its row in More;
// onToggleOptions(which) opens or closes the armed tool's row, or with
// "ruler" the ruler's.
const SHAPE_CHOICES = [
  ["line", T("Line"), ShapeLineIcon, T("Line: drag from one end to the other")],
  ["arrow", T("Arrow"), ShapeArrowIcon, T("Arrow: drag from the tail to the tip")],
  ["rect", T("Rectangle"), ShapeRectIcon, T("Rectangle: drag from corner to corner; Shift makes a square")],
  ["ellipse", T("Ellipse"), ShapeEllipseIcon, T("Ellipse: drag across its box; Shift makes a circle")],
];
const ERASES = [
  ["all", T("All"), null, T("Erases everything the eraser touches")],
  ["pen", T("Pens"), PenIcon, T("Erases pen strokes only; highlights stay")],
  ["highlighter", T("Highlighters"), HighlightIcon, T("Erases highlights only; pen strokes stay")],
];
// A press on a menu row or a tool button leaves an open editor (a box's, a
// note's) focused.
const keepFocus = (e) => e.preventDefault();

export function MarkupToolbar({ tools, active, options, eraserMode, eraserSize, eraserReturn = false, eraserFilter = "all", lassoMode,
  lassoPictures = true, onLassoPictures,
  textStyle, blockHistory, onPick, onToggleOptions, onChangeTools, onEraser, onLasso, onTextStyle, onClose, onUndo, onRedo, canUndo, canRedo,
  onPicture,
  onOpenSettings, onStatus, cmdCtx, bindings,
  ruler = null, rulerUnits = "pt", onToggleRuler, onRulerOptions, onStampLine,
  shapeKind = "line", shapeFill = false, onShape, onToggleShape, stylusPen = null,
  zoomOpen = false, zoomAvailable = false, phone = false, onToggleZoom }) {
  const visible = visibleTools(tools);
  const hidden = tools.filter((x) => x.hidden);
  const preset = tools.find((x) => x.id === active) || null;
  const tap = (id) => (id === active ? onToggleOptions() : onPick(id));
  const rowRef = useRef(null);
  // The strip's menus, More (`"more"`), a preset's Tool menu (`"tool"`) and
  // its Style picker's (`"style"`), one at a time under their buttons
  // (Menus.jsx useMenuTrigger): they open on the press and are rendered
  // after the InkTooltips element, so no row the pointer crosses raises a
  // strip tooltip over them. The rows call closeMenu before they act.
  const menus = useMenuTrigger();
  const closeMenu = menus.close;
  // The Tool and Style menus belong to the open options row of a preset.
  useEffect(() => {
    if ((menus.kind === "tool" || menus.kind === "style") && !(options === true && preset)) closeMenu();
  }, [menus.kind, closeMenu, options, preset]);
  // A preset follows a mouse drag, or a finger or pen held and then moved,
  // along the row (docs/dev/handwriting.md "Reorder by dragging"); the drop
  // counts only inside the strip.
  const { sourceProps: dragProps, drag } = useDragOrder({
    containerRef: rowRef, onStatus,
    bounds: () => rowRef.current?.closest(".pdfInkBar")?.getBoundingClientRect(),
    onMove: (id, to) => {
      const moved = movePreset(tools, id, to);
      if (moved === tools) return;
      onChangeTools(moved);
      onStatus?.(movedStatus(moved, id));
    },
  });
  // A press on the Text tool leaves the box being typed in focused, so a
  // tap on the armed tool opens the options row that restyles that box.
  const btn = (id, label, icon, extra, more) => (
    <button key={id} type="button" className={"ctlBtn inkToolBtn" + (active === id ? " modeActive" : "") + (drag?.id === id ? " inkDragging" : "")}
      data-guide={id === "eraser" ? "ink.eraser" : id === "select" ? "ink.lasso" : id === "text" ? "ink.text" : id === "shape" ? "ink.shape" : undefined}
      onMouseDown={id === "text" ? keepFocus : undefined}
      onClick={() => tap(id)} title={label} aria-label={label} aria-pressed={active === id} {...more}>{icon}{extra}</button>
  );
  const edit = (patch) => onChangeTools(editPreset(tools, active, patch));
  const duplicate = () => {
    const copy = duplicatePreset(tools, active);
    if (!copy.id) return;
    onChangeTools(copy.tools);
    onPick(copy.id, { keepOptions: true, kind: preset.kind });   // not in the list the picker closed over yet
  };
  // The visible neighbour takes over when the armed preset leaves the row
  // (the hand when none is left). Remove and Hide are both greyed at the
  // last visible preset, hidden ones or not: the row never empties.
  const leaves = canLeave(tools, active);
  const remove = () => {
    const next = neighbourOf(tools, active);
    onChangeTools(removePreset(tools, active));
    onPick(next);
  };
  // Back on the row where it was; an updater, since the pill's Show runs later.
  const show = (id) => onChangeTools((list) => showPreset(list, id));
  const hide = () => {
    const id = active, name = inkToolName(preset), next = neighbourOf(tools, active);
    onChangeTools(hidePreset(tools, id));
    onPick(next);
    onStatus?.(t("{name} hidden.", { name }), { label: t("Show"), run: () => show(id) });
  };
  const move = (dir) => {
    const moved = stepPreset(tools, active, dir);
    if (moved === tools) return;
    onChangeTools(moved);
    onStatus?.(movedStatus(moved, active));
  };
  // Colour, width and style back to the default pen or highlighter of its kind.
  const reset = () => onChangeTools(resetPreset(tools, active));
  const seg = inkSeg;
  const visibleIndex = preset ? visible.findIndex((x) => x.id === active) : -1;
  const menuRow = (id, extra) => (
    <CommandMenuItem key={id} id={id} ctx={cmdCtx} bindings={bindings} onRun={closeMenu} onMouseDown={keepFocus} {...extra} />
  );
  // A modifier's More row: a checkbox naming its key, ticked while on.
  const modifierRow = (Icon, label, key, on, run, extra) => (
    <MenuItem icon={Icon} role="menuitemcheckbox" aria-checked={on} keys={key} onMouseDown={keepFocus}
      trailing={on ? <><span className="ctxMenuKey">{key}</span><CheckIcon size={14} className="ctxMenuCheck" /></> : undefined}
      onClick={() => { closeMenu(); run?.(); }} {...extra}>{label}</MenuItem>
  );
  return <>
    <InkTooltips className="pdfInkBar" role="toolbar" aria-label={t("Markup tools")} data-guide="ink.toolbar">
      <div className="pdfInkRow" ref={rowRef}>
        {visible.map((tt, i) => {
          // "Pink highlighter · 14 pt · key 7": the digit keys 1–9 arm presets.
          const label = presetLabel(tt)
            + (i < 9 ? t(" · key {key}", { key: i + 1 }) : "")
            + (active === tt.id ? t(" — tap again for options") : "");
          return btn(tt.id, label, <PresetMark preset={tt} />, null, { "data-order-id": tt.id, ...dragProps(tt.id) });
        })}
        <span className="pdfInkSep" />
        {btn("eraser", t("Eraser (E) — the pen's eraser end and barrel button erase too"), <EraserIcon size={16} />)}
        {btn("select", t("Lasso (L): circle strokes to select them, then drag the box to move or press Delete"), <LassoIcon size={16} />)}
        {btn("text", t("Text (T): tap the page to type, or drag to set the width"), <TypeIcon size={16} />)}
        {onPicture ? (
          <button type="button" className="ctlBtn inkToolBtn" onClick={onPicture} aria-label={t("Picture")}
            title={t("Picture (I): add a photo or an image to the page")}><ImageIcon size={16} /></button>
        ) : null}
        {/* The modifiers, each only while on (More turns them on): a tap opens the ruler's row, the Shapes tool's row, or closes the zoom window. */}
        {ruler ? (
          <button type="button" className="ctlBtn inkToolBtn modeActive" aria-pressed="true" aria-label={t("Ruler")}
            title={t("Ruler (R): write straight along its edges — tap for its options")} data-guide="ink.ruler"
            onClick={() => onToggleOptions("ruler")}><RulerIcon size={16} /></button>
        ) : null}
        {active === "shape" ? btn("shape", t("Shapes (S): drag to draw a shape — tap again for its options"), <ShapesIcon size={16} />, null,
          { "aria-label": t("Shapes") }) : null}
        {zoomOpen && onToggleZoom ? (
          <button type="button" className="ctlBtn inkToolBtn modeActive" aria-pressed="true" aria-label={t("Zoom window")}
            title={t("Zoom window (Z): write large in the panel below — tap to close")} onClick={onToggleZoom}><ZoomWindowIcon size={16} /></button>
        ) : null}
        <span className="pdfInkSep" />
        <button type="button" className={"ctlBtn inkToolBtn" + (active === null ? " modeActive" : "")}
          onClick={() => onPick(null)} title={t("Hand (V): scroll and select text")} aria-label={t("Hand")}
          aria-pressed={active === null}><HandIcon size={16} /></button>
        <span className="pdfInkSep" />
        <button type="button" className="ctlBtn" {...menus.trigger("more")} title={t("More handwriting tools")} aria-label={t("More handwriting tools")}
          data-guide="ink.more"><MoreIcon size={16} /></button>
        <button type="button" className="ctlBtn" onClick={onClose} title={t("Close the markup tools (Esc)")} aria-label={t("Close the markup tools")}><XIcon size={16} /></button>
        <span className="pdfInkSep pdfInkSepEnd" />
        {/* A press here leaves an open editor (a box's, a note's) focused: the undo is its. */}
        <span className="pdfInkHistory" onMouseDown={keepFocus}>
          <button type="button" className="ctlBtn" aria-label={blockHistory ? t("Undo") : t("Undo ink")}
            title={blockHistory ? t("Undo the last change to the text boxes and notes") : t("Undo handwriting")}
            disabled={!canUndo} onClick={onUndo}><UndoIcon aria-hidden="true" /></button>
          <button type="button" className="ctlBtn" aria-label={blockHistory ? t("Redo") : t("Redo ink")}
            title={blockHistory ? t("Redo the last change to the text boxes and notes") : t("Redo handwriting")}
            disabled={!canRedo} onClick={onRedo}><RedoIcon aria-hidden="true" /></button>
        </span>
        {drag?.bar ? <span className="dropBar" style={drag.bar} aria-hidden="true" /> : null}
      </div>
      {options === true && preset ? (
        <div className="pdfInkSub inkPresetOptions" data-ink-options="tool" data-guide="ink.options">
          {/* the Style picker: its menu opens on the press, after the InkTooltips host (`menus`) */}
          <PresetOptionRows preset={preset} edit={edit} styleTrigger={menus.trigger("style")} widthTail={<>
            <span className="pdfInkSep" />
            <button type="button" className="ctlBtn" onClick={duplicate} disabled={tools.length >= MAX_TOOLS}
              title={t("Duplicate: a second copy of this tool to give its own colour and width")} aria-label={t("Duplicate tool")}><DuplicateIcon size={16} /></button>
            <button type="button" className="ctlBtn" onClick={remove} disabled={!leaves}
              title={t("Remove this tool from the strip")} aria-label={t("Remove tool")}><TrashIcon size={16} /></button>
            <button type="button" className="ctlBtn" {...menus.trigger("tool")} title={t("Move, hide, reset or remove this tool")}
              aria-label={t("Tool menu")}><MoreIcon size={16} /></button>
          </>} />
        </div>
      ) : null}
      {options === true && active === "eraser" ? (
        <div className="pdfInkSub" data-ink-options="eraser">
          {seg(eraserMode !== "partial", t("Whole strokes"), <EraseStrokeIcon size={14} />, () => onEraser({ mode: "stroke" }),
            t("Whole strokes: anything the eraser touches goes entirely"))}
          {seg(eraserMode === "partial", t("Partial"), <ErasePartialIcon size={14} />, () => onEraser({ mode: "partial" }),
            t("Partial: erase just what the eraser passes over (strokes are cut)"))}
          <span className="pdfInkSep" />
          {ERASER_SIZES.map((px, i) => (
            <button key={px} type="button" className={"ctlBtn inkSizeBtn" + (eraserSize === i ? " modeActive" : "")}
              onClick={() => onEraser({ size: i })} title={t("{i} eraser", { i: SIZE_LABELS[i] })} aria-label={t("{i} eraser", { i: SIZE_LABELS[i] })}>
              <span className="inkSizeDot inkEraserDot" style={{ width: 6 + i * 4, height: 6 + i * 4 }} />
            </button>
          ))}
          <span className="pdfInkSep" />
          <span className="inkErases" role="group" aria-label={t("Erases")}>
            {ERASES.map(([value, label, Icon, title]) => seg(eraserFilter === value, t(label), Icon ? <Icon size={14} /> : null,
              () => onEraser({ filter: value }), t(title)))}
          </span>
          <span className="pdfInkSep" />
          {seg(eraserReturn, t("Back to last tool"), <UndoIcon size={14} />, () => onEraser({ return: !eraserReturn }),
            t("After erasing, return to the tool you had"))}
        </div>
      ) : null}
      {options === true && active === "select" ? (
        <div className="pdfInkSub" data-ink-options="select">
          {seg(lassoMode !== "box", t("Freeform"), <LassoIcon size={14} />, () => onLasso("free"), t("Freeform: draw a loop around the strokes"))}
          {seg(lassoMode === "box", t("Box"), <RectSelectIcon size={14} />, () => onLasso("box"), t("Box: drag a rectangle over the strokes"))}
          <span className="pdfInkSep" />
          {seg(lassoPictures, t("Pictures"), <ImageIcon size={14} />, () => onLassoPictures?.(!lassoPictures),
            t("Pictures: the lasso takes the pictures it circles with the strokes"))}
        </div>
      ) : null}
      {options === true && active === "text" ? (
        // A press here keeps the focus in the box being typed in, which the row restyles too.
        <div className="pdfInkSub" data-ink-options="text" onMouseDown={keepFocus}>
          <TextStyleChoices kind="size" style={textStyle} onStyle={onTextStyle} />
          <span className="pdfInkSep" />
          <TextStyleChoices kind="color" style={textStyle} onStyle={onTextStyle} />
          <span className="pdfInkSep" />
          <TextStyleChoices kind="bg" style={textStyle} onStyle={onTextStyle} />
        </div>
      ) : null}
      {options === true && active === "shape" ? (
        <div className="pdfInkSub" data-ink-options="shape">
          <span className="inkShapeKinds" role="group" aria-label={t("Shape")}>
            {SHAPE_CHOICES.map(([kind, label, Icon, title]) => seg(shapeKind === kind, t(label), <Icon size={14} />,
              () => onShape?.({ kind }), t(title)))}
          </span>
          {stylusPen ? <>
            <span className="pdfInkSep" />
            <span className="inkShapeUses" title={t("Shapes take the colour, width and line of the pen a stylus writes with")}>
              {t("Uses: {color} pen · {size} pt", { color: inkColorName(stylusPen.color), size: stylusPen.size })}
            </span>
          </> : null}
          <span className="pdfInkSep" />
          {seg(!!shapeFill, t("Fill"), <PaintBucketIcon size={14} />, () => onShape?.({ fill: !shapeFill }),
            t("Fill: rectangles and ellipses get a light tint of the pen's colour"))}
        </div>
      ) : null}
      {options === "ruler" && ruler ? (
        <div className="pdfInkSub" data-ink-options="ruler">
          <span className="inkRulerAngle">{t("Angle {deg}°", { deg: Math.round(ruler.angle) % 180 })}</span>
          <span className="inkRulerRotation" role="group" aria-label={t("Ruler rotation")}>
            {seg(!!ruler.snap, t("Snap 15°"), null, () => onRulerOptions?.({ snap: true }), t("Snap 15°: the ruler turns in 15° steps"))}
            {seg(!ruler.snap, t("Free"), null, () => onRulerOptions?.({ snap: false }), t("Free: the ruler turns smoothly; hold Shift to snap"))}
          </span>
          <span className="pdfInkSep" />
          <button type="button" className="ctlBtn inkSegBtn" onClick={() => onStampLine?.()} aria-label={t("Stamp line")}
            title={t("Stamp line: a straight line along the ruler with the armed pen")}><StampLineIcon size={14} /><span>{t("Stamp line")}</span></button>
          <span className="pdfInkSep" />
          {/* unit symbols, the same in every language */}
          <span className="inkRulerUnits" role="group" aria-label={t("Ruler units")}>
            {seg(rulerUnits !== "cm", "pt", null, () => onRulerOptions?.({ units: "pt" }), t("Ticks in points"))}
            {seg(rulerUnits === "cm", "cm", null, () => onRulerOptions?.({ units: "cm" }), t("Ticks in centimetres"))}
          </span>
          <span className="pdfInkSep" />
          <button type="button" className="ctlBtn inkSegBtn" onClick={() => onRulerOptions?.({ hide: true })} aria-label={t("Hide")}
            title={t("Hide the ruler (R)")}><EyeOffIcon size={14} /><span>{t("Hide")}</span></button>
        </div>
      ) : null}
    </InkTooltips>
    {/* The menus, outside the InkTooltips host (see `menus` above). */}
    {menus.kind === "more" ? (
      <ContextMenu {...menus.menu} className="inkStripMenu">
        {menuRow("ink.paste", { disabledTitle: t("Copy or cut handwriting first") })}
        {menuRow("ink.selectAll")}
        <MenuDivider />
        {modifierRow(RulerIcon, t("Ruler"), "R", !!ruler, onToggleRuler)}
        <MenuItem icon={StampLineIcon} disabled={!ruler} title={ruler ? undefined : t("Show the ruler first")} onMouseDown={keepFocus}
          onClick={() => { closeMenu(); onStampLine?.(); }}>{t("Stamp line")}</MenuItem>
        {modifierRow(ShapesIcon, t("Shapes"), "S", active === "shape", onToggleShape)}
        {onToggleZoom && !phone ? modifierRow(ZoomWindowIcon, t("Zoom window"), "Z", !!zoomOpen, onToggleZoom,
          { disabled: !zoomAvailable, title: zoomAvailable ? undefined : t("The zoom window works on PDF pages") }) : null}
        <MenuDivider />
        <MenuItem icon={SettingsIcon} onMouseDown={keepFocus} onClick={() => { closeMenu(); onOpenSettings?.(); }}>
          {t("Handwriting settings…")}
        </MenuItem>
      </ContextMenu>
    ) : null}
    {menus.kind === "style" && preset?.kind === "pen" ? (
      <InkStyleMenu menu={menus.menu} value={brushValue(preset.brush)} onPick={(brush) => edit({ brush })} />
    ) : null}
    {menus.kind === "tool" && preset ? (
      <ContextMenu {...menus.menu} className="inkStripMenu">
        <MenuItem icon={ChevronLeftIcon} disabled={visibleIndex <= 0} onMouseDown={keepFocus} onClick={() => { closeMenu(); move(-1); }}>{t("Move left")}</MenuItem>
        <MenuItem icon={ChevronRightIcon} disabled={visibleIndex < 0 || visibleIndex >= visible.length - 1} onMouseDown={keepFocus}
          onClick={() => { closeMenu(); move(1); }}>{t("Move right")}</MenuItem>
        <MenuItem icon={DuplicateIcon} disabled={tools.length >= MAX_TOOLS} onMouseDown={keepFocus} onClick={() => { closeMenu(); duplicate(); }}>{t("Duplicate")}</MenuItem>
        <MenuItem icon={EyeOffIcon} disabled={!leaves} onMouseDown={keepFocus} onClick={() => { closeMenu(); hide(); }}>{t("Hide")}</MenuItem>
        <SubMenuItem id="hidden" icon={EyeIcon} label={t("Hidden tools")} disabled={!hidden.length} title={hidden.length ? undefined : t("No hidden tools")}
          onMouseDown={keepFocus}>
          {hidden.map((h) => (
            <MenuItem key={h.id} icon={h.kind === "highlighter" ? HighlightIcon : PenIcon} onMouseDown={keepFocus}
              onClick={() => { closeMenu(); show(h.id); }}>{presetLabel(h)}</MenuItem>
          ))}
        </SubMenuItem>
        <MenuItem icon={TrashIcon} danger disabled={!leaves} onMouseDown={keepFocus} onClick={() => { closeMenu(); remove(); }}>{t("Remove")}</MenuItem>
        <MenuDivider />
        <MenuItem icon={HistoryIcon} onMouseDown={keepFocus} onClick={() => { closeMenu(); reset(); }}>{t("Reset this tool")}</MenuItem>
      </ContextMenu>
    ) : null}
    {/* The dragged preset's ghost rides with the pointer; on the body, out of the strip's transform. */}
    <PresetGhost drag={drag} tools={tools} />
  </>;
}
