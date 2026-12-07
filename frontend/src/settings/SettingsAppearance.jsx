// Settings › Appearance (docs/dev/settings.md): the theme and whether PDF
// pages go dark with it, the colors each tool offers and the groups they
// come from, the library's cards, and this browser's interface.
import React from "react";
import { Section, Row, Segmented, Toggle } from "./SettingsKit";
import { PictureChoices } from "./DialogKit";
import { NameInput, PaneHead, Stepper } from "./SettingsPaneKit";
import { MenuSelect } from "../shared/ui/Menus";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { LibraryDisplaySettings } from "./SettingsLibraryDisplay";
import {
  BellIcon, ContrastIcon, DuplicateIcon, HighlightIcon, LayoutIcon, MaximizeIcon, PaletteIcon, PenIcon, PlusIcon, TextCursorIcon,
  TrashIcon, TypeIcon, XIcon,
} from "../shared/ui/Icons";
import { ThemePreview, PdfPreview } from "../shared/illustrations";
import { UI_SCALE, themeScheme } from "../app/prefs";
import {
  DEFAULT_PALETTE, MAX_GROUPS, MAX_GROUP_COLORS, MAX_GROUP_NAME, PICKERS, WASH_ALPHA, WASH_COLORS,
  colorName, isDefaultPalette, newGroupId, normalizePalette, swatchCss,
} from "../shared/model/palette.js";
import { ColorPicker } from "../shared/ui/ColorPicker";
import { GroupDots } from "../pdf/MarkTools.jsx";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { THEME_CHOICES } from "./themeChoices.js"; // each choice's swatch paints from its theme's own tokens (ThemePreview)
import "./appearance.css";

// The Dark PDF pages row leads with a page drawn as the viewer will draw
// it: its icon is the live sample.
const LightPage = () => <PdfPreview />;
const DarkPage = () => <PdfPreview dark />;

// The group a picker shows (`value`, a group id) as a dropdown of the
// groups: the trigger shows the chosen group's first swatches and its
// name (cut short before the trigger outgrows a narrow row), each row of
// the menu its own swatches at the row's end, lined up whether or not it
// is the one checked.
function GroupSelect({ label, value, palette, onPick }) {
  const current = palette.groups.find((g) => g.id === value) || palette.groups[0];
  return (
    <MenuSelect label={label} value={current.id} onChange={onPick}
      display={<span className="appearanceGroupChoice"><GroupDots colors={current.colors} /><span className="appearanceGroupName">{t(current.name)}</span></span>}
      options={palette.groups.map((g) => [g.id, g.name, null,
        <span key="dots" className={`appearanceGroupTrail${g.id === current.id ? "" : " unpicked"}`}><GroupDots colors={g.colors} /></span>])} />
  );
}

