// The layout grid, measured in the browser (docs/dev/ui-design.md "Grid and
// alignment"): where a surface's section labels, cards, rows, icons, text,
// controls and tiles stand against the lines its tokens draw, returned as a
// list of violations rather than as geometry. Settings is the first surface
// built on it (scenarios/settings.mjs "every pane keeps the layout grid");
// any surface made of the kit's classes can be probed the same way.
//
//   const result = await probeGrid(page, ".settingsPane", { exceptions });
//   // { violations: [{line, where, what, got, want, off, rect}], counts, matched, missing, frames }
//   formatViolation(v)   // `Colors › row "Text highlights": icon starts at 21, S1 is 16 (+5)`
//   await gridShot(page, "pane.png", options)   // the surface whole, its lines drawn over it
//
// The lines are read from each card's computed style (--layout-inset,
// --layout-text, --layout-text-media, --layout-label-line, --layout-label-gap,
// --layout-section-gap, --layout-head-gap, --layout-row*, --layout-gutter,
// --layout-block-pad), never from literals, so an Interface size or a token
// changed in tokens.css needs no edit here. Every distance is taken from the
// card's border box (S = inline start, E = inline end; RTL flips them), in
// screen px, with a tolerance of 0.5 px × --ui-scale. A token the card does
// not have is one violation per pane; the measuring goes on with the
// standard's value at 100 % (GRID_TOKENS) times --ui-scale.
//
// What it measures, per frame (a card `.setGroup`, a list with its own frame
// `.scrollBox` outside a card, a card of rows of its own `.setRows`, a
// widget's own card (a tile editor's `.tileCard`), a card that is one media row
// `.acctProfile`):
// - the section header before it (`.setSection.card`): its height is the label
//   line, it stands on the column's lines (its label starts on S0, the card's
//   edge, its last action ends on E0), the card follows it at the label gap;
// - every direct row (through ListMotion, a list's content, an accordion,
//   `.setSubRows`): its icon's svg on S1, its text on S2 (S1 without an
//   icon), its control ending on E1 (a control wrapped under the text also
//   starts on the text line), its hairline (::before) from the text line, and
//   its height at least its density's minimum (--layout-row; nested
//   --layout-row-nested; `compact` rows --layout-row-compact). A nested row is
//   a row whose S1 is its parent's S2, recursively. A media row (ROW_KINDS
//   `media`, or a row matching `media`: a setting row in a media card,
//   MEDIA_ROWS) has its mark on S1 and its text on S2m (--layout-text-media);
//   a row leading with another mark (a status dot) has it in the icon slot.
//   The rows of one card take one leading kind: their text all on S2 or all
//   on S2m. A frameless control (a ghost link) is measured by what it
//   draws, its padding given to the gutter;
// - anything else in a card: a note's or caption's first character on S1;
//   a block running to the card's edges, its first leaf (an svg, an image, a
//   control, a filter field) on S1; any other block (a preview, a gallery: a
//   media block) the inset all round; each that is not full-bleed ending on
//   E1. A list in a card runs to the card's edges, and its head and foot
//   start on S1 and end on E1 (each edge measured where something stands at
//   it; a foot's actions laid out from its end, at E1 only); an Empty reads
//   as a row (glyph on S1, words on S2);
// - data lines (DATA_LINES: a timeline's, a log's, a table's): first leaf on S1 (an empty
//   first column, its box), at least
//   --layout-row-data high;
// - inside a widget's card (TRAYS, FORMS): a tray's head (a tile editor's
//   zone's) on the tray's own S1; an inspector form's head words where a media row's are, each row's
//   label on the form's start and its control a --layout-form-label column
//   and a gutter after it (unless the narrow form stacks them);
// - tiles (`.setStats`): the gutter between them both ways, each tile's content
//   on its own S1, --layout-block-pad from its top, its corner mark there too.
// And in the surface's flow: every card, tile row, list, PaneIndex, two-column
// widget (`.setSplit`, its columns' cards measured as frames) and widget
// frame spans S0–E0 (the root's content box), free text starts on S0, the
// pane head's icon is on S0, a PaneIndex's first chip's box is on S0, and
// the rhythm: head → first block --layout-head-gap (a sticky pane top that
// holds the head, Keyboard's bar, is the head), a card or tiles → the
// next header --layout-section-gap.
//
// `exceptions`: [{selector, reason}]. An element matching one (or inside one)
// is not measured, but for its own outer box; `matched[i]` counts what each
// matched, so a caller can fail an exception that matches nothing (a stale
// one). `only`: the line tags to check (["S1", "overflow"] for a phone's
// pass); `sameInset`: the inset must be the standard's (a narrow pane keeps
// it). `media`: a selector of setting rows that lead with a mark instead of an
// icon (MEDIA_ROWS by default). Elements failing checkVisibility, inside [inert], a leaving copy, a
// SubDialog or a report overlay are left out.

// GRID-FINAL §2 at 100 %, in px: the fallback for a missing token, and what
// `sameInset` holds the inset to.
export const GRID_TOKENS = {
  "--layout-inset": 16, "--layout-icon": 20, "--layout-media": 32, "--layout-gutter": 12,
  "--layout-text": 48, "--layout-text-media": 60, "--layout-label-line": 32, "--layout-label-gap": 4,
  "--layout-section-gap": 24, "--layout-head-gap": 16, "--layout-row": 52, "--layout-row-nested": 44,
  "--layout-row-compact": 40, "--layout-row-data": 28, "--layout-block-pad": 12, "--layout-form-label": 160,
};

