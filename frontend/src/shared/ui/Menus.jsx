// Shared menu primitives. One dismissal + positioning story for every
// cursor-anchored menu in the app (right-click page/folder menu, highlight
// menu, attach-highlight menu), so they can't drift apart again. Rows
// (MenuItem), section headings (MenuLabel), group separators (MenuDivider)
// and nested flyouts (SubMenuItem) live here too, so every menu gets the
// same iconed row and the same submenu-hover behaviour for free — popover
// menus included (the account menu hosts its flyout through MenuScope).
// The roles are WAI-ARIA's menu (docs/dev/ui-design.md, "Menus and
// submenus"): the surface is the menu, its rows the menu items.
// A toolbar button's menu, opened on the press, is useMenuTrigger's.
import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, MoreIcon } from "./Icons";
import { useMenuAim } from "./menuAim";
import { useLeave } from "./leave.js";
import { flyoutPlace, growFrom, menuAnchor, placeFloating, surfaceSize, useFloatingPosition } from "./placement.js";
import { pressAt, triggerPress } from "./press.js";
import { composing } from "../lib/hotkeys.js";
import { t } from "../../shared/i18n/i18n.js";

// Every ContextMenu publishes its submenu state so the rows inside it — at
// any nesting depth — can open/close flyouts without the caller wiring state,
// and whether it is a menu (`menu`): a row is a menu item inside one and a
// plain button anywhere else (a dialog's list, a settings popover).
const MenuCtx = createContext(null);
// A ContextMenu opened from inside another's rows (rendered in its React
// tree, such as the handwriting selection menu's Style picker) is a part of
// it: it registers its element here, a press inside it never dismisses the
// menu it came from, and Escape closes it first.
const NestCtx = createContext(null);

// Whether a control sits in a menu, where it takes a menu item's role.
function useInMenu() {
  return !!useContext(MenuCtx)?.menu;
}

// How far a flyout rides above its trigger row so their first items line up.
const SUB_TOP_NUDGE = -4;

