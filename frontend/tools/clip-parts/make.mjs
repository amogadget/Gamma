// The clip parts (docs/dev/help.md, "Clip parts"): writes every
// tools/clip-parts/*.svg from the table below, each part's markup and the
// opening comment that holds its size, placement and rules. Edit a part
// here, not in its .svg, then run
//
//   node tools/clip-parts/make.mjs
//
// and check them with node tools/clip-parts/sheet.mjs (--lint, or the
// sheets). The output is LF and the same on every run.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { POINTER_PATH } from "../../src/guide/scene.js";

const OUT = path.dirname(fileURLToPath(import.meta.url));
const GRIP = (x, y) => `M${x} ${y}h.01M${x + 3} ${y}h.01M${x} ${y + 3}h.01M${x + 3} ${y + 3}h.01M${x} ${y + 6}h.01M${x + 3} ${y + 6}h.01`;
const X = (x, y) => `M${x} ${y}l5 5M${x + 5} ${y}l-5 5`;
const parts = {
  window: [128, 104, `A dock window (shared/ui/Widgets.jsx DockWindow): its card, the grip,
       its title and the close button, the header's rule at y 20. 128 × 104;
       any size on the grid: keep the header 20 tall and the × at width − 14.
       Place it with a parent g transform="translate(x y)".`, `
    <rect class="m-card" x="0" y="0" width="128" height="104" rx="6" />
    <path class="m-glyph" d="${GRIP(7, 7)}" />
    <text class="m-label" x="16" y="14">Files</text>
    <path class="m-glyph" d="${X(114, 7)}" />
    <path class="m-rule" d="M0 20H128" />`],
  "tab-strip": [296, 24, `The tab strip (workspace/OpenTabs.jsx): three tabs, 68 × 20, 2 apart;
       the open one is a card, the others bare; a tab's title is a label at
       its x + 8 and its × at x + 56, so a title has the tab's free width
       after it. The strip's rule at y 24. 296 × 24. With two panes each pane
       has a strip of its own over its page (TabGroups.jsx). Place it with a
       parent g transform="translate(x y)"; a tab that moves is its own g,
       inside an m-move. A dragged tab: its card (and an m-shadow under it)
       lights at the press, so it lifts as the drag image; its title stays
       behind as m-label-dim (.tab.dragging) and an m-slot marks where it
       will land (.tab.dropAfter), both leaving on the drop. A pane that is
       not live keeps its open tab's card; the ring says which pane is
       live, and the other pane's open tab reads quieter (m-label-dim;
       workspace.css .tabGroup:not(.live) .tab.active).`, `
    <path class="m-rule" d="M0 24H296" />
    <g transform="translate(4 3)">
      <rect class="m-card" x="0" y="0" width="68" height="20" rx="4" />
      <text class="m-label" x="8" y="14">Paper</text>
      <path class="m-glyph" d="M56 8l4 4M60 8l-4 4" />
    </g>
    <g transform="translate(74 3)">
      <text class="m-label" x="8" y="14">Draft</text>
      <path class="m-glyph" d="M56 8l4 4M60 8l-4 4" />
    </g>
    <g transform="translate(144 3)">
      <text class="m-label" x="8" y="14">Report</text>
      <path class="m-glyph" d="M56 8l4 4M60 8l-4 4" />
    </g>`],
  "pdf-viewer": [192, 176, `The PDF viewer (pdf/PdfViewer.jsx): the well behind its sheets, the tool
       column (the outline button at the top, zoom and fit lower down) and a
       page 152 × 160: a title, paragraphs of 4-unit bars every 8 units, a
       figure with its caption lines. 192 × 176. Place it with a parent g
       transform="translate(x y)"; a sentence on it is a bar, its selection an
       m-mark path along the bar's middle (the bar's y + 2).`, `
    <rect class="m-well" x="0" y="0" width="192" height="176" rx="6" />
    <rect class="m-card" x="6" y="8" width="16" height="16" rx="4" />
    <path class="m-glyph" d="M10.5 12.5h7M10.5 16h7M10.5 19.5h7" />
    <rect class="m-card" x="6" y="116" width="16" height="48" rx="4" />
    <path class="m-glyph" d="M10.5 124h7M10.5 140h7M14 136.5v7M10.5 156h7M10.5 156l2-2M10.5 156l2 2M17.5 156l-2-2M17.5 156l-2 2" />
    <rect class="m-card" x="28" y="8" width="152" height="160" rx="2" />
    <rect class="m-line" x="40" y="20" width="84" height="6" rx="3" />
    <rect class="m-line-dim" x="40" y="30" width="56" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="42" width="128" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="50" width="124" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="58" width="128" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="66" width="88" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="78" width="128" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="86" width="120" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="94" width="128" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="102" width="72" height="4" rx="2" />
    <rect class="m-well" x="40" y="114" width="56" height="36" rx="2" />
    <path class="m-glyph" d="M46 142L55 132L64 136L74 124L88 129" />
    <rect class="m-line-dim" x="104" y="116" width="64" height="4" rx="2" />
    <rect class="m-line-dim" x="104" y="124" width="58" height="4" rx="2" />
    <rect class="m-line-dim" x="104" y="132" width="64" height="4" rx="2" />
    <rect class="m-line-dim" x="104" y="140" width="40" height="4" rx="2" />
    <rect class="m-line-dim" x="40" y="158" width="128" height="4" rx="2" />`],
  "pdf-page": [96, 128, `A PDF page on its own, for a pane or a card (split-panes): 96 × 128, a
       title, 4-unit bars every 8 units, a figure. Centre it in its well and
       place it with a parent g transform="translate(x y)", inside an m-move
       when the pane around it reflows.`, `
    <rect class="m-card" x="0" y="0" width="96" height="128" rx="2" />
    <rect class="m-line" x="10" y="12" width="52" height="6" rx="3" />
    <rect class="m-line-dim" x="10" y="22" width="36" height="4" rx="2" />
    <rect class="m-line-dim" x="10" y="34" width="76" height="4" rx="2" />
    <rect class="m-line-dim" x="10" y="42" width="72" height="4" rx="2" />
    <rect class="m-line-dim" x="10" y="50" width="76" height="4" rx="2" />
    <rect class="m-line-dim" x="10" y="58" width="48" height="4" rx="2" />
    <rect class="m-well" x="10" y="68" width="40" height="28" rx="2" />
    <path class="m-glyph" d="M14 90L22 82L29 85L37 75L46 79" />
    <rect class="m-line-dim" x="56" y="70" width="30" height="4" rx="2" />
    <rect class="m-line-dim" x="56" y="78" width="26" height="4" rx="2" />
    <rect class="m-line-dim" x="56" y="86" width="30" height="4" rx="2" />
    <rect class="m-line-dim" x="10" y="104" width="76" height="4" rx="2" />
    <rect class="m-line-dim" x="10" y="112" width="60" height="4" rx="2" />`],
  "notes-panel": [96, 176, `The Notes window (dock.notes): the window's header with Notes, then note
       rows as 4-unit bars, 8 apart in a block and 12 between blocks, a child
       indented by 8. Rows start at x 12; in a panel that shows a highlight
       row they start at x 18, after the slot of its dot (the dot's centre at
       x 10, the highlight-row part at x 6). 96 × 176; a new row lands 12
       under the last block (y 72 here). Place it with a parent g transform="translate(x y)".`, `
    <rect class="m-card" x="0" y="0" width="96" height="176" rx="6" />
    <path class="m-glyph" d="${GRIP(7, 7)}" />
    <text class="m-label" x="16" y="14">Notes</text>
    <path class="m-glyph" d="${X(84, 7)}" />
    <path class="m-rule" d="M0 20H96" />
    <rect class="m-line-dim" x="12" y="30" width="72" height="4" rx="2" />
    <rect class="m-line-dim" x="12" y="38" width="56" height="4" rx="2" />
    <rect class="m-line-dim" x="20" y="50" width="64" height="4" rx="2" />
    <rect class="m-line-dim" x="20" y="58" width="44" height="4" rx="2" />`],
  "highlight-row": [84, 40, `A highlight's block in Notes (editor/BlockTree.jsx): its dot in the
       highlight's colour (.highlightDot, a wash class), the page tag, and the
       passage quoted in .blockQuote. The quote's bar is drawn in the same
       wash, twice over so it holds on light themes (the app draws it grey and
       colours only the dot): the row then reads as that passage. Plain note
       rows around it are bars with no dot. 84 × 40, the dot's centre at
       (4, 4). Place it with a parent g transform="translate(x y)"; land the
       tag with m-appear and the quote with m-grow-y in a g of its own, and
       give the dot its own g (m-pop, then m-pulse) for a link to end at.`, `
    <circle class="m-wash-yellow" cx="4" cy="4" r="4.5" />
    <rect class="m-line-dim" x="12" y="2" width="16" height="4" rx="2" />
    <rect class="m-chip" x="12" y="10" width="70" height="30" rx="2" />
    <rect class="m-wash-yellow" x="12" y="10" width="5" height="30" />
    <rect class="m-wash-yellow" x="12" y="10" width="5" height="30" />
    <rect class="m-line" x="23" y="19" width="52" height="4" rx="2" />
    <rect class="m-line" x="23" y="27" width="34" height="4" rx="2" />`],
  "colour-popup": [78, 24, `The selection's colour popup (pdf/MarkTools.jsx TipMarks): the four wash
       swatches, 11 across in a ring 13.4 across (.colorBtn's border-hover
       rim, drawn as an m-key circle under the wash) and 15 apart, then the
       fold's chevron, with no divider between them (TipDivider comes only
       before the tools). It opens with its top-left 8 left of and 12 under
       the release point (pdf/selectionTip.js), once the hand moves on from
       the release (MOVE_TO_SHOW). 78 × 22 and its shadow. Place it with a parent g
       transform, an m-pop g inside it; a halo (m-halo) under a swatch shows
       the hand on it.`, `
    <rect class="m-shadow" x="0" y="2" width="78" height="22" rx="6" />
    <rect class="m-card" x="0" y="0" width="78" height="22" rx="6" />
    <circle class="m-key" cx="11" cy="11" r="6.2" />
    <circle class="m-wash-yellow" cx="11" cy="11" r="5.5" />
    <circle class="m-key" cx="26" cy="11" r="6.2" />
    <circle class="m-wash-green" cx="26" cy="11" r="5.5" />
    <circle class="m-key" cx="41" cy="11" r="6.2" />
    <circle class="m-wash-blue" cx="41" cy="11" r="5.5" />
    <circle class="m-key" cx="56" cy="11" r="6.2" />
    <circle class="m-wash-purple" cx="56" cy="11" r="5.5" />
    <path class="m-glyph" d="M66 9.5l3 3 3-3" />`],
  "chat-panel": [128, 176, `The Chat window (chat/): its header, a question in the accent bubble on
       the right, the answer in a card on the left, and the composer at the
       foot: the + button, the field with its placeholder, the send button.
       128 × 176. Place it with a parent g transform="translate(x y)"; type a
       question into the field with m-type on a bar.`, `
    <rect class="m-card" x="0" y="0" width="128" height="176" rx="6" />
    <path class="m-glyph" d="${GRIP(7, 7)}" />
    <text class="m-label" x="16" y="14">Chat</text>
    <path class="m-rule" d="M0 20H128" />
    <rect class="m-chip-on" x="40" y="30" width="80" height="20" rx="8" />
    <rect class="m-line" x="48" y="38" width="60" height="4" rx="2" />
    <rect class="m-chip" x="8" y="60" width="112" height="44" rx="6" />
    <rect class="m-line-dim" x="16" y="70" width="92" height="4" rx="2" />
    <rect class="m-line-dim" x="16" y="78" width="96" height="4" rx="2" />
    <rect class="m-line-dim" x="16" y="86" width="56" height="4" rx="2" />
    <path class="m-rule" d="M0 144H128" />
    <circle class="m-chip" cx="16" cy="160" r="8" />
    <path class="m-glyph" d="M12.5 160h7M16 156.5v7" />
    <rect class="m-well" x="28" y="150" width="72" height="20" rx="6" />
    <rect class="m-line-dim" x="36" y="158" width="32" height="4" rx="2" />
    <circle class="m-chip-on" cx="112" cy="160" r="8" />
    <path class="m-glyph-on" d="M112 164v-8M108.5 159.5l3.5-3.5 3.5 3.5" />`],
  "file-tree": [112, 76, `A directory on disk (the system's file manager, an editor's side bar):
       the drive glyph and the directory's name in m-code, then rows 16 tall,
       a folder or file icon and the name in m-code (never translated), the
       open file on an m-well. 112 × 76. Place it with a parent g
       transform="translate(x y)"; a file the app writes lands with m-appear.`, `
    <rect class="m-card" x="0" y="0" width="112" height="76" rx="6" />
    <path class="m-glyph" d="M8 6h11a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-11a1.5 1.5 0 0 1-1.5-1.5v-6A1.5 1.5 0 0 1 8 6ZM6.5 10.5h14M10 13h.01" />
    <text class="m-code" x="26" y="14">Thesis</text>
    <path class="m-rule" d="M0 20H112" />
    <path class="m-glyph" d="M8 27a1 1 0 0 1 1-1h3.5l1.5 1.5h5a1 1 0 0 1 1 1V34a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1Z" />
    <text class="m-code" x="24" y="35">figures</text>
    <rect class="m-well" x="4" y="40" width="104" height="16" rx="3" />
    <path class="m-glyph" d="M9 43h5l3 3v7h-8Z" />
    <text class="m-code" x="24" y="52">Paper.md</text>
    <path class="m-glyph" d="M9 59h5l3 3v7h-8Z" />
    <text class="m-code" x="24" y="68">Paper.pdf</text>`],
  terminal: [160, 96, `A terminal (a local agent, an assistant's CLI): a window with a prompt
       glyph in its header and the session on an m-well, commands and tool
       calls in m-code, output as bars. 160 × 96. Place it with a parent g
       transform="translate(x y)"; type a command with m-type on its text.`, `
    <rect class="m-card" x="0" y="0" width="160" height="96" rx="6" />
    <path class="m-glyph" d="M8 7l3 3-3 3M13 13h5" />
    <path class="m-rule" d="M0 20H160" />
    <rect class="m-well" x="4" y="24" width="152" height="68" rx="4" />
    <text class="m-code" x="12" y="40">$ codex</text>
    <circle class="m-chip-on" cx="15" cy="52" r="3" />
    <text class="m-code" x="22" y="56">read_page</text>
    <rect class="m-line-dim" x="12" y="66" width="120" height="4" rx="2" />
    <rect class="m-line-dim" x="12" y="74" width="88" height="4" rx="2" />`],
  "settings-row": [240, 60, `Settings rows (settings/SettingsKit.jsx Row): a label, its description
       as a bar under it and the switch at the right, on (the accent track,
       the knob right) and off; rows 32 apart with a rule between. 240 × 60.
       Place it with a parent g transform="translate(x y)"; turn a switch with
       an m-move on its knob (dx −10) and an m-light on the on track.`, `
    <text class="m-label" x="0" y="12">Show tips</text>
    <rect class="m-line-dim" x="0" y="18" width="120" height="4" rx="2" />
    <rect class="m-chip-on" x="212" y="6" width="24" height="14" rx="7" />
    <circle class="m-card" cx="229" cy="13" r="5" />
    <path class="m-rule" d="M0 30H240" />
    <text class="m-label" x="0" y="44">Local agents</text>
    <rect class="m-line-dim" x="0" y="50" width="96" height="4" rx="2" />
    <rect class="m-chip" x="212" y="38" width="24" height="14" rx="7" />
    <circle class="m-card" cx="219" cy="45" r="5" />`],
  menu: [116, 92, `A context menu (shared/ui ContextMenu): rows 18 tall, an icon glyph at
       x 8 and the text as a bar at x 24, a divider, and the row the clip is
       about as a label on its hover (m-well, lit with m-light as the hand
       arrives). Make it as wide as its label needs: the hover's right end at
       least 24 + 1.3 × the label's width. 116 × 88 and its shadow. Place it
       with a parent g transform at its top-left, an m-pop g inside, both in
       an m-leave g for when it closes.`, `
    <rect class="m-shadow" x="0" y="3" width="116" height="88" rx="6" />
    <rect class="m-card" x="0" y="0" width="116" height="88" rx="6" />
    <path class="m-glyph" d="M11 7h4M12 7v4l-2 2h6l-2-2v-4M13 13v5" />
    <rect class="m-line-dim" x="24" y="11" width="40" height="4" rx="2" />
    <path class="m-glyph" d="M10 28l3-3 3 3v4h-6z" />
    <rect class="m-line-dim" x="24" y="29" width="60" height="4" rx="2" />
    <path class="m-glyph" d="M11 43c-2 0-2 1-2 3s-1 2-1 2 1 0 1 2 0 3 2 3M15 43c2 0 2 1 2 3s1 2 1 2-1 0-1 2 0 3-2 3" />
    <rect class="m-line-dim" x="24" y="47" width="56" height="4" rx="2" />
    <path class="m-rule" d="M6 62H110" />
    <rect class="m-well" x="4" y="66" width="108" height="18" rx="4" />
    <rect class="m-glyph" x="8" y="70" width="10" height="10" rx="1.5" />
    <path class="m-glyph" d="M13 70V80" />
    <text class="m-label" x="24" y="79">Split right</text>`],
  dialog: [320, 200, `A dialog over the app: the scrim over the whole clip, the card centred
       with its shadow, its title (m-title), the body as bars, its buttons at
       the foot's right, the primary last. A button's label sits at its x + 10
       with a third of its width free after it. 320 × 200, a whole clip. Bring
       the card in with m-pop and the scrim with m-light.`, `
    <rect class="m-scrim" x="0" y="0" width="320" height="200" />
    <rect class="m-shadow" x="60" y="47" width="200" height="112" rx="8" />
    <rect class="m-card" x="60" y="44" width="200" height="112" rx="8" />
    <text class="m-title" x="76" y="68">Add a synced folder</text>
    <rect class="m-line-dim" x="76" y="80" width="160" height="4" rx="2" />
    <rect class="m-line-dim" x="76" y="88" width="128" height="4" rx="2" />
    <rect class="m-line-dim" x="76" y="100" width="148" height="4" rx="2" />
    <rect class="m-chip" x="116" y="124" width="64" height="24" rx="6" />
    <text class="m-label" x="126" y="140">Cancel</text>
    <rect class="m-chip-on" x="188" y="124" width="60" height="24" rx="6" />
    <text class="m-label-on" x="198" y="140">Sync</text>`],
  button: [136, 24, `Buttons: a plain one (m-chip, m-label) and the primary (m-chip-on,
       m-label-on), 24 tall, the label at x + 10 with a third of its width
       free after it (translations run longer). 64 × 24 each, 8 apart. Place
       one with a parent g transform="translate(x y)"; press it with an
       m-ripple m-press at its middle.`, `
    <rect class="m-chip" x="0" y="0" width="64" height="24" rx="6" />
    <text class="m-label" x="10" y="16">Cancel</text>
    <rect class="m-chip-on" x="72" y="0" width="64" height="24" rx="6" />
    <text class="m-label-on" x="82" y="16">Sync</text>`],
  chip: [196, 20, `Chips (library/): a label chip (the tag glyph), a folder chip (the folder
       glyph) and the chip the clip is about (m-chip-on, m-label-on). 20 tall,
       rx 10; the text at x + 20 after the glyph, a third free after it. Place
       one with a parent g transform="translate(x y)"; a new one comes in with
       m-pop.`, `
    <rect class="m-chip" x="0" y="0" width="60" height="20" rx="10" />
    <path class="m-glyph" d="M7 7v4.5l5 5 4.5-4.5-5-5Z" />
    <text class="m-label-dim" x="20" y="14">lukin</text>
    <rect class="m-chip" x="66" y="0" width="64" height="20" rx="10" />
    <path class="m-glyph" d="M73 7.5a1 1 0 0 1 1-1h3l1.5 1.5H83a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z" />
    <text class="m-label-dim" x="88" y="14">Topic</text>
    <rect class="m-chip-on" x="136" y="0" width="60" height="20" rx="10" />
    <path class="m-glyph-on" d="M143 7v4.5l5 5 4.5-4.5-5-5Z" />
    <text class="m-label-on" x="160" y="14">ML</text>`],
  "tick-box": [36, 14, `Tick boxes: off (m-chip) and on (m-chip-on, the tick in the accent),
       14 × 14 (rx 3), 8 apart. Place one with a parent g transform; tick it
       with an m-light on the on box and an m-draw m-quick on its tick
       (pathLength="1").`, `
    <rect class="m-chip" x="0" y="0" width="14" height="14" rx="3" />
    <rect class="m-chip-on" x="22" y="0" width="14" height="14" rx="3" />
    <path class="m-glyph-on" d="M25.5 7.5l2.5 2.5 4.5-5" />`],
  key: [60, 20, `Key caps (m-key with its letters in m-code over it): 20 tall, the text
       at x + 6, the cap 6 wider than its text on each side: Ctrl 36, K 18.
       Place one with a parent g transform; press it with m-pulse on its g.`, `
    <rect class="m-key" x="0" y="0" width="36" height="20" rx="4" />
    <text class="m-code" x="6" y="14">Ctrl</text>
    <rect class="m-key" x="42" y="0" width="18" height="20" rx="4" />
    <text class="m-code" x="48" y="14">K</text>`],
  avatars: [56, 16, `People and agents (m-avatar-1, -2, -3, the presence colours), r 8, 20
       apart. A person's cursor or tag takes the same number. Place one with a
       parent g transform at its centre; m-pop brings one in.`, `
    <circle class="m-avatar-1" cx="8" cy="8" r="8" />
    <circle class="m-avatar-2" cx="28" cy="8" r="8" />
    <circle class="m-avatar-3" cx="48" cy="8" r="8" />`],
  "sync-badge": [84, 24, `Sync state: the top bar's sync button
       (collaboration/MirrorPopover.jsx .iconBtn.mirrorPill, data-guide
       sync.pill), then the badge a link between two places carries
       (synced-folder). The button has no word: its arrows (the app's
       RefreshIcon, which turns while a round runs) scaled 0.9 in a 24 × 24
       chip, rx 6, and its state dot at the lower right (.mirrorPillDot), an
       m-ok disc (r 2.4 and r 0.8, about r 3 drawn) on an m-card ring r 4.5
       centred at (17, 17); "Up to date · 14:02" is only its tooltip and
       popover. While a sync runs, light its arrows (m-glyph-on with
       m-light) rather than turn them; the dot pops in once it is in step.
       The badge: r 10, its arrows in the accent while it syncs, a tick in
       m-ok once in step. 84 × 24. Place the button with a parent g
       transform at its top-left, a badge at its centre: an m-pop g for the
       badge, an m-leave on its arrows and an m-pop on the tick at the same
       moment. On a folder row the same arrows sit in the glyph's corner on
       an m-card disc (r 7.5, the arrows scaled 0.8 in a plain g), so they
       read at 288 px; they go to m-ok with an m-pulse.`, `
    <rect class="m-chip" x="0" y="0" width="24" height="24" rx="6" />
    <g transform="translate(12 12) scale(0.9) translate(-12.5 -12)">
      <path class="m-glyph" d="M8.5 11a4 4 0 0 1 7-2.5M16.5 13a4 4 0 0 1-7 2.5M15.5 7v2.4h-2.4M9.5 17v-2.4h2.4" />
    </g>
    <circle class="m-card" cx="17" cy="17" r="4.5" />
    <circle class="m-ok" cx="17" cy="17" r="2.4" />
    <circle class="m-ok" cx="17" cy="17" r="0.8" />
    <circle class="m-card" cx="48" cy="12" r="10" />
    <path class="m-glyph-on" d="M42.5 11a5.5 5.5 0 0 1 9.8-3M53.5 13a5.5 5.5 0 0 1-9.8 3M52.5 5v3.2h-3.2M43.5 19v-3.2h3.2" />
    <circle class="m-card" cx="73" cy="12" r="10" />
    <path class="m-ok" d="M68 12.5l3.2 3.2 6-6.4" />`],
  "comment-card": [128, 64, `A comment on a passage (comments/): the author's avatar, name and time as
       bars, the comment as bars, the reply field. 128 × 64. Place it with a
       parent g transform="translate(x y)"; it lands with m-appear, an
       agent's reply with m-grow-y on its rows.`, `
    <rect class="m-card" x="0" y="0" width="128" height="64" rx="6" />
    <circle class="m-avatar-1" cx="14" cy="12" r="6" />
    <rect class="m-line" x="24" y="10" width="36" height="4" rx="2" />
    <rect class="m-line-dim" x="64" y="10" width="20" height="4" rx="2" />
    <rect class="m-line-dim" x="8" y="24" width="108" height="4" rx="2" />
    <rect class="m-line-dim" x="8" y="32" width="80" height="4" rx="2" />
    <rect class="m-well" x="8" y="44" width="112" height="14" rx="4" />
    <rect class="m-line-dim" x="14" y="49" width="40" height="4" rx="2" />`],
};
const svg = (id, [w, h, note, body]) => `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" focusable="false">
  <!-- clip-parts/${id}.svg. ${note} -->
  <g>${body}
  </g>
</svg>
`;
for (const [id, p] of Object.entries(parts)) fs.writeFileSync(path.join(OUT, `${id}.svg`), svg(id, p));
fs.writeFileSync(path.join(OUT, "pointer.svg"), `<svg viewBox="-12 -12 36 36" xmlns="http://www.w3.org/2000/svg" focusable="false">
  <!-- clip-parts/pointer.svg. The pointer (scene.js POINTER_PATH), its tip at
       the origin, scaled 0.8: 14 × 17 units. Place it with a parent g
       transform="translate(x y)" at the tip's point, inside the m-move groups
       of its path (node tools/clip-parts/pointer.mjs writes them). The halo
       (m-halo, r 9) under it is the hand resting on a control; a press is an
       m-ripple m-press circle, r 7, at the tip, drawn before the pointer and
       timed to its arrival. -->
  <g>
    <circle class="m-halo" cx="0" cy="0" r="9" />
    <circle class="m-ripple m-press" style="--m-at: 0.25" cx="0" cy="0" r="7" />
    <g transform="translate(-1.6 -1.6) scale(0.8)">
      <path class="m-pointer" d="${POINTER_PATH}" />
    </g>
  </g>
</svg>
`);
console.log(`${Object.keys(parts).length + 1} parts written to ${OUT}`);
