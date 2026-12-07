// A choice of one among many (docs/dev/settings.md "Settings primitives"):
// a MenuSelect trigger, in a row's control slot or as a block field, whose
// menu lists the options under their group headings, each with its glyph,
// its name, a muted detail at the end ("31 · Nov 26") and a status (a
// spinner while work holds it, an amber or a red dot), and, past
// `searchAt` options, a search box at its top that narrows them as one
// types. Workspaces in Backups, accounts, connections.
//
// It is a MenuSelect opening its own listbox (`listbox(at)`, as the task
// model menu does, ai/ModelMenu.jsx), so it opens, places itself and
// closes as every menu in the app: a field-wide (`block`) one from the
// field's start edge, at least the field's width. The keys: ↑↓ walk the options (round),
// Home and End go to the ends, Enter picks, Escape closes; with the search
// box the focus stays in it (an input method's Enter is its own), opened
// by a finger it takes none, so no on-screen keyboard covers the list.
// A pick by the keys gives the focus back to the trigger.
import React from "react";
import { t } from "../shared/i18n/i18n.js";
import { composing } from "../shared/lib/hotkeys.js";
import { touchTyping } from "../shared/lib/pointer.js";
import { CheckIcon } from "../shared/ui/Icons";
import { ContextMenu, MenuItem, MenuLabel, MenuSelect } from "../shared/ui/Menus";
import { stepIndex } from "../shared/ui/listKeys.js";
import { filterOptions, groupOptions, queryWords } from "./listFilter.js";
import { FilterField, Marked } from "./ScrollBox.jsx";
import "./searchSelect.css";

// A status beside an option: "busy" a spinner, "warn" an amber dot,
// "danger" a red one; `title` says why (its tooltip and its name).
function StatusMark({ status, title = "" }) {
  if (!status) return null;
  const words = title || (status === "busy" ? t("Working…") : "");
  const named = words ? { role: "img", "aria-label": words, title: words } : { "aria-hidden": "true" };
  if (status === "busy") return <span className="transferSpin inline searchSelectSpin" {...named} />;
  return <span className="searchSelectDot" data-tone={status === "danger" ? "danger" : "warn"} {...named} />;
}

// The trigger's face: the chosen option's name, its detail (cut first) and
// its status.
function Face({ option }) {
  return (
    <span className="searchSelectFace">
      <span className="searchSelectName">{option.label}</span>
      {option.detail ? <span className="searchSelectDetail">{option.detail}</span> : null}
      <StatusMark status={option.status} title={option.statusTitle} />
    </span>
  );
}