// A context menu positioned at a screen point (x, y). Rendered through a
// portal so it escapes the window-stack's overflow/stacking contexts, clamps
// itself inside the viewport, and dismisses on outside-pointerdown or Escape.
// Menu items still close the menu themselves via their own onClick.
// anchorRight treats x as the menu's RIGHT edge (dropdowns opening from a
// right-aligned control, e.g. the settings selects).
// anchorBottom treats y as the menu's BOTTOM edge (a dropdown opening upward
// from a control at the bottom of the window, e.g. the chat composer's).
// flipY / bounds: the other side to open on when its own has no room, and
// the band it stays in (placeFloating, placement.js).
// minWidth: the least width it takes, in px (a field-wide trigger's own,
// so its menu is never narrower than the field it drops from).
// ignoreRef: element whose pointerdowns must NOT dismiss the menu — the
// dropdown trigger, so its own click can toggle instead of fighting the
// outside-pointerdown dismissal.
// Other props go to the surface (MenuScope): its name, `aria-label` or
// `aria-labelledby` (the control that opens it), and `role="none"` for a
// surface that is not a menu (a toolbar, a listbox).
function ContextMenu({ x, y, onClose, className = "", anchorRight = false, anchorBottom = false, flipY, bounds, minWidth, ignoreRef, children, ...rest }) {
  const ref = useRef(null);
  const parent = useContext(NestCtx);
  const nested = useRef(new Set());
  const [nest] = useState(() => ({ add: (el) => nested.current.add(el), remove: (el) => nested.current.delete(el) }));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!parent || !el) return undefined;
    parent.add(el);
    return () => parent.remove(el);
  }, [parent]);
  // Placed from its measured size before it is painted, and again in the
  // frame its size changes (placement.js). Until it is first placed it is
  // laid out where it stands but not shown: a menu opening upward stands
  // over its button and below it until then, and must never be seen there.
  const pos = useFloatingPosition(ref, (el) => placeFloating(surfaceSize(el), { x, y, anchorRight, anchorBottom, flipY, bounds }),
    [x, y, anchorRight, anchorBottom, flipY, bounds?.top, bounds?.bottom]);
  // It grows in from the point it opens from and shrinks back toward it
  // when it goes (growFrom, motion.css).
  const leaveRef = useLeave("surface", ref);

  useEffect(() => {
    function onDown(e) {
      if (!ref.current || ref.current.contains(e.target)) return;
      if (ignoreRef?.current && ignoreRef.current.contains(e.target)) return;
      for (const el of nested.current) if (el.contains(e.target)) return;
      onClose();
    }
    // A menu opened from this one takes Escape first, and a field in the
    // menu composing text (an input method's candidates) before either.
    function onKey(e) { if (e.key === "Escape" && !nested.current.size && !composing(e)) { e.stopPropagation(); onClose(); } }
    // Capture phase so we see the click before it lands on other handlers,
    // and Escape before a dialog or popover around the menu does: it closes
    // only the menu.
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  return createPortal(
    <MenuScope
      ref={leaveRef}
      {...rest}
      className={`ctxMenu ${className}`}
      style={pos ? { left: pos.left, top: pos.top, minWidth, transformOrigin: growFrom(x, y, pos) } : { left: x, top: y, minWidth, visibility: "hidden" }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <NestCtx.Provider value={nest}>{children}</NestCtx.Provider>
    </MenuScope>,
    document.body,
  );
}

// The element a menu's rows live in, with the flyout state they share: the
// open flyout (SubMenuItem id) and the pointer-intent guard that keeps a
// diagonal move into it from being read as "hovered the row below". The
// ContextMenu is one; a popover menu under a topbar button (the account
// and View menus) renders its panel as one so its rows can open flyouts
// too. It is the rows' one role="menu" (vertical, the role's default
// orientation); a caller names it, and `role="none"` keeps a surface that
// holds something else from claiming to be a menu.
const MenuScope = React.forwardRef(function MenuScope({ role = "menu", children, ...rest }, ref) {
  const [openSub, setOpenSub] = useState(null);
  const aim = useMenuAim();
  // Hovering anywhere in the menu that is NOT the open flyout (or its own
  // trigger) closes it — but only once the cursor stops aiming at it, so the
  // rows the diagonal path crosses don't snatch the hover.
  function onPointerOver(e) {
    if (!openSub) return;
    if (e.target.closest(".ctxSubMenu")) { aim.keep(); return; }
    if (e.target.closest(`[data-submenu="${CSS.escape(openSub)}"]`)) { aim.keep(); return; }
    aim.guard(() => setOpenSub(null));
  }
  return (
    <div ref={ref} role={role} {...rest} onPointerOver={onPointerOver}>
      <MenuCtx.Provider value={{ openSub, setOpenSub, aim, menu: role === "menu" }}>{children}</MenuCtx.Provider>
    </div>
  );
});

// One menu row: optional leading glyph, label, optional trailing node.
// `danger` tints destructive actions; `keys` shows the row's shortcut on the
// right (a chord label, e.g. "F2"). Everything that isn't a row prop is
// forwarded, so callers keep their own title/disabled/onClick. In a menu
// it is a menuitem; a row that shows a check passes its own role with
// aria-checked: menuitemcheckbox for a toggle, menuitemradio for one of a
// set.
function MenuItem({ icon: Icon, children, trailing, keys, danger = false, className = "", ...rest }) {
  const inMenu = useInMenu();
  return (
    <button
      type="button"
      role={inMenu ? "menuitem" : undefined}
      className={`ctxMenuItem ctxMenuItemIconed ${danger ? "danger" : ""} ${className}`}
      {...rest}
    >
      <span className="ctxMenuIcon">{Icon ? <Icon size={14} /> : null}</span>
      <span className="ctxMenuText">{children}</span>
      {trailing ?? (keys ? <span className="ctxMenuKey">{keys}</span> : null)}
    </button>
  );
}

// A row's "⋯": the visible way into the menu its right-click or held finger
// opens (press.js). `open` is that same opener; it gets a press under the
// button, so the menu drops from it. Inside a `.rowMenuHost` the button shows
// on hover where a pointer hovers, and at rest where none does (app.css).
function MenuButton({ open, label = t("Actions"), className = "", ...rest }) {
  return (
    <button type="button" className={`ctlBtn rowMenuBtn ${className}`} aria-label={label} title={label} aria-haspopup="menu"
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        open(pressAt(r.left, r.bottom + 4, e.currentTarget));
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      {...rest}
    >
      <MoreIcon size={16} />
    </button>
  );
}

// A section heading inside a menu (the shared sentence-case label); `id`
// lets the group under it be named by it.
function MenuLabel({ id, children }) {
  return <div className="ctxMenuLabel" id={id}>{children}</div>;
}

// A MenuLabel over the rows it heads, which a group named by it holds, so a
// screen reader says the heading with each of them: a MenuSelect's heading
// and sections, an ActionMenu's `{heading}`, the Copy as ▸ flyout's
// formats and styles.
function MenuGroup({ label, children }) {
  const id = useId();
  return (
    <>
      <MenuLabel id={id}>{label}</MenuLabel>
      <div role="group" aria-labelledby={id}>{children}</div>
    </>
  );
}

// A thin rule between a menu's groups of rows.
function MenuDivider() {
  return <div className="ctxMenuDivider" role="separator" />;
}

// A menu's groups — arrays of rows; falsy rows and empty groups dropped —
// with a MenuDivider between each two, so a group a viewer cannot use
// leaves no doubled rule behind.
function menuGroups(...groups) {
  const kept = groups.map((g) => g.filter(Boolean)).filter((g) => g.length);
  return kept.flatMap((g, i) => (i ? [<MenuDivider key={`divider-${i}`} />, ...g] : g));
}

// A row that opens a nested flyout on hover (or click/Enter/→ for keyboard
// and touch). The panel renders INSIDE the parent menu's DOM — portalling it
// would put it outside the parent's outside-pointerdown test, and the parent
// would dismiss itself before a click on a flyout row could land. `id` just
// has to be unique within its menu. A click opens it and never toggles it
// shut (the hover that led there has opened it already). The panel is a
// menu of its own, named by its row (aria-labelledby), inside the parent
// menu as WAI-ARIA's submenu is; other props go to the trigger row.
function SubMenuItem({ id, icon: Icon, label, title, children, ...rest }) {
  const scope = useContext(MenuCtx) || {};
  const { openSub, setOpenSub, aim } = scope;
  const open = openSub === id;
  const rowId = useId();
  const panelRef = useRef(null);
  const wrapRef = useRef(null);
  const [style, setStyle] = useState({ left: "100%", top: SUB_TOP_NUDGE });

  // Prefer opening right, fall back to left when that would leave the
  // viewport, and over the menu under the row when neither side has room (a
  // phone); slid up so the panel always fits (placement.js flyoutPlace).
  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current, wrap = wrapRef.current;
    if (!panel || !wrap) return;
    setStyle(flyoutPlace(wrap.getBoundingClientRect(), panel.getBoundingClientRect(), { nudge: SUB_TOP_NUDGE }));
  }, [open]);

  // Hand the settled rect to the pointer-intent guard (and take it back when
  // the flyout closes, so nothing is protected that isn't on screen).
  useLayoutEffect(() => {
    if (!open) { aim?.setTarget(null); return undefined; }
    aim?.setTarget(panelRef.current?.getBoundingClientRect() || null);
    return () => aim?.setTarget(null);
  }, [open, style, aim]);

  return (
    <div className="ctxSubWrap" ref={wrapRef}>
      <MenuItem
        id={rowId}
        icon={Icon}
        className={`ctxSubTrigger ${open ? "open" : ""}`}
        data-submenu={id}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerEnter={() => aim?.guard(() => setOpenSub(id))}
        onClick={(e) => { e.stopPropagation(); aim?.keep(); setOpenSub(id); }}
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); setOpenSub(id); } }}
        trailing={<ChevronRightIcon size={14} className="ctxSubChev" />}
        {...rest}
      >
        {label}
      </MenuItem>
      {open ? (
        <div ref={panelRef} className="ctxMenu ctxSubMenu" style={style} role="menu" aria-labelledby={rowId}>
          <MenuCtx.Provider value={{ ...scope, menu: true }}>{children}</MenuCtx.Provider>
        </div>
      ) : null}
    </div>
  );
}