// The rows a frame holds, first match wins: the leading mark, the text and
// the end (default: the last child that is neither). `glyph`: the lead is an
// icon slot, measured by its svg. `media`: a media row (S2m).
export const ROW_KINDS = [
  { row: ".aiProvRow", lead: ":scope > .aiProvAvatar", text: ":scope > .aiProvMeta", end: ":scope > .aiProvActions", media: true },
  { row: ".aiConnCard", lead: ":scope > .aiConnLogo", text: ":scope > .aiConnBody", end: ":scope > .aiConnActions", media: true },
  { row: ".aiUsagePlan", lead: ":scope > .aiUsagePlanLogo", text: ":scope > .aiUsagePlanBody", media: true },
  { row: ".acctProfile", lead: ":scope > .acctAvatar", text: ":scope > .acctProfileText", end: ":scope > .acctManage", media: true },
  { row: ".setRow", lead: ":scope > .setIcon", glyph: true, text: ":scope > .settingText" },
  { row: ".setAccHead", lead: ":scope > .setIcon", glyph: true, text: ":scope > .setAccText" },
];
// Compact one-line list rows (shortcuts, pickers, one-line lists): --layout-row-compact.
export const COMPACT_ROWS = ".setRow.compact, .compact > .setRow, .keyCard .setRow";
// Data lines inside a block: --layout-row-data, first leaf on S1 (a
// timeline's, a log's, a table's row: Maintenance's papers).
export const DATA_LINES = ".tlLine, .sysLogRow, .metaStatRow, .aiUsageRow, .storageItem";
// Setting rows that take the media lead: those of a media card (Section
// density="media"), among its connections or people.
// Frames inside a widget's card with an inset of their own: a tray (a
// tile editor's zone, settings/TileEditor.jsx: a bar's, the highlighters'),
// its head on the tray's own S1.
export const TRAYS = { frame: ".tileZone", head: ".tileZoneHead" };
// Inspector forms (a tile editor's form of the selected tile: a
// highlighter's editor), measured from the form's own box, which stands on
// its column's S1: the head's words on S2m, each row's label at the start,
// its control after the label column and a gutter.
export const FORMS = { form: ".tileForm", title: ".hlName", row: ".tileFormRow", label: ":scope > .tileFormLabel" };
export const MEDIA_ROWS = ".setGroup.media > .setRow, .setGroup.media > .listMotion > .setRow";

