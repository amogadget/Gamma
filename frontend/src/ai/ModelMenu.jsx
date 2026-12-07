// The one model menu (docs/dev/ai.md "The model menu"): a search box over
// every connection's models, a group per connection under its logo, named
// with how it is paid for. A row shows the model, what it can't do ("no
// tools", for the handwriting task "can't convert to text"), whether it
// sees pictures, its context window and, on a connection paid per token,
// its price. The chat's (the chip's All models…) lists the chat models
// first (the account's favorites: the list the chip offers), and a row's
// star adds it to them or takes it off; a task's menu starts with "Use
// chat model", the translation task's ends with the translation services,
// and a pick that is no longer offered stands at the top, marked
// unavailable; Settings' Chat row opens it as a checklist of the chat
// models. What it lists is modelMenu.js menuGroups.
//
// The focus stays in the search box: the arrow keys move through the
// rows, Enter picks, Escape closes (ContextMenu), and an input method's
// Enter is its own; opened by a finger it takes no focus, so no on-screen
// keyboard covers the list. The list is a listbox inside a ContextMenu, its
// options drawn as menu rows. ModelMenuList is the open menu, for a caller that
// opens it from a control of its own (the chat's model chip);
// TaskModelMenu is a task's, a MenuSelect that opens it (Settings → AI →
// Models, Language & translation's Translate with). ModelFacts is a row's
// facts, the connect dialog's model checklist's and the chat models' rows'
// too.
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ContextMenu, MenuItem, MenuLabel, MenuSelect } from "../shared/ui/Menus";
import { CheckIcon, EyeIcon, SearchIcon, StarIcon } from "../shared/ui/Icons";
import { composing } from "../shared/lib/hotkeys.js";
import { touchTyping } from "../shared/lib/pointer.js";
import { t } from "../shared/i18n/i18n.js";
import { billingLabel } from "../chat/tokenUsage.js";
import { followed, modelName } from "./aiModels.js";
import { menuGroups, modelFacts, pickableRows } from "./modelMenu.js";
import { ProviderLogo } from "./ProviderLogo.jsx";
import "./modelMenu.css";

// A model's facts (modelMenu.js modelFacts): tags for what it can't do, an
// eye for pictures, then its context window and price, and after them
// `children` (a row's own marks).
export function ModelFacts({ model, task = "", children }) {
  return (
    <span className="modelMenuFacts">
      {modelFacts(model, { task }).map((fact) => {
        if (fact.kind === "vision") {
          return <span key="vision" className="modelMenuFact" data-fact="vision" title={fact.title} role="img" aria-label={fact.title}><EyeIcon size={14} /></span>;
        }
        const tag = fact.kind === "tools" || fact.kind === "ink";
        return <span key={fact.kind} className={tag ? "uiTag warn modelMenuTag" : "modelMenuFact"} data-fact={fact.kind} title={fact.title}>{fact.text}</span>;
      })}
      {children}
    </span>
  );
}

const NONE_MISSING = {};
const NONE = [];

