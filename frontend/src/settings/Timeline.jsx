// A history as a git log draws it (docs/dev/settings.md "Settings
// primitives", docs/dev/ui-design.md "One control set, everywhere"): one
// vertical rail through a column of dots, a dot per item toned by what it
// is, newest first, under sticky month or day heads, one compact line per
// item, in a bounded ScrollBox. Saved snapshots, a server's backups, a
// connection's changes.
//
// The lines are a listbox: one of them is in the tab order (the selected
// one, else the one the keys were last on, else the first); ↑↓ move the
// selection, Home and End go to the ends, PageUp and PageDown a boxful,
// and the selected line is scrolled into the box's view, nearest edge.
// Items come in rising and leave as a row (ListMotion), still under
// reduced motion; nothing is shown only on hover. TimelineDetail puts the
// selected item's detail beside the list where the pane is wide and
// unfolds it under its line where it is narrow. timelineGroups.js holds
// the pure part (the groupers, the day column, the order of the rows).
import React from "react";
import { t } from "../shared/i18n/i18n.js";
import ListMotion from "../shared/ui/ListMotion.jsx";
import { Collapse } from "../shared/ui/MotionWidgets";
import { stepIndex } from "../shared/ui/listKeys.js";
import { ScrollBox } from "./ScrollBox.jsx";
import { timelineRows } from "./timelineGroups.js";
import "./timeline.css";

// What TimelineDetail hands the Timeline inside it: {inline, detail, id,
// label, listed} (`inline` the detail unfolds under the selected line;
// `listed(any)` tells it whether there is an item to pick), null outside
// one.
const DetailContext = React.createContext(null);

const TONES = new Set(["accent", "filled", "hollow", "ok", "warn", "danger", "muted", "pending"]);

// A dot of the rail. `tone`: "accent" filled with the accent (the newest,
// a manual snapshot), "filled" a neutral fill, "hollow" an accent ring (an
// automatic one), "ok", "warn" an amber diamond (before a restore),
// "danger" a red ring (damaged), "muted" a dashed ring (kept elsewhere
// only), "pending" a turning ring (under way). `title` says what it means:
// its tooltip, and words a screen reader reads with the line.
export function TimelineDot({ tone = "filled", title = "" }) {
  return (
    <span className="tlDot" data-tone={TONES.has(tone) ? tone : "filled"} title={title || undefined}>
      {title ? <span className="srOnly">{title}</span> : null}
    </span>
  );
}

// The parts of a line, for renderLine to return so every timeline reads
// alike: the time (tabular), the title (cut first), a hint after it,
// small glyphs (`marks`), and `meta` (a size) at the end.
export function TimelineLine({ time, title, hint, marks, meta }) {
  return (
    <>
      {time ? <span className="tlTime">{time}</span> : null}
      <span className="tlTitle">{title}</span>
      {hint ? <span className="tlHint">{hint}</span> : null}
      {marks ? <span className="tlMarks">{marks}</span> : null}
      {meta ? <span className="tlMeta">{meta}</span> : null}
    </>
  );
}

// The dots' meanings on one line, for the foot: [[tone, words], …].
export function TimelineLegend({ items }) {
  return (
    <span className="tlLegend">
      {items.map(([tone, words]) => (
        <span key={tone} className="tlLegendItem"><TimelineDot tone={tone} />{words}</span>
      ))}
    </span>
  );
}

// Scrolls the box, and only the box, so `el` shows, by the nearest edge
// and past what its scroll margins keep clear (the sticky heads).
function revealIn(box, el) {
  if (!box || !el) return;
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  const k = box.offsetHeight ? b.height / box.offsetHeight : 1; // window px per box px
  const style = getComputedStyle(el);
  const above = r.top - (parseFloat(style.scrollMarginTop) || 0) * k - b.top;
  const below = r.bottom + (parseFloat(style.scrollMarginBottom) || 0) * k - b.bottom;
  if (above < 0) box.scrollTop += above / k;
  else if (below > 0) box.scrollTop += Math.min(above, below) / k;
}