// The measuring itself, in the page: self-contained (Playwright sends its source).
function gridMeasure(cfg) {
  const root = document.querySelector(cfg.root);
  if (!root) return { error: `nothing matches ${cfg.root}` };
  const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
  const tol = 0.5 * scale;
  const round = (n) => Math.round(n * 10) / 10;
  const violations = [];
  const counts = { headers: 0, frames: 0, rows: 0, nested: 0, media: 0, icons: 0, texts: 0, controls: 0, hairlines: 0,
    blocks: 0, lists: 0, empties: 0, tiles: 0, dataLines: 0, trays: 0, forms: 0, flow: 0 };
  const missing = new Set();
  const overlay = [];
  const ROWS = cfg.rowKinds.map((k) => k.row).join(", ");
  const LEAF = "svg, img, canvas, video, input, select, textarea, button, [role=button], [role=switch], .switch, .uiTag, kbd, .setFilter";
  // a control that draws no frame: measured by its glyph or its words
  const FRAMELESS = ".uiBtn.ghost, .crumbBtn";
  const TEXT = "p, .settingsPaneHint, .setCaption, .settingDesc, .setFootnote";
  // left out inside the surface (the surface itself may be in a dialog's overlay)
  const OUT = "[inert], [data-leaving], .reportOverlay, .subDialog, .srOnly";
  const out = (el) => {
    for (let n = el; n && n !== root; n = n.parentElement) if (n.matches(OUT)) return true;
    return !!root.closest("[inert]");
  };

  const shown = (el) => {
    if (!el?.isConnected || out(el)) return false;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const kids = (el) => [...el.children].filter(shown);

  // exceptions: what each matches, and the elements they hold out
  const excepted = new Set();
  const matched = cfg.exceptions.map((ex) => {
    let n = 0;
    try {
      for (const el of root.querySelectorAll(ex.selector)) if (shown(el)) { n++; excepted.add(el); }
    } catch {
      violations.push({ line: "exception", where: ex.selector, what: "is not a valid selector", got: 0, want: 0, off: 0, rect: null });
    }
    return n;
  });
  const held = (el, self = true) => {
    for (let n = self ? el : el.parentElement; n && n !== root.parentElement; n = n.parentElement) if (excepted.has(n)) return true;
    return false;
  };

  // a token as screen px on `host` (a zoomed control's tokens are its own,
  // zoomed with it): typed OM for a calc() of px, the layout for anything else
  const tokens = new Map();
  const token = (host, name) => {
    const raw = getComputedStyle(host).getPropertyValue(name).trim();
    const zoom = host.currentCSSZoom || 1;
    if (!raw) { missing.add(name); return cfg.fallbacks[name] * scale; }
    const key = `${raw}|${zoom}`;
    if (tokens.has(key)) return tokens.get(key);
    let px = NaN;
    try { px = CSSNumericValue.parse(raw).to("px").value * zoom; } catch {}
    if (!Number.isFinite(px)) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;height:0;padding:0;border:0;margin:0;width:${raw}`;
      host.appendChild(probe);
      px = probe.getBoundingClientRect().width;
      probe.remove();
    }
    tokens.set(key, px);
    return px;
  };
  const linesOf = (host) => {
    const L = (name) => token(host, `--layout-${name}`);
    const inset = L("inset"), text = L("text");
    return { inset, text, media: L("text-media"), step: text - inset, gutter: L("gutter"), labelLine: L("label-line"),
      labelGap: L("label-gap"), sectionGap: L("section-gap"), headGap: L("head-gap"), row: L("row"), rowNested: L("row-nested"),
      rowCompact: L("row-compact"), rowData: L("row-data"), blockPad: L("block-pad"), formLabel: L("form-label") };
  };

  // offsets from a box's inline start and end (RTL flips them)
  const edges = (r, el) => {
    const flip = getComputedStyle(el).direction === "rtl";
    return {
      s: (x) => (flip ? r.right - x.right : x.left - r.left),
      e: (x) => (flip ? x.left - r.left : r.right - x.right),
    };
  };
  const rootRect = root.getBoundingClientRect(), rootStyle = getComputedStyle(root), rootZoom = root.currentCSSZoom || 1;
  const colLeft = rootRect.left + (root.clientLeft + parseFloat(rootStyle.paddingLeft)) * rootZoom;
  const colRight = rootRect.left + (root.clientLeft + root.clientWidth - parseFloat(rootStyle.paddingRight)) * rootZoom;
  const column = { left: colLeft, right: colRight, top: rootRect.top, bottom: rootRect.bottom };
  const col = edges(column, root);

  const nameOf = (el) => {
    const setting = el.getAttribute?.("data-setting");
    if (setting) return `"${setting}"`;
    const label = el.querySelector?.(".settingLabel, .aiProvName, .aiConnName, .setAccName, .setStatLabel, .setEmptyText");
    const words = (label || el).textContent.trim().replace(/\s+/g, " ").slice(0, 40);
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : el.tagName.toLowerCase();
    return words ? `${cls} "${words}"` : cls;
  };
  // `at`: the element it is about, or the box of a gap ({x, y, w, h});
  // `anchor`: the top of what is being checked, for the report's reading order
  let anchor = -Infinity;
  const anchorAt = (el) => { anchor = el.getBoundingClientRect().top; };
  const check = (line, where, what, got, want, at, { atLeast = false } = {}) => {
    if (cfg.only && !cfg.only.includes(line)) return true;
    const off = got - want;
    if (atLeast ? got >= want - tol : Math.abs(off) <= tol) return true;
    const rect = at instanceof Element ? box(at) : at || null;
    violations.push({ line, where, what, got: round(got), want: round(want), off: round(off), atLeast, rect, order: anchor, seq: violations.length });
    return false;
  };
  const gapBox = (x, w, top, bottom) => ({ x, y: Math.min(top, bottom), w, h: Math.max(1, Math.abs(bottom - top)) });

  // the first and last thing drawn inside an element: a text's first and
  // last line (each the union of its pieces: a line of mixed directions is
  // drawn in several), or a leaf element's box
  const lineOf = (rects, pick) => {
    const on = rects.filter((r) => Math.abs(r.top - pick.top) < Math.max(2, pick.height / 2));
    const left = Math.min(...on.map((r) => r.left)), right = Math.max(...on.map((r) => r.right));
    return { left, right, top: pick.top, bottom: pick.bottom, width: right - left, height: pick.height };
  };
  const leaves = (el) => {
    const out = [];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === Node.TEXT_NODE) {
          const from = c.data.search(/\S/);
          if (from < 0 || !c.parentElement || !shown(c.parentElement)) continue;
          const range = document.createRange();
          range.setStart(c, from);
          range.setEnd(c, c.data.trimEnd().length);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0);
          if (rects.length) out.push({ el: c.parentElement, first: lineOf(rects, rects[0]), last: lineOf(rects, rects[rects.length - 1]) });
        } else if (c.nodeType === Node.ELEMENT_NODE && shown(c)) {
          if (c.matches(LEAF)) { const r = c.getBoundingClientRect(); out.push({ el: c, first: r, last: r }); } else walk(c);
        }
      }
    };
    walk(el);
    return out;
  };
  // the scrollbar a list's scroller takes from the end of its rows
  const scrollbar = (el, frame) => {
    const body = el.parentElement?.closest(".scrollBoxBody");
    if (!body || !frame.contains(body)) return 0;
    const cs = getComputedStyle(body);
    return (body.offsetWidth - body.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)) * (body.currentCSSZoom || 1);
  };

  // frames: a card, a list framed on its own, a card of rows of its own, a
  // widget's own card, a card that is itself one media row
  const CARDS = ".setGroup, .tileCard";
  const isFrame = (el) => el.matches(`${CARDS}, .acctProfile`)
    || (el.matches(".scrollBox") && !el.parentElement.matches(".setGroup"))
    || (el.matches(".setRows") && !el.parentElement.closest(".setGroup, .scrollBox"));
  const frameOf = (el) => {
    for (let n = el.parentElement; n && n !== root; n = n.parentElement) if (isFrame(n)) return n;
    return null;
  };
  const TRANSPARENT = ".listMotion, .setSubRows, .scrollBox, .scrollBoxBody, .scrollBoxContent, .setRows, .setAccList, .setAcc, .collapse, .collapseBody";
  const depthIn = (row, frame) => {
    let depth = 0;
    for (let n = row.parentElement; n && n !== frame; n = n.parentElement) {
      if (!n.matches(TRANSPARENT)) return -1;
      if (n.matches(".setSubRows")) depth++;
    }
    return depth;
  };
  const headerOf = (frame) => {
    let p = frame.previousElementSibling;
    while (p && !shown(p)) p = p.previousElementSibling;
    return p?.matches(".setSection.card") ? p : null;
  };
  // a card's name: its section's (the header before it or before the widget
  // it is in), or the label of the group it is in
  const titleOf = (frame) => {
    for (let n = frame; n && n !== root; n = n.parentElement) {
      const head = headerOf(n);
      if (head) return head.dataset.setting || nameOf(head);
    }
    const group = frame.closest("[aria-labelledby]");
    const label = group && root.contains(group) && document.getElementById(group.getAttribute("aria-labelledby").split(" ")[0]);
    return label ? label.textContent.trim().replace(/\s+/g, " ").slice(0, 40) : `(${nameOf(frame).split(" ")[0]})`;
  };

  const frames = [...root.querySelectorAll(`${CARDS}, .acctProfile, .scrollBox, .setRows`)].filter((f) => isFrame(f) && shown(f) && !held(f, false));
  for (const frame of frames) {
    counts.frames++;
    const r = frame.getBoundingClientRect();
    const at = edges(r, frame);
    const L = linesOf(frame);
    const title = titleOf(frame);
    const inside = held(frame);
    anchorAt(frame);
    if (cfg.sameInset) check("S1", title, "the card's inset (--layout-inset)", L.inset, cfg.fallbacks["--layout-inset"] * scale, frame);
    overlay.push({ rect: box(frame), flip: getComputedStyle(frame).direction === "rtl", s1: L.inset, s2: L.text, s2m: L.media, e1: L.inset,
      head: headerOf(frame) ? box(headerOf(frame)) : null });
    if (inside) continue;
    const endLine = (el) => L.inset + scrollbar(el, frame);

    // rows (a card that is itself a row: that one)
    const leads = new Set();
    for (const row of frame.matches(ROWS) ? [frame] : frame.querySelectorAll(ROWS)) {
      if (row !== frame && (!shown(row) || held(row) || frameOf(row) !== frame || row.parentElement.closest(ROWS))) continue;
      const depth = row === frame ? 0 : depthIn(row, frame);
      if (depth < 0) continue;
      // a media row leads with its mark; a row leading with anything else
      // (a status dot, a step number) has it in the icon slot
      const kind = cfg.rowKinds.find((k) => row.matches(k.row));
      let lead = row.querySelector(kind.lead);
      if (lead && !shown(lead)) lead = null;
      const media = !!(kind.media && lead) || !!(cfg.media && row.matches(cfg.media));
      const text = row.querySelector(kind.text) || (media ? kids(row)[1] : null);
      if (!lead || (media && !kind.media)) {
        const first = kids(row)[0];
        lead = first && first !== text ? first : null;
      }
      const where = `${title} › ${depth ? "nested " : ""}${media ? "media row" : "row"} ${nameOf(row)}`;
      const mark = lead && kind.glyph && !media ? lead.querySelector("svg") || lead : lead;
      const rest = kids(row).filter((c) => c !== lead && c !== text);
      let end = kind.end ? row.querySelector(kind.end) : rest[rest.length - 1];
      if (end && (!shown(end) || !leaves(end).length)) end = null;
      const s1 = L.inset + depth * L.step;
      const textAt = !lead ? s1 : (media ? L.media : L.text) + depth * L.step;
      if (lead && !depth) leads.add(media ? "S2m" : "S2");
      const tag = (base) => (depth ? "nested" : base);
      counts.rows++;
      anchorAt(row);
      if (depth) counts.nested++;
      if (media) counts.media++;
      if (mark) { counts.icons++; check(tag("S1"), where, media ? "mark starts" : "icon starts", at.s(mark.getBoundingClientRect()), s1, mark); }
      if (text) {
        counts.texts++;
        check(tag(!lead ? "S1" : media ? "S2m" : "S2"), where, "text starts", at.s(text.getBoundingClientRect()), textAt, text);
      }
      if (end) {
        counts.controls++;
        const er = end.getBoundingClientRect();
        // a frameless control's ends are what it draws
        const drawn = end.matches(FRAMELESS) ? leaves(end) : [];
        const ends = drawn.length ? { s: at.s(drawn[0].first), e: at.e(drawn[drawn.length - 1].last) } : { s: at.s(er), e: at.e(er) };
        check("E1", where, "control ends", ends.e, endLine(row), end);
        const tr = text?.getBoundingClientRect();
        if (tr && er.top >= tr.bottom - tol && !end.matches(".switch")) check(tag("S2"), where, "wrapped control starts", ends.s, textAt, end);
      }
      // the hairline above it, a ::before that takes no room
      const before = getComputedStyle(row, "::before");
      if (!["none", "normal"].includes(before.content) && before.position === "absolute" && parseFloat(before.height) <= 2) {
        const zoom = row.currentCSSZoom || 1;
        const rr = row.getBoundingClientRect();
        const flip = getComputedStyle(row).direction === "rtl";
        const startX = flip ? rr.right - (row.clientLeft + parseFloat(before.right)) * zoom : rr.left + (row.clientLeft + parseFloat(before.left)) * zoom;
        counts.hairlines++;
        const rule = gapBox(Math.min(startX, flip ? rr.left : rr.right), Math.abs((flip ? rr.left : rr.right) - startX), rr.top, rr.top + 1);
        const firstNested = row.parentElement.matches(".setSubRows") && kids(row.parentElement)[0] === row;
        if (firstNested) check("hairline", where, "a hairline between a row and its first nested row", 1, 0, rule);
        else check("hairline", where, "hairline starts", flip ? r.right - startX : startX - r.left, textAt, rule);
      }
      const min = depth ? L.rowNested : row.matches(cfg.compact) ? L.rowCompact : L.row;
      check("height", where, `height (${depth ? "nested" : row.matches(cfg.compact) ? "compact" : "setting"} row minimum)`,
        row.getBoundingClientRect().height, min, row, { atLeast: true });
    }
    // one leading kind a card: a setting row among media rows takes their lead
    if (leads.size > 1) {
      anchorAt(frame);
      check("S2", title, "rows on two text lines, S2 and S2m (a setting row among media rows takes their lead: density=\"media\")", L.text, L.media, frame);
    }

    // a list straight in a card runs to its edges; a list's head and foot
    for (const list of [frame, ...kids(frame).filter((c) => c.matches(".scrollBox"))]) {
      if (!list.matches(".scrollBox") || held(list)) continue;
      counts.lists++;
      anchorAt(list);
      const lr = list.getBoundingClientRect();
      if (list !== frame) {
        const bl = parseFloat(getComputedStyle(frame).borderInlineStartWidth) * (frame.currentCSSZoom || 1);
        const be = parseFloat(getComputedStyle(frame).borderInlineEndWidth) * (frame.currentCSSZoom || 1);
        check("S0", `${title} › list ${nameOf(list)}`, "list starts (a list in a card runs to its edges)", at.s(lr), bl, list);
        check("E0", `${title} › list ${nameOf(list)}`, "list ends (a list in a card runs to its edges)", at.e(lr), be, list);
      }
      for (const part of kids(list).filter((c) => c.matches(".scrollBoxHead, .scrollBoxFoot"))) {
        anchorAt(part);
        const ls = leaves(part);
        if (!ls.length) continue;
        // each edge by what stands at it (a head of one action at its end
        // has nothing at its start)
        const where = `${title} › ${part.classList.contains("scrollBoxHead") ? "list head" : "list foot"}`;
        const first = ls[0], last = ls[ls.length - 1];
        // a group laid out from the end (a foot's actions after its count) keeps only its end
        const fromEnd = first.el.closest(".scrollBoxFootEnd:not(:first-child)");
        if (!fromEnd && at.s(first.first) < r.width / 2) check("S1", where, "first thing starts", at.s(first.first), L.inset, first.el);
        if (at.e(last.last) < r.width / 2) check("E1", where, "last thing ends", at.e(last.last), L.inset, last.el);
      }
    }

    // an Empty reads as a row
    for (const empty of frame.querySelectorAll(".setEmpty")) {
      if (!shown(empty) || held(empty) || frameOf(empty) !== frame || depthIn(empty, frame) < 0) continue;
      counts.empties++;
      anchorAt(empty);
      const where = `${title} › empty ${nameOf(empty)}`;
      const glyph = kids(empty).find((c) => c.matches("svg"));
      const words = empty.querySelector(":scope > .setEmptyText");
      const action = empty.querySelector(":scope > .setEmptyAction");
      if (glyph) check("S1", where, "glyph starts", at.s(glyph.getBoundingClientRect()), L.inset, glyph);
      if (words) check(glyph ? "S2" : "S1", where, "words start", at.s(words.getBoundingClientRect()), glyph ? L.text : L.inset, words);
      if (action && shown(action)) check("E1", where, "action ends", at.e(action.getBoundingClientRect()), L.inset, action);
    }

    // anything else in a card: a note's first character on S1 and its box
    // to E1; a block running to the card's edges, its first leaf on S1; any
    // other (a preview, a gallery: a media block) the inset all round
    if (frame.matches(CARDS)) {
      const fs = getComputedStyle(frame), zoom = frame.currentCSSZoom || 1;
      const bs = parseFloat(fs.borderInlineStartWidth) * zoom, be = parseFloat(fs.borderInlineEndWidth) * zoom;
      // a Collapse that unfolds rows (Reading's Custom) is looked through: its rows are measured as rows
      const through = (c) => (c.matches(".listMotion") ? kids(c)
        : c.matches(".collapse") && c.querySelector(ROWS) ? kids(c.querySelector(":scope > .collapseBody") || c) : [c]);
      for (const block of kids(frame).flatMap(through)) {
        if (held(block) || block.matches(`${ROWS}, .setSubRows, .scrollBox, .setEmpty, .setAccList`)) continue;
        counts.blocks++;
        anchorAt(block);
        const where = `${title} › ${nameOf(block)}`;
        const br = block.getBoundingClientRect();
        const bleed = Math.abs(at.s(br) - bs) <= tol && Math.abs(at.e(br) - be) <= tol;
        const ls = leaves(block);
        if (block.matches(".setSubCaption")) {
          // a sub-group's caption in a card stands over its rows' words, on S2
          if (ls.length) check("S2", where, "caption starts (a sub-group's caption is on its rows' text line)", at.s(ls[0].first), L.text, ls[0].el);
        } else if (block.matches(TEXT) || bleed) {
          if (ls.length) check("S1", where, bleed ? "first leaf starts (the block runs to the card's edges)" : "first character starts", at.s(ls[0].first), L.inset, ls[0].el);
        } else check("S1", where, "box starts (a media block takes the inset all round)", at.s(br), L.inset, block);
        if (!bleed) check("E1", where, "box ends", at.e(br), L.inset, block);
      }

      // inside a widget's card: a tray on its own inset, an inspector form on its own box
      for (const tray of frame.querySelectorAll(cfg.trays.frame)) {
        const head = tray.querySelector(cfg.trays.head);
        if (!shown(tray) || held(tray) || !head || !shown(head)) continue;
        const hl = leaves(head);
        if (!hl.length) continue;
        counts.trays++;
        anchorAt(tray);
        const tat = edges(tray.getBoundingClientRect(), tray);
        check("S1", `${title} › tray ${nameOf(head)}`, "head starts (a tray's head is on the tray's own S1)", tat.s(hl[0].first), linesOf(tray).inset, hl[0].el);
      }
      for (const form of frame.querySelectorAll(cfg.forms.form)) {
        if (!shown(form) || held(form)) continue;
        counts.forms++;
        anchorAt(form);
        const fat = edges(form.getBoundingClientRect(), form);
        for (const head of form.querySelectorAll(cfg.forms.title)) {
          if (!shown(head)) continue;
          const first = head.matches(LEAF) ? head.getBoundingClientRect() : leaves(head)[0]?.first;
          if (first) check("S2m", `${title} › form ${nameOf(head)}`, "head starts (an inspector's head reads as a media row)", fat.s(first), L.media - L.inset, head);
        }
        for (const row of form.querySelectorAll(cfg.forms.row)) {
          const label = row.querySelector(cfg.forms.label);
          const ll = shown(row) && label && shown(label) ? leaves(label) : [];
          if (!ll.length) continue;
          const where = `${title} › form row ${nameOf(label)}`;
          check("S1", where, "label starts (at the form's start)", fat.s(ll[0].first), 0, ll[0].el);
          const control = kids(row).find((c) => c !== label);
          const cr = control?.getBoundingClientRect();
          if (cr && cr.top < ll[0].first.bottom - tol) check("form", where, "control starts (the label column and a gutter after the form's start)", fat.s(cr), L.formLabel + L.gutter, control);
        }
      }
    }
  }

  // data lines: a timeline's, a log's
  for (const line of root.querySelectorAll(cfg.dataLines)) {
    if (!shown(line) || held(line)) continue;
    const frame = frameOf(line);
    if (!frame) continue;
    counts.dataLines++;
    anchorAt(line);
    const L = linesOf(frame);
    const at = edges(frame.getBoundingClientRect(), frame);
    const where = `${titleOf(frame)} › line ${nameOf(line)}`;
    // its first column: what stands in it, or, empty (a timeline's day,
    // said once a day), the column's own box
    const ls = leaves(line);
    const lead = kids(line)[0];
    if (lead && !leaves(lead).length) check("S1", where, "first column starts", at.s(lead.getBoundingClientRect()), L.inset, lead);
    else if (ls.length) check("S1", where, "first thing starts", at.s(ls[0].first), L.inset, ls[0].el);
    check("height", where, "height (data line minimum)", line.getBoundingClientRect().height, L.rowData, line, { atLeast: true });
  }

  // tiles: the gutter both ways, each tile's content on its own S1
  for (const stats of root.querySelectorAll(".setStats")) {
    if (!shown(stats) || held(stats)) continue;
    const L = linesOf(stats);
    const title = headerOf(stats)?.dataset.setting || "tiles";
    const tiles = kids(stats).filter((c) => c.matches(".setStat") && !held(c));
    const rows = [];
    for (const tile of tiles) {
      const tr = tile.getBoundingClientRect();
      const line = rows.find((row) => Math.abs(row.top - tr.top) <= tol);
      if (line) line.tiles.push(tile); else rows.push({ top: tr.top, tiles: [tile] });
    }
    rows.sort((a, b) => a.top - b.top);
    const flip = getComputedStyle(stats).direction === "rtl";
    for (const [i, row] of rows.entries()) {
      anchor = row.top;
      const across = row.tiles.map((t) => t.getBoundingClientRect()).sort((a, b) => (flip ? b.right - a.right : a.left - b.left));
      for (let k = 1; k < across.length; k++) {
        check("tile", `${title} › tiles`, "gap between tiles", flip ? across[k - 1].left - across[k].right : across[k].left - across[k - 1].right, L.gutter, row.tiles[k]);
      }
      if (i) {
        const above = Math.max(...rows[i - 1].tiles.map((t) => t.getBoundingClientRect().bottom));
        check("tile", `${title} › tiles`, "gap between rows of tiles", row.top - above, L.gutter, row.tiles[0]);
      }
    }
    for (const tile of tiles) {
      counts.tiles++;
      anchorAt(tile);
      const T = linesOf(tile);
      const tr = tile.getBoundingClientRect();
      const at = edges(tr, tile);
      const where = `${title} › tile ${nameOf(tile)}`;
      const ls = leaves(tile).filter((l) => !l.el.closest(".setStatGo"));
      if (ls.length) check("S1", where, "content starts", at.s(ls[0].first), T.inset, ls[0].el);
      const first = kids(tile).find((c) => !c.matches(".setStatGo"));
      if (first) check("tile", where, "content's top (block pad)", first.getBoundingClientRect().top - tr.top, T.blockPad, first);
      const go = tile.querySelector(":scope > .setStatGo");
      if (go && shown(go)) {
        const gr = go.getBoundingClientRect();
        check("tile", where, "corner mark's top", gr.top - tr.top, T.blockPad, go);
        check("E1", where, "corner mark ends", at.e(gr), T.inset, go);
      }
    }
  }

  // headers: the label line, on the column's lines (its label on S0, its actions to E0), its card a label gap below
  for (const head of root.querySelectorAll(".setSection.card")) {
    if (!shown(head) || held(head)) continue;
    counts.headers++;
    anchorAt(head);
    let next = head.nextElementSibling;
    while (next && !shown(next)) next = next.nextElementSibling;
    // what follows it, and the box its lines are measured from: that, when
    // it is a card or a widget, else the column (a note under the header)
    const target = next && !next.matches(".setSection") ? next : null;
    const lineBox = target && !target.matches(TEXT) ? target : null;
    const rr = lineBox ? lineBox.getBoundingClientRect() : column;
    const at = lineBox ? edges(rr, lineBox) : col;
    const L = linesOf(lineBox || root);
    const hr = head.getBoundingClientRect();
    const where = `${head.dataset.setting || nameOf(head)} › header`;
    check("rhythm", where, "header line height", hr.height, L.labelLine, head);
    const label = head.querySelector(":scope > .setSectionLabel");
    if (label) check("S0", where, "label starts", at.s(label.getBoundingClientRect()), 0, label);
    const actions = kids(head).filter((c) => c !== label && leaves(c).length);
    const last = actions[actions.length - 1];
    if (last) check("E0", where, "last action ends", at.e(last.getBoundingClientRect()), 0, last);
    if (target) {
      const tr = target.getBoundingClientRect();
      check("rhythm", where, "header → its card", tr.top - hr.bottom, L.labelGap, gapBox(tr.left, tr.width, hr.bottom, tr.top));
    }
  }

  // the flow: what the surface stacks, in document order through its wrappers
  const STRUCT = ".setSection.card, .setHead, .setGroup, .setStats";
  const flow = [];
  const walk = (el) => {
    for (const c of kids(el)) {
      if (held(c, false)) continue;
      if (c.matches(`${STRUCT}, .scrollBox, .paneIndex, .setSplit, .setStickyTop`) || !c.querySelector(STRUCT)) flow.push(c); else walk(c);
    }
  };
  walk(root);
  const LR = linesOf(root);
  let prev = null;
  for (const el of flow) {
    counts.flow++;
    anchorAt(el);
    const r = el.getBoundingClientRect();
    // a sticky pane top holding the pane head (Keyboard's bar) is the head, its rule the head's
    const kind = el.matches(".setHead") || (el.matches(".setStickyTop") && el.querySelector(".setHead")) ? "head"
      : el.matches(".setSection.card") ? "header" : el.matches(".paneIndex") ? "index"
      : el.matches(TEXT) ? "text" : "box";
    const where = kind === "head" ? "pane head" : kind === "header" ? `${el.dataset.setting} › header`
      : el.matches(".setGroup, .scrollBox, .setStats") ? `${headerOf(el)?.dataset.setting || nameOf(el)} › ${el.matches(".setStats") ? "tiles" : "card"}`
        : nameOf(el);
    if (kind === "head") {
      const icon = el.querySelector(".setHeadIcon");
      if (icon) check("S0", where, "icon starts", col.s(icon.getBoundingClientRect()), 0, icon);
    } else if (kind === "text") {
      const ls = leaves(el);
      if (ls.length) check("S0", where, "free text starts", col.s(ls[0].first), 0, ls[0].el);
    } else if (kind !== "header") {
      if (kind === "index") {
        // its first chip's box on S0, the section titles' edge (the strip at rest)
        const chip = el.querySelector(".paneIndexChip");
        if (chip && !el.querySelector(".paneIndexStrip")?.scrollLeft) check("S0", "pane index", "first chip starts", col.s(chip.getBoundingClientRect()), 0, chip);
      }
      check("S0", where, "box starts", col.s(r), 0, el);
      check("E0", where, "box ends", col.e(r), 0, el);
    }
    if (prev) {
      anchor -= 0.5; // a gap reads before what follows it
      const gap = r.top - prev.rect.bottom;
      const space = gapBox(column.left, column.right - column.left, prev.rect.bottom, r.top);
      if (prev.kind === "head") check("rhythm", `${where} (after the pane head)`, "pane head → first block", gap, LR.headGap, space);
      else if (kind === "header" && prev.kind === "box") check("rhythm", `${where} (after ${prev.where})`, "card → next header", gap, LR.sectionGap, space);
    }
    prev = { kind, rect: r, where };
  }

  // nothing wider than the surface
  if (root.scrollWidth > root.clientWidth + 1) {
    const wide = [...root.querySelectorAll("*")].filter((el) => shown(el) && el.getBoundingClientRect().right > rootRect.right + 1)
      .filter((el, i, all) => !all.some((o) => o !== el && o.contains(el))).slice(0, 3);
    check("overflow", "the surface", `scrolls sideways (${wide.map(nameOf).join(", ") || "?"} past its edge)`,
      root.scrollWidth - root.clientWidth, 0, wide[0] || root);
  }
  if (!counts.headers && !counts.rows && !cfg.only) {
    violations.push({ line: "coverage", where: "the surface", what: "measured no section label and no row: its layout is its own (an exception says why) or not the kit's", got: 0, want: 1, off: -1, rect: null });
  }
  // in reading order: by the top of what was checked, then as checked
  violations.sort((a, b) => (a.order ?? -Infinity) - (b.order ?? -Infinity) || (a.seq ?? 0) - (b.seq ?? 0));
  for (const v of violations) { delete v.order; delete v.seq; }
  for (const name of missing) {
    violations.unshift({ line: "token", where: "the surface", what: `${name} is not set: measured against ${cfg.fallbacks[name]} × --ui-scale`, got: 0, want: cfg.fallbacks[name], off: 0, rect: null });
  }
  return { violations, counts, matched, missing: [...missing], frames: overlay, scale };
}

// The probe, once the surface has settled: its fonts loaded, no
// `.loadingHint` in it, its finite animations ended and two reads 150 ms
// apart alike, its cards where they were (rows a read brings in late, a list
// that grows; a log's new line inside its fixed box is no change).
export async function probeGrid(page, root = ".settingsPane", options = {}) {
  const cfg = { root, exceptions: [], media: MEDIA_ROWS, rowKinds: ROW_KINDS, compact: COMPACT_ROWS, dataLines: DATA_LINES, trays: TRAYS, forms: FORMS,
    only: null, sameInset: false, fallbacks: GRID_TOKENS, ...options };
  cfg.exceptions = cfg.exceptions.map(({ selector, reason }) => ({ selector, reason }));
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  const deadline = Date.now() + 8000;
  const settled = (selector) => page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el || el.querySelector(".loadingHint")) return false;
    const finite = (a) => Number.isFinite(a.effect?.getComputedTiming().endTime);
    return Promise.all(el.getAnimations({ subtree: true }).filter(finite).map((a) => a.finished.catch(() => {}))).then(() => true);
  }, selector);
  while (!(await settled(root))) {
    if (Date.now() > deadline) throw new Error(`${root} did not settle: a .loadingHint stayed`);
    await new Promise((r) => setTimeout(r, 100));
  }
  let last = null, result = null;
  for (let i = 0; i < 20; i++) {
    result = await page.evaluate(gridMeasure, cfg);
    if (result.error) throw new Error(result.error);
    const { dataLines, ...counts } = result.counts;
    const sign = JSON.stringify([counts, result.frames.map((f) => [f.rect.x, f.rect.y, f.rect.w, f.rect.h].map(Math.round))]);
    if (sign === last) break;
    last = sign;
    await new Promise((r) => setTimeout(r, 150));
  }
  return result;
}

// A violation in words: where, what, where it is and where its line is.
export function formatViolation(v) {
  if (["coverage", "token", "exception"].includes(v.line)) return `${v.where}: ${v.what}`;
  const sign = v.off > 0 ? "+" : "−";
  const line = /^[SE]\d/.test(v.line) ? `${v.line} is` : "the grid says";
  const by = v.atLeast ? `under its ${v.want}` : `${line} ${v.want} (${sign}${Math.abs(v.off)})`;
  return `${v.where}: ${v.what} ${v.atLeast ? "is" : "at"} ${v.got}, ${by}`;
}

// The lines drawn over the surface for a person to look at (the step's
// --keep screenshots): S1, S2 (S2m beside it) and E1 of every card, the
// column's S0 and E0, the label line above a card, and a red box round what
// is off. Test-only: nothing of it is in the product.
export async function drawGrid(page, result) {
  await page.evaluate((result) => {
    document.getElementById("gridProbeOverlay")?.remove();
    const layer = document.createElement("div");
    layer.id = "gridProbeOverlay";
    layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    const add = (x, y, w, h, css) => {
      const d = document.createElement("div");
      d.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;${css}`;
      layer.appendChild(d);
    };
    const v = (frame, at, colour) => {
      const x = frame.flip ? frame.rect.x + frame.rect.w - at : frame.rect.x + at;
      const top = frame.head ? frame.head.y : frame.rect.y;
      add(x - 0.5, top, 1, frame.rect.y + frame.rect.h - top, `background:${colour}`);
    };
    for (const f of result.frames) {
      if (f.head) add(f.rect.x, f.head.y, f.rect.w, f.head.h, "background:rgba(255,0,140,.07)");
      v(f, f.s1, "rgba(255,0,140,.8)");
      v(f, f.s2, "rgba(0,140,255,.8)");
      v(f, f.s2m, "rgba(0,180,110,.5)");
      v(f, f.rect.w - f.e1, "rgba(255,130,0,.85)");
    }
    for (const bad of result.violations) {
      if (bad.rect) add(bad.rect.x, bad.rect.y, bad.rect.w, bad.rect.h, "outline:1px solid rgba(230,0,0,.7);background:rgba(230,0,0,.06)");
    }
    document.body.appendChild(layer);
  }, result);
}