function SearchSelectMenu({ x, y, anchorRight, anchorBottom, flipY, minWidth, onClose, ignoreRef, label, value, onPick,
  options, groups, searchAt, placeholder, empty }) {
  const id = React.useId();
  const listRef = React.useRef(null);
  const [query, setQuery] = React.useState("");
  const searching = options.length > searchAt;
  const shown = React.useMemo(() => groupOptions(filterOptions(options, query), groups), [options, query, groups]);
  const words = queryWords(query);
  const pickable = shown.flatMap((group) => group.options).filter((o) => !o.disabled);
  const [active, setActive] = React.useState(() => Math.max(0, pickable.findIndex((o) => o.value === value)));
  React.useEffect(() => { if (query) setActive(0); }, [query]);
  const activeOption = pickable[Math.min(active, pickable.length - 1)] || null;
  // An option's element id by its place among all the options, so it
  // stays as a search narrows them.
  const optionId = (option) => `${id}-o${options.indexOf(option)}`;
  React.useEffect(() => {
    if (activeOption) document.getElementById(optionId(activeOption))?.scrollIntoView({ block: "nearest" });
  }, [activeOption?.value]);
  // The list keeps the height it opened with while the search narrows it,
  // so a menu that opens upward does not move under the pointer.
  const [minHeight, setMinHeight] = React.useState(0);
  React.useLayoutEffect(() => {
    if (listRef.current) setMinHeight(listRef.current.offsetHeight);
    if (!searching) listRef.current?.focus({ preventScroll: true });
  }, []);
  // Closed from inside (Enter, Escape, a pick by the keys), the focus goes
  // back to the trigger; a press elsewhere takes it where it lands.
  const close = () => {
    const inside = listRef.current?.closest(".ctxMenu")?.contains(document.activeElement);
    onClose();
    if (inside) ignoreRef?.current?.focus({ preventScroll: true });
  };
  const pick = (option) => {
    if (!option || option.disabled) return;
    close();
    if (option.value !== value) onPick(option.value);
  };
  const onKeyDown = (event) => {
    if (composing(event)) return;
    const inField = event.target.tagName === "INPUT";
    if (event.key === "Enter" || (!inField && event.key === " ")) {
      event.preventDefault();
      pick(activeOption);
      return;
    }
    if (inField && (event.key === "Home" || event.key === "End")) return; // the caret's
    const next = stepIndex(event.key, active, pickable.length, { wrap: true, page: 8 });
    if (next == null) return;
    event.preventDefault();
    setActive(next);
  };
  const row = (option) => {
    const at = pickable.indexOf(option);
    const isActive = option === activeOption;
    return (
      <MenuItem key={String(option.value)} id={optionId(option)} role="option" aria-selected={isActive}
        aria-disabled={option.disabled || undefined} tabIndex={-1} disabled={option.disabled} icon={option.icon}
        title={option.title || undefined} className={`searchSelectOption${isActive ? " active" : ""}`}
        onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}
        onPointerMove={() => { if (at >= 0 && at !== active) setActive(at); }}
        trailing={(
          <span className="searchSelectTrail">
            {option.detail ? <span className="searchSelectDetail">{option.detail}</span> : null}
            <StatusMark status={option.status} title={option.statusTitle} />
            <span className="searchSelectCheck">{option.value === value ? <CheckIcon size={14} /> : null}</span>
          </span>
        )}>
        <Marked text={option.label} words={words} />
      </MenuItem>
    );
  };
  return (
    <ContextMenu x={x} y={y} anchorRight={anchorRight} anchorBottom={anchorBottom} flipY={flipY} minWidth={minWidth} onClose={close}
      ignoreRef={ignoreRef} className="searchSelectMenu" role="none">
      {searching ? (
        <div className="searchSelectHead">
          <FilterField value={query} onChange={setQuery} label={placeholder || t("Search…")} className="searchSelectSearch"
            role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list"
            aria-activedescendant={activeOption ? optionId(activeOption) : undefined}
            autoFocus={!touchTyping()} onKeyDown={onKeyDown} />
        </div>
      ) : null}
      <div ref={listRef} id={id} role="listbox" aria-label={label} className="searchSelectList"
        tabIndex={searching ? undefined : -1} onKeyDown={searching ? undefined : onKeyDown}
        aria-activedescendant={!searching && activeOption ? optionId(activeOption) : undefined}
        style={minHeight ? { minHeight } : undefined}>
        {shown.map((group, n) => (
          <div key={group.key || "-"} role="group" aria-labelledby={group.label ? `${id}-h${n}` : undefined}>
            {group.label ? <MenuLabel id={`${id}-h${n}`}>{group.label}</MenuLabel> : null}
            {group.options.map(row)}
          </div>
        ))}
        {!shown.length ? (
          <div className="searchSelectEmpty">
            {query.trim() ? t("Nothing matches “{query}”.", { query: query.trim() }) : empty || t("Nothing to choose from yet.")}
          </div>
        ) : null}
      </div>
    </ContextMenu>
  );
}

// `options` [{value, label, icon, detail, status ("busy" | "warn" |
// "danger"), statusTitle, group, keywords, title, disabled}] — labels are
// the caller's words (translated, or data such as a workspace's name);
// `groups` the headings' order (others follow as they come); `searchAt`
// how many options it takes for the search box (8); `placeholder` its
// words ("Search workspaces…"); `empty` what the menu says with no
// options; `block` (the default) a field-wide trigger; `label` names the
// trigger and the list; `display` the trigger's words with no option
// chosen. `up`, `start`, `ghost`, `disabled` are MenuSelect's.
export function SearchSelect({ label, value, onChange, options, groups = [], searchAt = 8, placeholder = "", empty = "",
  display = "", block = true, up = false, start = false, ghost = false, disabled = false }) {
  const current = options.find((o) => o.value === value) || null;
  return (
    <MenuSelect label={label} names block={block} up={up} start={start} ghost={ghost} disabled={disabled}
      options={current ? [[current.value, current.label, current.icon]] : []}
      display={current ? <Face option={current} /> : display || t("Choose…")}
      listbox={(at) => (
        <SearchSelectMenu {...at} label={label} value={value} onPick={onChange} options={options} groups={groups}
          searchAt={searchAt} placeholder={placeholder} empty={empty} />
      )} />
  );
}