// `items` newest first; `keyOf(item)` its key; `groupOf(item)` → {key,
// label} its head (timelineGroups.js byMonth, byDay; none: no heads);
// `dayOf(item)` the day column's words, shown where the day changes
// (dayColumn; none: no column); `dot(item)` → {tone, title};
// `renderLine(item, {selected})` the line's content (TimelineLine);
// `selected` the selected key and `onSelect(key)` (none: a list to read,
// whose keys move only the focus); `onLineKeyDown(event, item)` a key on a
// line before the timeline's own (Delete, Enter; preventDefault takes it);
// `label` the listbox's name; `empty` what shows with no items (one line:
// no count, no legend, and no detail panel beside it); `pending` a node on
// a turning dot at the top (a backup under way); `head`, `foot`, `count`,
// `maxHeight` the ScrollBox's (a timeline of a few lines is as tall as
// they are); `scope` and `still` ListMotion's (a scope per list: another
// workspace's snapshots arrive at once).
export function Timeline({ items, keyOf, groupOf = null, dayOf = null, dot = null, renderLine, selected = null, onSelect = null,
  onLineKeyDown = null, label, empty = null, pending = null, head = null, foot = null, count = null, maxHeight,
  scope, still = false, className = "" }) {
  const detail = React.useContext(DetailContext);
  const inline = detail?.inline ? detail : null;
  const id = React.useId();
  const boxRef = React.useRef(null);
  const listRef = React.useRef(null);
  const [cursor, setCursor] = React.useState(null);
  const groups = timelineRows(items, { keyOf, groupOf, dayOf });
  const lines = groups.flatMap((group) => group.rows);
  const keys = lines.map((row) => row.key);
  const chosen = selected != null && keys.includes(String(selected)) ? String(selected) : null;
  const current = chosen ?? (keys.includes(cursor) ? cursor : keys[0] ?? null);
  // A detail folding under the line it was open on keeps what it showed.
  const shown = React.useRef(new Map());
  if (inline && chosen != null && inline.detail) shown.current.set(chosen, inline.detail);
  for (const key of shown.current.keys()) if (!keys.includes(key)) shown.current.delete(key);

  const listed = detail?.listed;
  const any = items.length > 0;
  React.useLayoutEffect(() => { listed?.(any); }, [listed, any]);

  // A detail unfolded under its line widens the box's bound by its own
  // height as it opens and folds (the ScrollBox's --scroll-extra), so the
  // box keeps as many lines in view beside it as without it: a phone's
  // box would otherwise leave room for two.
  const unfolds = !!inline;
  React.useLayoutEffect(() => {
    const box = boxRef.current, list = listRef.current;
    if (!unfolds || !box || !list) return undefined;
    const read = () => {
      let room = 0;
      for (const fold of list.querySelectorAll(".tlItem > .collapse")) room += fold.offsetHeight;
      if (room) box.style.setProperty("--scroll-extra", `${room}px`);
      else box.style.removeProperty("--scroll-extra");
    };
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(list);
    return () => {
      sizes.disconnect();
      box.style.removeProperty("--scroll-extra");
    };
  }, [unfolds, any]);

  const lineOf = (key) => listRef.current?.querySelector(`[data-key="${CSS.escape(key)}"]`) || null;
  // The line in the tab order is the one with the focus once the keys
  // moved it, and shows in the box.
  React.useLayoutEffect(() => {
    const el = current != null ? lineOf(current) : null;
    if (!el) return;
    const focus = document.activeElement;
    if (focus !== el && focus?.getAttribute("role") === "option" && listRef.current.contains(focus)) el.focus({ preventScroll: true });
    revealIn(boxRef.current, el);
  }, [current]);

  const choose = (key) => {
    setCursor(key);
    // a narrow pane's line folds its detail up again when picked again
    if (key === chosen) { if (inline) onSelect?.(null); return; }
    onSelect?.(key);
  };
  const onKeyDown = (event) => {
    const line = event.target;
    if (line.getAttribute?.("role") !== "option" || !line.dataset.key) return; // a key in an unfolded detail is its own
    const row = lines.find((r) => r.key === line.dataset.key);
    if (onLineKeyDown && row) {
      onLineKeyDown(event, row.item);
      if (event.defaultPrevented) return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (row && row.key !== chosen) choose(row.key);
      return;
    }
    const box = boxRef.current;
    const page = Math.max(1, Math.floor((box?.clientHeight || 0) / (line.offsetHeight || 1)) - 1);
    const next = stepIndex(event.key, keys.indexOf(line.dataset.key), keys.length, { page });
    if (next == null) return;
    event.preventDefault();
    setCursor(keys[next]);
    if (onSelect && keys[next] !== chosen) onSelect(keys[next]);
  };

  const heads = groups.some((group) => group.label);
  // the rail runs from the first dot to the last
  const motionKeys = [];
  if (pending) motionKeys.push("pending");
  for (const group of groups) {
    if (group.label) motionKeys.push(`head:${group.key}`);
    for (const row of group.rows) motionKeys.push(row.key);
  }
  if (!items.length && empty) motionKeys.push("empty");
  const firstKey = keys[0], lastKey = keys[keys.length - 1];

  const renderRow = (row) => {
    const isSelected = row.key === chosen;
    const tone = dot ? dot(row.item) || {} : {};
    const rail = [!pending && row.key === firstKey ? "railStart" : "", row.key === lastKey ? "railEnd" : ""].filter(Boolean).join(" ");
    return (
      <div key={row.key} className={`tlItem ${rail}`.trim()} data-motion-key={row.key}>
        <div role="option" className={`tlLine${isSelected ? " selected" : ""}`} data-key={row.key}
          aria-selected={isSelected} tabIndex={row.key === current ? 0 : -1}
          aria-controls={detail && isSelected ? detail.id : undefined}
          onClick={() => choose(row.key)}>
          <span className="tlDay" aria-hidden={row.day ? undefined : "true"}>{row.day}</span>
          <span className="tlDotCell"><TimelineDot tone={tone.tone} title={tone.title} /></span>
          <span className="tlBody">
            {!row.day && row.dayText ? <span className="srOnly">{row.dayText}</span> : null}
            {renderLine(row.item, { selected: isSelected })}
          </span>
        </div>
        {inline ? (
          <Collapse open={isSelected}>
            <div className="tlInline" id={isSelected ? inline.id : undefined} role="region" aria-label={inline.label}>
              {isSelected ? inline.detail : shown.current.get(row.key)}
            </div>
          </Collapse>
        ) : null}
      </div>
    );
  };

  return (
    <ScrollBox className={`timeline${dayOf ? "" : " noDay"}${heads ? " grouped" : ""} ${className}`.trim()}
      bodyRef={boxRef} maxHeight={maxHeight} head={head} foot={any ? foot : null} count={any ? count : null}
      rows={lines.length + (pending ? 1 : 0)} fade={heads ? "end" : "both"}>
      <ListMotion keys={motionKeys} scope={scope} still={still} enter="rise" leave="row" strip={["data-key"]}>
        {pending ? (
          <div className={`tlItem tlPending${keys.length ? "" : " railEnd"} railStart`} data-motion-key="pending">
            <div className="tlLine">
              <span className="tlDay" aria-hidden="true" />
              <span className="tlDotCell"><TimelineDot tone="pending" title={t("In progress")} /></span>
              <span className="tlBody">{pending}</span>
            </div>
          </div>
        ) : null}
        {items.length ? (
          <div ref={listRef} role="listbox" className={`tlList${onSelect ? "" : " readOnly"}`} aria-label={label} onKeyDown={onKeyDown}>
            {groups.map((group, n) => (group.label ? (
              <div key={group.key} role="group" className="tlGroup" aria-labelledby={`${id}-g${n}`}>
                <div id={`${id}-g${n}`} className={`tlHead${n || pending ? " rail" : ""}`} data-motion-key={`head:${group.key}`}>
                  {group.label}
                </div>
                {group.rows.map(renderRow)}
              </div>
            ) : <React.Fragment key={group.key || "-"}>{group.rows.map(renderRow)}</React.Fragment>))}
          </div>
        ) : empty ? <div className="tlEmpty" data-motion-key="empty">{empty}</div> : null}
      </ListMotion>
    </ScrollBox>
  );
}