// The menus a toolbar's buttons open, one at a time, each from its own button
// (docs/dev/ui-design.md "Menus and submenus"): the recording player's mode
// and speed menus, the tool strip's More, Tool and Style menus, and the
// selection menu's Style and Convert menus. A menu opens on its button's
// press (press.js triggerPress), not on the click that follows. The press
// takes the button's tooltip away (InkTooltips), and the menu comes in the
// same frame.
// A click with no press behind it (Enter, Space) toggles it too. While the
// recording player is open, Space plays and pauses instead.
// A press on the open menu's own button closes it, because that button is
// the menu's ignoreRef. A press on another button of the toolbar swaps the
// menus: the open menu's outside press queues its close first, so the updater
// sees nothing open. `side` says whether the menus open below their buttons
// or above them (placement.js menuAnchor). Render the menu outside any
// InkTooltips host: React bubbles a portal's events up to the host, which
// would raise a tooltip for every row the pointer crosses.
// Each menu is named by its button: the button takes an id, which the menu's
// aria-labelledby points at.
// Returns `kind` (the open menu's, or null), `trigger(kind)` (the props its
// button spreads: its id, the press, the keyboard's click, aria-haspopup and
// aria-expanded; the button sets no onPointerDown or onClick of its own),
// `menu` (the open menu's ContextMenu props, {x, y, anchorBottom, ignoreRef,
// onClose, aria-labelledby}, the same object until the next toggle; null
// while none is open) and `close()` (stable).
function useMenuTrigger({ side = "below" } = {}) {
  const [open, setOpen] = useState(null);   // {kind, anchor}
  const triggerRef = useRef(null);          // the open menu's button
  const id = useId();                       // `${id}-${kind}`: a button's id
  const close = useCallback(() => setOpen(null), []);
  const menu = useMemo(() => (open ? { ...open.anchor, ignoreRef: triggerRef, onClose: close, "aria-labelledby": `${id}-${open.kind}` } : null),
    [open, close, id]);
  const toggle = (kind, button) => {
    triggerRef.current = button;
    const anchor = menuAnchor(button.getBoundingClientRect(), { side });
    setOpen((cur) => (cur?.kind === kind ? null : { kind, anchor }));
  };
  const trigger = (kind) => ({
    id: `${id}-${kind}`,
    "aria-haspopup": "menu",
    "aria-expanded": open?.kind === kind,
    ...triggerPress((e) => toggle(kind, e.currentTarget)),
  });
  return { kind: open?.kind ?? null, trigger, menu, close };
}

