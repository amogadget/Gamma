// Settings → Toolbars › Text highlighters (docs/dev/settings.md "Text
// highlighters"; shared/model/markStyle.js): the account's highlighters as
// tiles on the editor the bars use (TileEditor.jsx, one grammar for the
// pane): On the strip (up to four) and Hidden highlighters (the rows of a
// highlighter's menu, a tray), a line on how they count, and the selected
// tile's editor under a hairline, always shown (the first tile on the
// strip until another is picked). Each tile is its look, its name and its
// key (1–9 go to the first nine, hidden ones too). A tile drags within its
// zone or across, under the strip's caps (movePresetTo: a fifth on the
// strip or the last one off it is refused: the zone dims and says why, and
// a release there leaves the pill saying it too); Alt with the arrow keys
// moves it, its menu (a right-click, Shift+F10) holds Duplicate, the move
// to the other zone, Move earlier / later and Remove. A press selects it
// for the editor: its name (none: it is called by its look), its style and
// its color from the Text highlights group or any color, and the menu's
// actions as buttons, so a finger reaches each of them. Add highlighter
// and Reset (the one highlighter an account starts with) are on the
// section's rule. Every write is a command of useTextHighlighter's (`hl`,
// App's textHighlighter), the strip's own, so each says in the pill what
// the strip's menu says (Remove, a hide by drag and Reset with an Undo).
import React from "react";
import { FormNotice, Section } from "./SettingsKit";
import { NameInput } from "./SettingsPaneKit";
import { TileEditor } from "./TileEditor";
import { SECTION_PREFS } from "./sectionPrefs.js";
import {
  MARK_STYLES, MAX_PRESETS, MAX_PRESET_NAME, MAX_SHOWN_PRESETS, hiddenPresets, presetFor, presetKey, presetLook, presetName, shownPresets,
} from "../shared/model/markStyle.js";
import { colorName, highlightColor, pickerColors } from "../shared/model/palette.js";
import { ColorPicker } from "../shared/ui/ColorPicker";
import { MenuItem } from "../shared/ui/Menus";
import { HighlighterGlyph, StyleRow, SwatchRow } from "../pdf/MarkTools.jsx";
import { DuplicateIcon, EyeIcon, EyeOffIcon, PipetteIcon, PlusIcon, Trash2Icon } from "../shared/ui/Icons";
import { t } from "../shared/i18n/i18n.js";
import "./textHighlighters.css";

// The next look no highlighter has: a wash in the first Text highlights
// swatch no wash highlighter has, then an underline, a wavy underline and a
// strikethrough the same way; the first swatch's wash when every one is taken.
function nextLook(list, colors) {
  for (const style of MARK_STYLES) {
    const c = colors.find((s) => !presetFor(list, style, s));
    if (c) return { style, color: { hex: c.hex, alpha: c.alpha } };
  }
  return { style: "highlight", color: colors[0] };
}

const tileAt = (id) => `.tile[data-order-id="${id}"]`;

// What the strip's caps allow `p` in `list`: why Show on the strip, Hide
// from the strip (and Remove) or Duplicate is off, "" where it is not.
function caps(list, p) {
  const shown = shownPresets(list).length;
  return {
    toggle: p.hidden
      ? (shown >= MAX_SHOWN_PRESETS ? t("Up to {n} on the strip", { n: MAX_SHOWN_PRESETS }) : "")
      : (shown <= 1 ? t("One stays on the strip") : ""),
    remove: !p.hidden && shown <= 1 ? t("One stays on the strip") : "",
    copy: list.length >= MAX_PRESETS ? t("Up to {n} highlighters", { n: MAX_PRESETS }) : "",
  };
}