// The selected item's detail, laid out by the room there is: beside the
// timeline (`children`) in a panel when the pane is at least `wideAt` px
// wide (at 100 % interface size), else unfolded under the selected line
// (Collapse), where the line's Tab leads into it. `detail` the selected
// item's (TimelinePanel), `detailKey` its key (the panel's content comes
// into focus when it changes), `label` the region's name, `empty` what
// the panel says with nothing selected. A timeline with no item has no
// panel: the list takes the width.
export function TimelineDetail({ detail = null, detailKey, label, empty = null, wideAt = 640, className = "", children }) {
  const ref = React.useRef(null);
  const id = React.useId();
  const [wide, setWide] = React.useState(null); // null until measured
  React.useLayoutEffect(() => {
    const el = ref.current;
    const measure = () => {
      const scale = parseFloat(getComputedStyle(el).getPropertyValue("--ui-scale")) || 1;
      setWide(el.clientWidth >= wideAt * scale);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [wideAt]);
  const inline = wide === false;
  const [any, setAny] = React.useState(true); // the timeline inside has an item (it says so as it lays out)
  const value = React.useMemo(() => ({ inline, detail, id, label, listed: setAny }), [inline, detail, id, label]);
  const beside = wide && any;
  // the detail shown first is plain; another item's comes into focus
  const firstKey = React.useRef(detailKey);
  const swapped = React.useRef(false);
  if (detailKey !== firstKey.current) swapped.current = true;
  return (
    <div ref={ref} className={`tlLayout${beside ? " wide" : ""} ${className}`.trim()}>
      <div className="tlLayoutList"><DetailContext.Provider value={value}>{children}</DetailContext.Provider></div>
      {beside ? (
        <div className="tlPanel" id={id} role="region" aria-label={label}>
          {detail ? <div key={detailKey} className={`tlPanelIn${swapped.current ? " swap" : ""}`}>{detail}</div>
            : empty ? <div className="tlPanelEmpty">{empty}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

// A detail's body, alike in the panel and unfolded: a title with one line
// under it, the facts as the kit's key–value list (.setFacts: [[label,
// value], …], falsy ones left out), anything else, then the actions on a row.
export function TimelinePanel({ title, hint, facts = [], actions = null, children }) {
  const kept = facts.filter(Boolean);
  return (
    <div className="tlPanelBody">
      {title ? (
        <div className="tlPanelHead">
          <span className="tlPanelTitle">{title}</span>
          {hint ? <span className="settingDesc">{hint}</span> : null}
        </div>
      ) : null}
      {kept.length ? (
        <dl className="setFacts tlFacts">
          {kept.map(([term, value]) => (
            <React.Fragment key={term}><dt>{term}</dt><dd>{value}</dd></React.Fragment>
          ))}
        </dl>
      ) : null}
      {children}
      {actions ? <div className="tlPanelActions">{actions}</div> : null}
    </div>
  );
}