// One dropdown story for every choice control (Codex-style): a pill trigger
// showing the current value, opening a ContextMenu below it. The hook gives
// the trigger props (including its ref — passed to ContextMenu as ignoreRef
// so the trigger's own click toggles) plus the open state; MenuSelect and
// ActionMenu are the two shapes built on it.
// `up` opens the menu above the trigger (y is then the menu's bottom edge),
// `start` lines it up with the trigger's left edge rather than its right
// (a trigger at a bar's start). `block`: a field-wide trigger, whose menu
// opens from its start edge, as a field's list does, and is at least as
// wide as it (`minWidth`), not a fixed width hanging from its far end.
function useDropdown(up = false, start = false, block = false) {
  const [menu, setMenu] = useState(null); // {x (the edge it lines up with), y, flipY (menuAnchor's), minWidth}
  const triggerRef = useRef(null);
  const close = () => setMenu(null);
  const triggerProps = {
    ref: triggerRef,
    onClick: () => {
      if (menu) { close(); return; }
      const r = triggerRef.current.getBoundingClientRect();
      const minWidth = block ? Math.min(r.width, window.innerWidth - 16) : undefined;
      setMenu({ ...menuAnchor(r, { side: up ? "above" : "below" }), x: start || block ? r.left : r.right, minWidth });
    },
  };
  return [menu, close, triggerProps, triggerRef];
}