// `models` the registry's, `favorites` the chat models (none: no group of
// them), `missing` the names of the ids no longer offered
// (/api/ai/models'), `value` the pick shown checked, `onPick(id)`,
// `onToggleFavorite(id)` (none: no stars), `follow` the "Use chat model
// (X)" row's words (a task's menu), `engines` the translation services,
// `task` the task ("ink" marks the models that see no pictures), `label`
// the list's name; the rest is the ContextMenu's placement and dismissal.
// With `onToggle(id)` the menu is a checklist (Settings' chat models):
// each row ticked while `checked` holds its id, a press ticking it or not
// with the menu left open; `value` (the default) stays ticked and inert.
export function ModelMenuList({ x, y, anchorRight = false, anchorBottom = false, flipY, onClose, ignoreRef,
  models, favorites = NONE, missing = NONE_MISSING, value = "", onPick, onToggleFavorite = null, follow = "", engines = NONE, task = "", label,
  checked = NONE, onToggle = null }) {
  const id = useId();
  const listRef = useRef(null);
  const [query, setQuery] = useState("");
  const groups = useMemo(() => menuGroups(models, { favorites, query, value, follow: !!follow, engines, missing }),
    [models, favorites, query, value, follow, engines, missing]);
  const ticked = useMemo(() => new Set(checked), [checked]);
  const rows = useMemo(() => pickableRows(groups), [groups]);
  const [active, setActive] = useState(() => Math.max(0, rows.findIndex((r) => r.id === value)));
  useEffect(() => { if (query) setActive(0); }, [query]);
  const activeKey = rows[active]?.key || "";
  // An option's element id, by its place among the groups' rows.
  const places = useMemo(() => new Map(groups.flatMap((g) => g.rows.map((r) => `${g.key}|${r.id}`)).map((key, i) => [key, i])), [groups]);
  const optionId = (key) => `${id}-o${places.get(key)}`;
  useEffect(() => {
    if (activeKey) document.getElementById(optionId(activeKey))?.scrollIntoView({ block: "nearest" });
  }, [activeKey]);
  // The list keeps the height it opened with while the search narrows it,
  // so a menu that opens upward does not move under the pointer.
  const [minHeight, setMinHeight] = useState(0);
  useLayoutEffect(() => { if (listRef.current) setMinHeight(listRef.current.offsetHeight); }, []);
  const pick = (row) => {
    if (!row || row.unavailable) return;
    if (onToggle) {
      if (row.id !== value) onToggle(row.id);
      return;
    }
    onClose();
    if (row.id !== value) onPick(row.id);
  };
  const onKeyDown = (e) => {
    if (composing(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(rows[active]);
    }
  };
  const heading = (group) => {
    if (group.key === "favorites") return t("Chat models");
    if (group.key === "engines") return t("Translation services");
    if (!group.key.startsWith("connection:")) return null;
    const billing = billingLabel(group.billing);
    return <>
      <ProviderLogo service={group.service} size={14} />
      <span className="modelMenuGroupName">{group.label}</span>
      {billing ? <span className="uiTag modelMenuBilling">{billing}</span> : null}
    </>;
  };
  const row = (group, r) => {
    const key = `${group.key}|${r.id}`;
    const locked = !!onToggle && r.id === value;
    const selected = onToggle ? locked || ticked.has(r.id) : r.id === value && !r.unavailable;
    const name = r.id === "" ? follow : r.label;
    // Where a row stands outside its connection's group, it names the connection.
    const where = r.model && group.key === "favorites" ? r.model.provider_name
      : r.unavailable && !r.engine ? missing?.[r.id]?.connection || t("a removed connection") : "";
    const starrable = !onToggle && onToggleFavorite && !r.engine && r.id !== "" && (r.model || r.favorite);
    return (
      <div key={key} className="modelMenuRow">
        <MenuItem id={optionId(key)} role="option" aria-selected={key === activeKey} aria-checked={onToggle ? selected : undefined}
          aria-disabled={r.unavailable || locked || undefined}
          tabIndex={-1} disabled={r.unavailable || locked} className={`modelMenuOption${key === activeKey ? " active" : ""}`}
          title={r.unavailable ? t("{model} is no longer offered", { model: name })
            : locked ? t("New chats start with {model}: make another the default to take it off", { model: name }) : undefined}
          onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}
          trailing={r.unavailable ? <span className="modelMenuFacts"><span className="uiTag warn modelMenuTag">{t("unavailable")}</span></span>
            : <ModelFacts model={r.model} task={task}>{selected ? <CheckIcon size={14} className="ctxMenuCheck" /> : null}</ModelFacts>}>
          <span className="modelMenuName">{name}</span>
          {where ? <span className="modelMenuWhere">{where}</span> : null}
        </MenuItem>
        {starrable ? (
          <button type="button" className={`ctlBtn modelMenuStar${r.favorite ? " on" : ""}`} tabIndex={-1} aria-pressed={r.favorite}
            aria-label={r.favorite ? t("Remove {model} from the chat models", { model: name }) : t("Add {model} to the chat models", { model: name })}
            title={r.favorite ? t("Remove from the chat models") : t("Add to the chat models")}
            onMouseDown={(e) => e.preventDefault()} onClick={() => onToggleFavorite(r.id)}>
            <StarIcon size={14} filled={r.favorite} />
          </button>
        ) : null}
      </div>
    );
  };
  return (
    <ContextMenu x={x} y={y} anchorRight={anchorRight} anchorBottom={anchorBottom} flipY={flipY} onClose={onClose}
      ignoreRef={ignoreRef} className="modelMenu" role="none">
      <label className="modelMenuSearch">
        <SearchIcon size={14} />
        <input className="aiKeyInput" type="text" role="combobox" aria-expanded="true" aria-controls={id}
          aria-autocomplete="list" aria-activedescendant={activeKey ? optionId(activeKey) : undefined}
          aria-label={t("Search models")} placeholder={t("Search models…")} spellCheck={false} autoComplete="off" autoFocus={!touchTyping()}
          value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
      </label>
      <div ref={listRef} id={id} role="listbox" aria-label={label || t("Models")} aria-multiselectable={onToggle ? true : undefined}
        className="modelMenuList"
        style={minHeight ? { minHeight } : undefined}>
        {groups.map((group) => {
          const head = heading(group);
          return (
            <div key={group.key} role="group" aria-labelledby={head ? `${id}-h-${group.key}` : undefined}
              aria-label={head ? undefined : group.key === "missing" ? t("Picked") : undefined}>
              {head ? <MenuLabel id={`${id}-h-${group.key}`}>{head}</MenuLabel> : null}
              {group.rows.map((r) => row(group, r))}
            </div>
          );
        })}
        {!groups.length ? <div className="modelMenuEmpty">{query ? t("No model matches “{query}”.", { query }) : t("No models yet")}</div> : null}
      </div>
    </ContextMenu>
  );
}

// A task's model menu, every task's but the chat's (whose models are a
// list: settings/ChatModels.jsx): `role` of the account's models (`ai`,
// useAiModels), a MenuSelect opening ModelMenuList under it. The trigger
// names the model the task resolves to, or says Choose… while its pick is
// no longer offered (its Settings row is then red: aiModels.js taskRow);
// the menu checks the pick, with the row for no pick first, "Use chat
// model (X)" (translation's names the free service, "Default: X", when
// that is what it falls to) and, for translation, the services last.
export function TaskModelMenu({ role, ai, label }) {
  const info = ai.aiInfo;
  const r = ai.roles[role] || { pick: "", model: "", state: "follows" };
  const engines = role === "translate" ? info?.translate_engines || NONE : NONE;
  const target = followed(info, role);
  const follow = engines.some((e) => e.id === target) ? t("Default: {name}", { name: modelName(info, target) })
    : t("Use chat model ({model})", { model: target ? modelName(info, target) : t("none") });
  return (
    <MenuSelect label={label} options={[]} disabled={!ai.canWrite}
      display={r.state === "missing" ? t("Choose…") : modelName(info, r.model) || t("None")}
      listbox={(at) => (
        <ModelMenuList {...at} label={label} models={ai.models} missing={info?.missing}
          value={r.pick} onPick={(id) => ai.setRole(role, id)} follow={follow} engines={engines} task={role} />
      )} />
  );
}