// One colour group of the palette (Appearance › Colors, under the rows),
// a row of the card as the pickers' are: its name (a field at a row
// label's size) over how many colors it holds and "Not used" when no
// picker shows it (`used`; the rows above say which group each picker
// shows), Duplicate and Delete at the row's end, and on a second line
// under its words its swatches (each drawn at its alpha), a "+" swatch,
// and, under the swatch open in the editor (`editing`, its index, or null;
// one editor in the whole pane), the editor: the colour picker, its name,
// Remove. onChange(group) replaces the group; onEdit(index | null) opens
// or closes the editor; onDelete / onDuplicate act on the group.
function PaletteGroup({ group, used, editing, onEdit, canAdd, canDelete, onChange, onDelete, onDuplicate }) {
  const open = editing !== null && group.colors[editing] ? group.colors[editing] : null;
  const setColor = (i, patch) => onChange({ ...group, colors: group.colors.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const add = () => {
    if (group.colors.length >= MAX_GROUP_COLORS) return;
    const last = group.colors.at(-1);
    onChange({ ...group, colors: [...group.colors, { hex: last?.hex || WASH_COLORS[0], alpha: last?.alpha ?? 1 }] });
    onEdit(group.colors.length);
  };
  const remove = (i) => { onChange({ ...group, colors: group.colors.filter((_, k) => k !== i) }); onEdit(null); };
  const name = (c) => t(colorName(c));
  return (
    <Row icon={PaletteIcon} wide className="appearanceGroup" data-setting={group.name}
      label={<NameInput className="paletteGroupName" value={group.name} maxLength={MAX_GROUP_NAME} aria-label={t("Group name")}
        onCommit={(name) => onChange({ ...group, name })} />}
      hint={<>{tn("{n} color", "{n} colors", group.colors.length)}{used ? null : <>{" · "}<span className="unused">{t("Not used")}</span></>}</>}>
      <span className="setRowControls">
        <button type="button" className="uiClose uiCloseSm" title={t("Duplicate group")} aria-label={t("Duplicate group {name}", { name: group.name })}
          disabled={!canAdd} onClick={onDuplicate}><DuplicateIcon size={14} /></button>
        <button type="button" className="uiClose uiCloseSm" title={t("Delete group")} aria-label={t("Delete group {name}", { name: group.name })}
          disabled={!canDelete} onClick={onDelete}><TrashIcon size={14} /></button>
      </span>
      <div className="appearanceGroupBody">
        <div className="paletteSwatches" role="group" aria-label={t("Colors of {name}", { name: group.name })}>
          {group.colors.map((c, i) => (
            <button key={i} type="button" className={"colorBtn inkSwatch paletteSwatch" + (editing === i ? " selected" : "")}
              style={{ background: swatchCss(c) }} title={`${name(c)} · ${Math.round(c.alpha * 100)}%`}
              aria-label={t("{name}, {pct}% opaque", { name: name(c), pct: Math.round(c.alpha * 100) })} aria-pressed={editing === i}
              onClick={() => onEdit(editing === i ? null : i)} />
          ))}
          <button type="button" className="colorBtn inkSwatch paletteSwatch paletteAdd" title={t("Add color")} aria-label={t("Add color to {name}", { name: group.name })}
            disabled={group.colors.length >= MAX_GROUP_COLORS} onClick={add}><PlusIcon size={14} /></button>
        </div>
        {open ? (
          <div className="paletteEditor" role="group" aria-label={t("Edit color")}>
            <ColorPicker value={open} onChange={(c) => setColor(editing, c)} />
            <div className="paletteEditorSide">
              <span className="paletteEditorName">{name(open)}</span>
              <span className="settingDesc">{t("Text highlights use the opacity; pens take it as their stroke opacity.")}</span>
              <span className="settingDesc">{t("Highlights and strokes made already keep their colors.")}</span>
              <button type="button" className="uiBtn sm" onClick={() => remove(editing)}>{t("Remove")}</button>
            </div>
            <button type="button" className="uiClose uiCloseSm" aria-label={t("Close color editor")} onClick={() => onEdit(null)}><XIcon size={14} /></button>
          </div>
        ) : null}
      </div>
    </Row>
  );
}

// Inbox items as this device's notifications (inbox/useInbox.js); not for
// a guest account, which has no inbox (`value.hasInbox`). Turning it
// on asks the browser's permission, inside the click a prompt needs. A
// browser without notifications (the iPad and Android apps) or one that
// blocks them shows the switch off and fixed, the hint saying why; the
// permission is read again when the window comes back, so allowing them
// in the browser's site settings frees the switch.
const notificationPermission = () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);
function InboxNotifications({ value }) {
  const [permission, setPermission] = React.useState(notificationPermission);
  React.useEffect(() => {
    const read = () => { if (!document.hidden) setPermission(notificationPermission()); };
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, []);
  const off = permission === "unsupported" || permission === "denied";
  const turn = (on) => {
    value.setInboxSystemNotifications(on);
    if (on && permission === "default") {
      Notification.requestPermission().then(setPermission, () => setPermission(notificationPermission()));
    }
  };
  const hint = permission === "unsupported" ? t("This browser has no system notifications")
    : permission === "denied" ? t("Blocked for this site; allow them in the browser's site settings")
      : t("New inbox items pop up on this device, once each");
  return (
    <Toggle icon={BellIcon} label={t("Inbox notifications")} hint={hint}
      title={permission === "denied" ? t("The browser blocks notifications from this site; allow them in its site settings.") : undefined}
      checked={!!value.inboxSystemNotifications && !off} disabled={off} onChange={turn} />
  );
}

export function AppearanceSettings({ value }) {
  const palette = normalizePalette(value.palette) || DEFAULT_PALETTE;
  // The swatch open in the editor, {id, index} of its group, or null: one
  // at a time across the groups.
  const [editing, setEditing] = React.useState(null);
  const setPalette = (next) => value.setPalette(normalizePalette(next) || DEFAULT_PALETTE);
  // A change that drops what was there (Reset colors, Delete group) says so
  // in the pill, whose Undo puts the palette back as it was.
  const undoable = (message, before) => value.setStatus?.(message, { label: t("Undo"), run: () => value.setPalette(before) });
  const setGroup = (id, group) => setPalette({ ...palette, groups: palette.groups.map((g) => (g.id === id ? group : g)) });
  const addGroup = (from) => {
    if (palette.groups.length >= MAX_GROUPS) return;
    const group = from
      ? { ...from, id: newGroupId(palette.groups), name: t("{name} copy", { name: from.name }).slice(0, MAX_GROUP_NAME), colors: from.colors.map((c) => ({ ...c })) }
      : { id: newGroupId(palette.groups), name: t("New group"), colors: [{ hex: WASH_COLORS[0], alpha: WASH_ALPHA }] };
    const at = from ? palette.groups.findIndex((g) => g.id === from.id) + 1 : palette.groups.length;
    setPalette({ ...palette, groups: [...palette.groups.slice(0, at), group, ...palette.groups.slice(at)] });
  };
  const deleteGroup = (group) => {
    setPalette({ ...palette, groups: palette.groups.filter((g) => g.id !== group.id) });
    if (editing?.id === group.id) setEditing(null);
    undoable(t("Group {name} deleted.", { name: group.name }), palette);
  };
  const resetColors = () => {
    value.setPalette(DEFAULT_PALETTE);
    setEditing(null);
    undoable(t("Colors reset."), palette);
  };
  const setPicker = (picker) => (id) => setPalette({ ...palette, pickers: { ...palette.pickers, [picker]: id } });
  const isUsed = (group) => PICKERS.some((p) => palette.pickers[p] === group.id);
  // Dark PDF pages: Off, With theme (pdfFollowTheme) or Always, from two
  // flags (prefDefs.js), the row's page drawn as the viewer draws them now.
  // Gamma Dark draws its pages dark whatever the choice: the row shows
  // Always, fixed, and the stored choice waits for another theme.
  const gammaDark = value.theme === "gamma-dark";
  const darkPages = value.pdfDarkShown || gammaDark;
  const pageMode = gammaDark ? "on" : value.pdfFollowTheme ? "theme" : value.pdfDarkPage ? "on" : "off";
  const setPageMode = (mode) => {
    value.setPdfFollowTheme(mode === "theme");
    if (mode !== "theme") value.setPdfDarkPage(mode === "on");
  };
  return (
    <div className="appearanceSettings">
      <PaneHead icon={ContrastIcon} title={t("Appearance")} />

      <Section title={t("Theme")} scope="account" prefs={SECTION_PREFS.appearance["Theme"]}>
        <div className="themeGallery setMedia">
          <PictureChoices label={t("Theme")} value={value.theme} onChange={value.setTheme} columns={4}
            options={THEME_CHOICES.map(([id, label, hint]) => ({ value: id, label, hint, preview: <ThemePreview theme={id} scheme={themeScheme(id)} /> }))} />
        </div>
        <Row icon={darkPages ? DarkPage : LightPage} label={t("Dark PDF pages")}
          hint={gammaDark ? t("Always dark in Gamma Dark")
            : pageMode === "theme" ? t("Dark while the theme is dark; figures invert too")
              : t("Light text on a dark page; figures invert too")}
          title={t("Display only — your files and exports keep their original colors.")}>
          <Segmented value={pageMode} onChange={setPageMode} disabled={gammaDark}
            options={[["off", T("Off")], ["theme", T("With theme")], ["on", T("Always")]]} />
        </Row>
      </Section>

      {/* One card for the one palette: which group each picker shows
          first, then, under their own caption, the groups themselves, so
          what the colors are for reads before the swatches and a group's
          name ("Ink highlight") is not taken for a picker's ("Ink
          highlights"); Reset colors and Add group, which act on the
          groups, both on its rule (one under the other where the line has
          no room for both: a small phone at a large size). */}
      <Section title={t("Colors")} scope="account" prefs={SECTION_PREFS.appearance["Colors"]}
        action={(
          <span className="appearanceColorActions">
            <button type="button" className="uiBtn sm" disabled={isDefaultPalette(palette)}
              title={t("Put the default groups and colors back")} onClick={resetColors}>
              {t("Reset colors")}
            </button>
            <button type="button" className="uiBtn sm" disabled={palette.groups.length >= MAX_GROUPS}
              title={t("Up to {n} groups of {m} colors", { n: MAX_GROUPS, m: MAX_GROUP_COLORS })} onClick={() => addGroup(null)}>
              <PlusIcon size={14} />{t("Add group")}
            </button>
          </span>
        )}>
        <Row icon={TextCursorIcon} label={t("Text highlights")} hint={t("The selection bar and a highlight's menu")}
          title={t("The colors the selection bar, a highlight's menu and a text highlighter's menu offer.")}>
          <GroupSelect label={t("Text highlights")} value={palette.pickers.highlight} palette={palette} onPick={setPicker("highlight")} />
        </Row>
        <Row icon={HighlightIcon} label={t("Ink highlights")} hint={t("Highlighter pens on the handwriting strip")}
          title={t("The colors a highlighter pen's options row offers on the handwriting tool strip.")}>
          <GroupSelect label={t("Ink highlights")} value={palette.pickers.highlighter} palette={palette} onPick={setPicker("highlighter")} />
        </Row>
        <Row icon={PenIcon} label={t("Ink pens")} hint={t("Pens on the handwriting strip")}
          title={t("The colors a pen's options row offers on the handwriting tool strip.")}>
          <GroupSelect label={t("Ink pens")} value={palette.pickers.pen} palette={palette} onPick={setPicker("pen")} />
        </Row>
        <Row icon={TypeIcon} label={t("Text boxes")} hint={t("Typed text boxes on a page")}
          title={t("The colors a text box's menu offers; boxes are opaque.")}>
          <GroupSelect label={t("Text boxes")} value={palette.pickers.text} palette={palette} onPick={setPicker("text")} />
        </Row>
        <div className="setSubCaption">{t("Color groups")}</div>
        {palette.groups.map((g) => (
          <PaletteGroup key={g.id} group={g} used={isUsed(g)} canAdd={palette.groups.length < MAX_GROUPS} canDelete={palette.groups.length > 1}
            editing={editing?.id === g.id ? editing.index : null} onEdit={(index) => setEditing(index === null ? null : { id: g.id, index })}
            onChange={(group) => setGroup(g.id, group)} onDelete={() => deleteGroup(g)} onDuplicate={() => addGroup(g)} />
        ))}
      </Section>

      <Section title={t("Library")} scope="account" prefs={SECTION_PREFS.appearance["Library"]}>
        <LibraryDisplaySettings value={value} />
      </Section>

      <Section title={t("Interface")} scope="browser">
        <Row icon={MaximizeIcon} label={t("Interface size")} hint={t("Text, buttons, icons and switches")}
          title={t("PDF zoom stays separate. To further resize notes or chat text, hold Ctrl (⌘ on Mac) and scroll over that panel.")}>
          <Stepper label={t("Interface size")} value={value.uiScale} onChange={value.setUiScale}
            min={UI_SCALE.min} max={UI_SCALE.max} step={UI_SCALE.step} reset={UI_SCALE.default}
            format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Toggle icon={LayoutIcon} label={t("Status bar")} hint={t("Show the latest activity below your tabs")}
          checked={value.statusBarVisible} onChange={value.setStatusBarVisible} />
        {value.hasInbox ? <InboxNotifications value={value} /> : null}
      </Section>
    </div>
  );
}
