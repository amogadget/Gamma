// A list that can grow, bounded (docs/dev/settings.md "Settings
// primitives"): ScrollBox scrolls on its own inside a box of a fixed
// largest height once it holds more than a few lines, its top edge fading
// and its bottom edge shadowed where there is more to see, with an
// optional head over it (a filter, a toolbar) and a foot under it (a count,
// a legend) that stay put while it scrolls. Straight in a section's card it
// is the card's own list, without a frame of its own. FilterField is the search box
// a list puts in its head; Marked draws a text with the typed words
// marked; useScrollEdges (shared/ui/scrollEdges.js) is the fades' reader.
// Its own module (and stylesheet) so it ships with the lazy Settings
// chunk, not the startup one SettingsKit.jsx is in.
import React from "react";
import { t } from "../shared/i18n/i18n.js";
import { composing } from "../shared/lib/hotkeys.js";
import { SearchIcon, XIcon } from "../shared/ui/Icons";
import { useScrollEdges } from "../shared/ui/scrollEdges.js";
import { markParts } from "./listFilter.js";
import "./scrollBox.css";

// The edges' reader (data-more), shared with PaneIndex and Segmented.
export { useScrollEdges };

// A length as the box's props take it: a number is px at 100 % interface
// size, a string any CSS length.
const boxLength = (v) => (typeof v === "number" ? `calc(${v}px * var(--ui-scale, 1))` : v);

// The foot's count: "12 of 50" while a filter hides some, else `label`
// (the whole list's own words, "50 styles"), a polite live region so a
// filter's result is heard.
function ScrollCount({ shown, total, label = "" }) {
  return (
    <span className="scrollBoxCount" role="status">
      {shown < total ? t("{shown} of {total}", { shown, total }) : label}
    </span>
  );
}

// `maxHeight` (default min(420 px, 55 % of the window)) or a fixed
// `height` (a log, whose box should not jump as lines come and go); a box
// of `boundAt` (8) lines or fewer is not bounded at all, so a short list
// whose rows wrap on a phone is never a scroller inside the pane's —
// `rows` says how many it holds (by default `count.shown`, else its
// children); `head` and `foot` nodes; `count` {shown, total, label} in the
// foot, none for an empty list (its Empty line says it); `fade` "both", "end" (a list with sticky heads of its own, whose
// top edge they draw: only the bottom's shadow) or "none"; `focusable`
// makes the scroller a named, focusable region (`label`), for one that
// holds text but no control, so the keyboard can scroll it. `bodyRef`
// reaches the scroller. Its content is a card's list of rows (`setRows`,
// settings.css): a `Row` or a `PersonRow` in it looks as in a card, on the
// card's lines; `density="compact"` makes them a compact list's (one line
// each, --layout-row-compact high: shortcuts, styles, pickers).
export function ScrollBox({ label, head, foot, count, rows, boundAt = 8, maxHeight, height, fade = "both", focusable = false,
  density, className = "", bodyRef = null, children }) {
  const own = React.useRef(null);
  const ref = bodyRef || own;
  useScrollEdges(ref);
  const style = {
    ...(maxHeight != null ? { "--scroll-max": boxLength(maxHeight) } : {}),
    ...(height != null ? { "--scroll-h": boxLength(height) } : {}),
  };
  const lines = rows ?? count?.shown ?? React.Children.toArray(children).length;
  const counted = count?.total > 0 ? count : null;
  const bounded = height != null ? " fixed" : lines > boundAt ? "" : " unbounded";
  return (
    <div className={`scrollBox${bounded} ${className}`.trim()} style={style}>
      {head ? <div className="scrollBoxHead">{head}</div> : null}
      <div ref={ref} className="scrollBoxBody" data-fade={fade}
        {...(focusable ? { tabIndex: 0, role: "region", "aria-label": label } : {})}>
        <div className={`scrollBoxContent setRows${density === "compact" ? " compact" : ""}`}>{children}</div>
      </div>
      <div className="scrollBoxEdge" aria-hidden="true" />
      {foot || counted ? (
        <div className="scrollBoxFoot">
          {counted ? <ScrollCount {...counted} /> : null}
          {foot ? <span className="scrollBoxFootEnd">{foot}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

// The search box a list puts in its head: a magnifier, the field (the
// aiKeyInput look and focus), and a × once something is typed. Escape
// clears what is typed first (and only then reaches the dialog); a
// caller's onKeyDown comes after (↓ into the list). `label` names it and
// is its placeholder unless one is given.
export function FilterField({ value, onChange, label, placeholder, className = "", inputRef = null, onKeyDown, ...rest }) {
  const own = React.useRef(null);
  const ref = inputRef || own;
  return (
    <span className={`setFilter ${className}`.trim()}>
      <SearchIcon size={14} className="setFilterIcon" aria-hidden="true" />
      <input ref={ref} className="aiKeyInput" type="search" aria-label={label} placeholder={placeholder ?? label}
        spellCheck={false} autoComplete="off" autoCapitalize="none" autoCorrect="off" {...rest} value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value && !composing(event)) {
            event.preventDefault();
            event.stopPropagation();
            onChange("");
            return;
          }
          onKeyDown?.(event);
        }} />
      {value ? (
        <button type="button" className="uiClose uiCloseSm setFilterClear" aria-label={t("Clear filter")} title={t("Clear")}
          onMouseDown={(event) => event.preventDefault()} onClick={() => { onChange(""); ref.current?.focus(); }}>
          <XIcon size={14} />
        </button>
      ) : null}
    </span>
  );
}

// `text` with `words` (listFilter.js queryWords) marked as the settings
// search marks its results; the plain text when nothing is found, so what
// a test or a copy reads is the text itself either way.
export function Marked({ text, words }) {
  const parts = markParts(text, words);
  if (parts.length === 1 && !parts[0].mark) return parts[0].text;
  return parts.map((part) => (part.mark
    ? <mark key={part.at} className="settingsSearchMark">{part.text}</mark>
    : <React.Fragment key={part.at}>{part.text}</React.Fragment>));
}