// The selected highlighter's editor, TileEditor's form: its name, style
// and color, and the menu's actions (`act`).
function HighlighterEditor({ p, hl, colors, id, act }) {
  const [custom, setCustom] = React.useState(false); // the color picker open
  const name = presetName(p);
  const look = presetLook(p);
  const key = presetKey(hl.list, p.id);
  const edit = (patch) => hl.edit(p.id, patch);
  const off = caps(hl.list, p);
  return (
    <div className="tileForm hlEditor" id={id} role="region" aria-label={t("Edit {name}", { name })}>
      <div className="hlEditorHead">
        {/* the look in the form's tile, so the name stands where a media row's words do */}
        <span className="tileFormIcon" aria-hidden="true"><span className="hlTileGlyph"><HighlighterGlyph preset={p} /></span></span>
        <NameInput className="aiKeyInput hlName" value={p.name} allowEmpty maxLength={MAX_PRESET_NAME} placeholder={look}
          aria-label={t("Name of {look}", { look })} onCommit={(next) => edit({ name: next })} />
        <span className="hlEditorWhere">{key ? t("Key {n}", { n: key }) : ""}</span>
      </div>
      <div className="tileFormRow">
        <span className="tileFormLabel">{t("Style")}</span>
        <StyleRow value={p.style} color={highlightColor(p.color)} onPick={(style) => edit({ style })} />
      </div>
      <div className="tileFormRow">
        <span className="tileFormLabel">{t("Color")}</span>
        <div className="paletteSwatches" role="group" aria-label={t("Colors of {name}", { name })}>
          <SwatchRow colors={colors} style={p.style}
            selected={(c) => c.hex === p.color.hex && Math.abs(c.alpha - p.color.alpha) < 0.005}
            label={(c) => t("{color} for this highlighter", { color: t(colorName(c)) })}
            onPick={(c) => edit({ color: { hex: c.hex, alpha: c.alpha } })} />
          <button type="button" className={"colorBtn inkSwatch paletteSwatch paletteAdd" + (custom ? " selected" : "")} aria-pressed={custom}
            title={t("Another color")} aria-label={t("Another color for {name}", { name })}
            onClick={() => setCustom(!custom)}><PipetteIcon size={14} /></button>
        </div>
      </div>
      {custom ? (
        <div className="paletteEditor" role="group" aria-label={t("Edit color")}>
          <ColorPicker value={p.color} onChange={(c) => edit({ color: c })} />
          <div className="paletteEditorSide">
            <span className="paletteEditorName">{t(colorName(p.color))}</span>
            <span className="settingDesc">{t("A wash uses the opacity; a line is drawn in a deeper tone of the color, opaque.")}</span>
          </div>
        </div>
      ) : null}
      <div className="hlEditorActions">
        {/* one button whichever way, so the focus stays on it */}
        <button type="button" className="uiBtn sm" disabled={!!off.toggle} title={off.toggle || undefined}
          onClick={() => (p.hidden ? act.show(p) : act.hide(p))}>
          {p.hidden ? <EyeIcon size={14} /> : <EyeOffIcon size={14} />}{p.hidden ? t("Show on the strip") : t("Hide from the strip")}
        </button>
        <button type="button" className="uiBtn sm" disabled={!!off.copy} title={off.copy || undefined} onClick={() => act.duplicate(p)}>
          <DuplicateIcon size={14} />{t("Duplicate")}
        </button>
        <button type="button" className="uiBtn sm danger hlEditorRemove" disabled={!!off.remove} title={off.remove || undefined}
          onClick={() => act.remove(p)}>
          <Trash2Icon size={14} />{t("Remove")}
        </button>
      </div>
    </div>
  );
}