// A screenshot of the whole of a scrolling surface with its grid drawn: the
// dialog let grow to the surface's height (test CSS), the probe run again
// there for the boxes, the overlay drawn, the frame shot, all of it undone.
export async function gridShot(page, file, { root = ".settingsPane", frame = ".settingsModal", ...options } = {}) {
  const viewport = page.viewportSize();
  const height = await page.evaluate(([root, frame]) => {
    const pane = document.querySelector(root), modal = document.querySelector(frame);
    const style = document.createElement("style");
    style.id = "gridProbeGrow";
    style.textContent = `${frame} { height: auto !important; max-height: none !important; } ${root} { overflow: visible !important; }`;
    const need = pane.scrollHeight + modal.getBoundingClientRect().height - pane.clientHeight;
    document.head.appendChild(style);
    return Math.ceil(need);
  }, [root, frame]);
  try {
    await page.setViewportSize({ width: viewport.width, height: Math.min(12000, Math.max(viewport.height, height + 64)) });
    const result = await probeGrid(page, root, options);
    await drawGrid(page, result);
    await page.locator(frame).screenshot({ path: file, animations: "disabled" });
  } finally {
    await page.evaluate(() => { document.getElementById("gridProbeOverlay")?.remove(); document.getElementById("gridProbeGrow")?.remove(); });
    await page.setViewportSize(viewport);
  }
}