// The action rows of a dropdown's menu ({icon, label, title, onClick,
// danger, disabled}): ActionMenu's items and MenuSelect's `actions`, each
// closing the menu as it acts. An item that is `{heading}` alone heads the
// rows after it, up to the next one, as a MenuGroup (the share popover's
// Copy as: Formats, Cite keys).
function actionRows(items, close) {
  const out = [];
  let group = null;
  for (const { heading, icon, label: lab, title, onClick, danger, disabled: off } of items) {
    if (heading) {
      group = { heading, rows: [] };
      out.push(group);
      continue;
    }
    const row = (
      <MenuItem key={lab} icon={icon} title={t(title)} danger={danger} disabled={off} onClick={() => { close(); onClick(); }}>
        {t(lab)}
      </MenuItem>
    );
    if (group) group.rows.push(row);
    else out.push(row);
  }
  return out.map((x) => (React.isValidElement(x) ? x
    : <MenuGroup key={`heading:${x.heading}`} label={t(x.heading)}>{x.rows}</MenuGroup>));
}

// A <select> replacement: options are [value, label] pairs; the menu marks
// the current one with a check. `block` stretches the trigger into a field.
// Options are [value, label] or [value, label, Icon] tuples — with an Icon the
// pill and the menu items lead with the glyph (same look as ActionMenu items).
// A fourth element is the row's `trailing` node, after its label as a
// MenuItem's (a hint such as the chat picker's "offline"), and a fifth the
// row's title; such a row stays pickable. The labels, the sections' too, go
// through `t()` unless they are `names` (data: a folder's name, which a
// catalog key of the same spelling would translate).
// `icon` collapses the trigger to that fixed glyph + chevron (no value label) —
// the current choice rides in the tooltip instead. `iconOnly` also removes the
// chevron for especially tight toolbars. `display` replaces the trigger's
// text (the current label by default) and may be a node, for a label that
// carries a glyph of its own. A menu holding more than one choice
// gives the main options a `heading` and lists the others as `sections`,
// [{label, value, onChange, options}], each under its own heading — the
// chat composer's chip with the reasoning effort and the speed. `locked`, a
// sentence, shows the main options' choice and takes none, the sentence
// the title of each row (where a conversation's agent works, once it
// began). `actions` (ActionMenu's items) end the menu, after a rule, as
// plain rows (the composer's folder chip's Add folder…). `up` opens above the trigger, `start` from its left edge;
// a `block` trigger's menu opens from its left edge too, at least as wide as it.
// `disabled` greys the trigger out and keeps the menu shut.
// `ghost` draws the trigger as a `uiBtn ghost` (no frame until hover), for a
// choice inside a line of text. `listbox(at)` opens a surface of the
// caller's own in place of the options, `at` its ContextMenu's placement
// and dismissal ({x, y, anchorRight, anchorBottom, flipY, minWidth,
// onClose, ignoreRef}): a list the options can't be (the task model menu's search
// over every connection's models), under the same trigger; `popup` names
// what it is for the trigger's aria-haspopup ("listbox", or "dialog" for a
// panel of several controls: the chat's model chip).
function MenuSelect({ value, onChange, options, label, block, icon: TriggerIcon, iconOnly = false,
  display, heading, sections = [], actions = [], locked = "", names = false, up = false, start = false, disabled = false,
  ghost = false, listbox = null, popup = "listbox" }) {
  const [menu, close, triggerProps, triggerRef] = useDropdown(up, start, !!block);
  const fromStart = start || !!block;
  const id = useId(); // the trigger's: it names the menu
  const say = names ? String : t;
  const current = options.find(([v]) => v === value) || options[0];
  const CurrentIcon = current?.[2];
  const title = TriggerIcon ? `${say(current?.[1])} — ${label}` : label;
  // `off` a locked row's {title}.
  const choice = ([val, lab, OptIcon, trailing, tip], selected, pick, off = null, words = t) => (
    <button key={val} role="menuitemradio" aria-checked={selected} className="ctxMenuItem ctxMenuItemIconed"
      title={off?.title || tip || undefined} disabled={!!off} onClick={() => { close(); pick(val); }}>
      {OptIcon ? <span className="ctxMenuIcon"><OptIcon size={14} /></span> : null}
      <span className="ctxMenuText">{words(lab)}</span>
      {trailing ?? null}
      {selected ? <CheckIcon size={14} className="ctxMenuCheck" /> : null}
    </button>
  );
  // A menu holding more than one choice keeps each one's radios in a group
  // named by its heading (MenuGroup), so each has its own checked row.
  const mainRows = () => options.map((option) => choice(option, option[0] === value, onChange,
    locked ? { title: locked } : null, say));
  // A menu longer than it can show opens on the choice: the first checked
  // row in its middle (a style far down its class).
  const opened = !!menu && !listbox;
  useEffect(() => {
    if (!opened) return undefined;
    const frame = requestAnimationFrame(() => {
      const list = document.querySelector(`.ctxMenu[aria-labelledby="${CSS.escape(id)}"]`);
      const row = list?.querySelector('[aria-checked="true"]');
      if (!row || list.scrollHeight <= list.clientHeight) return;
      let top = 0;
      for (let el = row; el && el !== list; el = el.offsetParent) top += el.offsetTop;
      list.scrollTop = top - (list.clientHeight - row.offsetHeight) / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [opened]);
  return (
    <>
      <button type="button" id={id} aria-haspopup={listbox ? popup : "menu"} aria-expanded={!!menu}
        className={`uiBtn sm uiSelectBtn ${block ? "block" : ""} ${ghost ? "ghost" : ""} ${TriggerIcon && iconOnly ? "iconSq" : ""}`}
        aria-label={title} title={title} disabled={disabled} {...triggerProps}>
        {TriggerIcon ? (
          <TriggerIcon size={16} />
        ) : (
          <>
            {CurrentIcon ? <CurrentIcon size={14} /> : null}
            <span className="uiSelectLabel">{display ?? say(current?.[1])}</span>
          </>
        )}
        {!iconOnly ? <ChevronDownIcon size={14} className="uiSelectChev" /> : null}
      </button>
      {menu && listbox ? listbox({ x: menu.x, y: menu.y, anchorRight: !fromStart, anchorBottom: up, flipY: menu.flipY, minWidth: menu.minWidth, onClose: close, ignoreRef: triggerRef })
        : menu ? (
        <ContextMenu x={menu.x} y={menu.y} anchorRight={!fromStart} anchorBottom={up} minWidth={menu.minWidth} onClose={close} ignoreRef={triggerRef}
          className="uiSelectMenu" aria-labelledby={id}>
          {heading ? <MenuGroup label={heading}>{mainRows()}</MenuGroup> : mainRows()}
          {sections.map((section) => (
            <MenuGroup key={section.label} label={section.label}>
              {section.options.map((option) => choice(option, option[0] === section.value, section.onChange, null, say))}
            </MenuGroup>
          ))}
          {actions.length ? <MenuDivider /> : null}
          {actionRows(actions, close)}
        </ContextMenu>
      ) : null}
    </>
  );
}

// A button that opens a small action menu (the Users rows' Export / Import,
// a clone row's "more"). items: [{icon, label, title, onClick, danger?,
// disabled?}], a {heading} among them labelling the rows after it;
// `iconOnly` makes the trigger a square icon button whose label is its
// tooltip.
function ActionMenu({ label, icon: Icon, items, disabled, iconOnly = false }) {
  const [menu, close, triggerProps, triggerRef] = useDropdown();
  const id = useId(); // the trigger's: it names the menu
  return (
    <>
      <button type="button" id={id} aria-haspopup="menu" aria-expanded={!!menu}
        className={`uiBtn sm uiSelectBtn ${iconOnly ? "iconSq" : ""}`} disabled={disabled}
        aria-label={t(label)} title={iconOnly ? t(label) : undefined} {...triggerProps}>
        {Icon ? <Icon size={iconOnly ? 16 : 14} /> : null}{iconOnly ? null : t(label)}
        {iconOnly ? null : <ChevronDownIcon size={14} className="uiSelectChev" />}
      </button>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} anchorRight onClose={close} ignoreRef={triggerRef} aria-labelledby={id}>
          {actionRows(items, close)}
        </ContextMenu>
      ) : null}
    </>
  );
}

export { ContextMenu, useMenuTrigger, MenuScope, MenuItem, MenuButton, MenuLabel, MenuGroup, MenuDivider, menuGroups, SubMenuItem, MenuSelect, ActionMenu, useInMenu };