// `hl` useTextHighlighter's commands and the list in effect (`hl.list`),
// `presets` the stored list ([] while none is: nothing to reset), `palette`;
// `stripHidden` while Viewer tools hides the strip's highlighter buttons,
// which `onShowStrip` puts back.
export function TextHighlighters({ hl, presets, palette, stripHidden = false, onShowStrip }) {
  const list = hl.list;
  const colors = pickerColors(palette, "highlight");
  const [openId, setOpenId] = React.useState(null);
  const shown = shownPresets(list), hidden = hiddenPresets(list);
  // the picked tile, else the strip's first, so the editor always shows one
  const open = list.find((p) => p.id === openId) || shown[0] || list[0] || null;
  const editorId = React.useId();
  const refocus = React.useRef(null); // a selector in the section that takes the focus once rendered
  const find = (id) => list.find((p) => p.id === id);
  React.useEffect(() => {
    const at = refocus.current;
    if (!at) return;
    refocus.current = null;
    document.querySelector(`.hlCfg ${at}`)?.focus({ preventScroll: true });
  });
  const add = () => {
    const id = hl.saveLook(nextLook(list, colors));
    if (id) setOpenId(id);
  };
  // The menu's and the editor's actions. A Duplicate opens the copy's
  // editor at its name; a Remove hands the focus to a neighbour's tile,
  // and the editor too where it showed the one removed.
  const act = {
    show: (p) => hl.show(p.id),
    hide: (p) => hl.hide(p.id),
    duplicate: (p) => {
      const id = hl.duplicate(p.id, { arm: false });
      if (!id) return;
      setOpenId(id);
      refocus.current = ".hlEditor .hlName";
    },
    remove: (p) => {
      if (caps(list, p).remove) return;
      const group = p.hidden ? hidden : shown;
      const at = group.indexOf(p);
      const near = group[at + 1] || group[at - 1] || list.find((x) => x.id !== p.id);
      hl.remove(p.id);
      if (open?.id === p.id) setOpenId(near?.id ?? null);
      if (near) refocus.current = tileAt(near.id);
    },
  };
  // The strip's caps as the zones' refusals: a fifth on the strip, the
  // last one off it.
  const zones = [
    {
      id: "shown", label: t("On the strip"), detail: t("{n} of {max}", { n: shown.length, max: MAX_SHOWN_PRESETS }), moveTo: t("Show on the strip"),
      icon: EyeIcon, accepts: (id) => !find(id)?.hidden || shown.length < MAX_SHOWN_PRESETS,
      why: () => t("Up to {n} on the strip", { n: MAX_SHOWN_PRESETS }), empty: t("Drag a highlighter here to put it on the strip."),
    },
    {
      id: "hidden", label: t("Hidden highlighters"), detail: t("In a highlighter's menu"), moveTo: t("Hide from the strip"), tray: true,
      icon: EyeOffIcon, accepts: (id) => !!find(id)?.hidden || shown.length > 1,
      why: () => t("One stays on the strip"), empty: t("Drag one here to keep it off the strip."),
    },
  ];
  const tile = (p) => {
    const name = presetName(p);
    const key = presetKey(list, p.id);
    return {
      label: name, glyph: <span className="hlTileGlyph"><HighlighterGlyph preset={p} /></span>, badge: key || null,
      title: t("Edit {name}", { name }), state: key ? t("Key {n}", { n: key }) : "",
    };
  };
  const menuTop = (p, close) => {
    const off = caps(list, p);
    return [
      <MenuItem key="duplicate" icon={DuplicateIcon} disabled={!!off.copy} title={off.copy || undefined}
        onClick={() => { close(); act.duplicate(p); }}>{t("Duplicate")}</MenuItem>,
    ];
  };
  const menuEnd = (p, close) => {
    const off = caps(list, p);
    return [
      <MenuItem key="remove" icon={Trash2Icon} danger disabled={!!off.remove} title={off.remove || undefined}
        onClick={() => { close(); act.remove(p); }}>{t("Remove")}</MenuItem>,
    ];
  };
  return (
    <Section title={t("Text highlighters")} scope="account" prefs={SECTION_PREFS.toolbars["Text highlighters"]} plain
      action={(
        <>
          <button type="button" className="uiBtn sm" disabled={list.length >= MAX_PRESETS}
            title={list.length >= MAX_PRESETS ? t("Up to {n} highlighters", { n: MAX_PRESETS }) : undefined} onClick={add}>
            <PlusIcon size={14} />{t("Add highlighter")}
          </button>
          <button type="button" className="uiBtn sm" disabled={!presets?.length}
            title={t("Back to the one highlighter an account starts with")} onClick={hl.reset}>
            {t("Reset")}
          </button>
        </>
      )}>
      <TileEditor label={t("Text highlighters")} frame="highlighters" className="hlCfg" zones={zones} items={list}
        zoneOf={(id) => (find(id)?.hidden ? "hidden" : "shown")} tile={tile} menuTop={menuTop} menuEnd={menuEnd}
        onDrop={(id, zone, to) => !!hl.moveTo(id, { hidden: zone === "hidden", to })}
        onRefuse={(id, zone) => hl.moveTo(id, { hidden: zone === "hidden", to: 0 })}
        selected={open?.id} onSelect={setOpenId}
        head={stripHidden ? (
          <FormNotice tone="info" className="hlStripOff">
            <span>{t("Hidden from the strip: these are in its ⋯ menu.")}</span>
            {onShowStrip ? <button type="button" className="uiBtn sm" onClick={onShowStrip}>{t("Show on the strip")}</button> : null}
          </FormNotice>
        ) : null}
        caption={(
          <span title={t("Each is a style and a color, named if you like. The shown ones are buttons on the viewer's strip and in the selection bar; hidden ones are rows of a highlighter's menu, and the keys count them too.")}>
            {t("Up to {n} show on the strip; keys 1–9 choose them in this order", { n: MAX_SHOWN_PRESETS })}
          </span>
        )}
        below={open ? <HighlighterEditor key={open.id} p={open} hl={hl} colors={colors} id={editorId} act={act} /> : null} />
    </Section>
  );
}
