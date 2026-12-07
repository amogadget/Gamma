# UI design conventions

The rules that keep the frontend looking like one product. New UI follows
them instead of inventing new patterns.

## Tokens

[`shared/styles/tokens.css`](../../frontend/src/shared/styles/tokens.css)
is the one place a design value is defined: every theme's colours and
`color-scheme`, the type stacks, sizes and line boxes, the control sizes,
the layout grid, and the radius, shadow, spacing, motion and stacking
scales. It holds custom properties only (and a Chinese interface's
`font-synthesis-weight`), no component rules. The design pages' pictures of the themes, the palette and the file icons
([docs/design/look.md](../design/look.md)) are drawn from it, from
`shared/model/palette.js` and from `shared/ui/fileIcons.js` by
`tools/designSheets.mjs`, which `tests/themes.test.mjs` holds to them. `index.html` links it as the first stylesheet, and Vite bundles it
into the render-blocking entry CSS. So the first frame, splash included,
paints from the same values as the app; the pre-paint script only sets the
theme attributes. Component rules read tokens and never declare a colour
token (`tests/themes.test.mjs`). A component-local custom property
(`--co-color`, `--peer`, `--notice-tone`) stays with its component.

### Colour

A theme's block names a handful of seeds: `--ground` (the content surface),
`--ink` (body text), `--accent`, `--danger`, `--ok`, and optionally
`--accent-fill` (the primary button), `--on-accent` and the callout colours.
Every other colour comes from one of two recipes, `color-mix()` in oklab of
the seeds. `--warn`, the amber of warnings and conflicts, is one value in
every theme, with its tint `--warn-bg`. So are the scrims (`--scrim*`, [Surfaces](#surfaces)), black at a fixed opacity. The light recipe steps each surface, border and quieter text from
the ground toward the ink. The dark one takes chrome and wells toward black,
and raised surfaces toward the ink.

The root carries `data-scheme="light|dark"` beside `data-theme`, and the
scheme picks the recipe (`DARK_THEMES` / `themeScheme` in `app/theme.js`).
Three places set both attributes: `index.html`'s pre-paint, `applyTheme`
(`app/theme.js`: App.jsx's theme effect, and `main.jsx` as the session
brings the account's theme, before the app's first screen) and the desktop
shell. A rule that differs by scheme keys on
`[data-scheme="light"]`, never on a list of themes. The recipes match any
element carrying the attributes, not only the root, so a subtree can show
another theme in its own colours: the Appearance pane's swatches do.

The recipes are `:where()` rules, so a value a theme names always wins. Their
percentages are fitted to Light and Dark. Under its seeds, a theme lists the
hand-tuned values the recipe would change visibly (more than 0.006 in oklab,
about two steps of 255). A new theme is its seeds and nothing else.

Most tokens are therefore `color-mix()` expressions. Read in JS, a token
gives that expression (or, through `getComputedStyle`, an `oklab()` string).
Code that needs a plain colour resolves it on a probe element and reads one
canvas pixel back (`tokenHex` in App.jsx, for the theme-color meta). The
pre-paint script runs before tokens.css loads, so for the first theme-color
it carries each theme's `--bg-page` as a hex, which `tests/themes.test.mjs`
holds to the tokens (as it does the desktop title bar's colours).

### Surfaces

Each region paints one surface role, so notes, chat and the library read as
one app inside one frame:

| Role | Token | Where |
|---|---|---|
| Chrome | `--bg-page` | the topbar and its tab strip, the Settings rail, collapsed dock bars, the phone's bottom bar, the desktop shell's bar |
| Content | `--bg-surface` | the library, the notes page, every dock (notes and chat alike), dialogs — in a light theme the lightest thing on screen but the chat composer's field |
| Quiet fill | `--bg-block` | row hover, code, table heads, a chat bubble |
| Selected | `--bg-selected` | the focused block: the accent at 6 % over the content (11 % in the dark scheme) |
| Selected text | `--selection` | every text selection (`::selection` in app.css: notes, editors, the chat, fields, a PDF's text unless the highlighter tints it): the accent at 26 % alpha under the text's own colour (40 % in the dark scheme; Solarized names a lighter one), held to 4.5:1 for the body text by `tools/themes.mjs` |
| Sunken | `--bg-deeper` | wells; the PDF surround in the tinted themes |
| Floating | `--bg-elevated` + `--shadow-2` | popovers, menus, tips, the guide card |
| Field | `--bg-field` + `--border-light` | a text box that must stand out on the content — the chat composer: toward white in a light theme, toward the ink in a dark one |
| Scrim | `--scrim` 45 % · `--scrim-tour` 42 % · `--scrim-soft` 22 % · `--scrim-lightbox` 75 % | the dimming under what takes the clicks: a dialog (`.reportOverlay`); the tour's centred card (`.guideDim`); the finish card and the welcome deck (`.guideScrim`); a zoomed picture (`.lightbox`). Black at that opacity in every theme, so no theme names its own; a new overlay takes one of them, never an `rgba()` of its own |
| Scroll shade | `--scroll-shade` | the shade a scroller casts over the lines that go on past its edge (a `ScrollBox`'s "more below"): a little of the ink in a light scheme, black at 55 % in a dark one, where a lighter shade would not show on a card |

The active tab is the content surface cut out of the chrome: no shadow, and
a band under it (`.tab.active::after`, over the topbar's padding and bottom
border) joins it to the page below. `--bg-elevated` is "what floats", not
"lighter than the page": in a light theme it equals the content. So a
control that has to stand out on content (a card, a field, a secondary
button) carries a border, and a state that has to show on it (the focused
block) uses `--bg-selected`.

### Type

- **One interface face**: Inter, bundled (`@fontsource-variable/inter`,
  imported in `main.jsx`). It is one variable woff2 per unicode subset,
  upright and italic, served from `/assets/` with the bundle and fetched only
  when text in its range shows. No third-party request, so it works offline
  and in the desktop sidecar. `--font-sans` names it with system and CJK
  fallbacks (Chinese text keeps the OS face). `body` uses it, and form
  controls inherit the family from a zero-specificity rule.
- **One monospace stack**, `--font-mono`: code, raw math, key caps, cron
  fields, workspace folders. Bare `code`/`pre`/`kbd`/`samp` get it from a
  zero-specificity rule.
- **One page face**, `--font-page`: the translated PDF page, nothing else. A
  Latin serif with lining figures first (Times New Roman), so digits read as
  digits beside formulas cropped from the page, then the serif CJK faces,
  which `:lang()` rules in `tokens.css` pick for Traditional Chinese, Japanese
  and Korean. It is set in the system's fonts, not bundled.
- A component rule never names a font family; it uses one of the three tokens.
- Counts, times and page numbers use `font-variant-numeric: tabular-nums`
  (the grouped rule under `body` in app.css), so they keep their width as
  the digits change.
- **Eight sizes, each a job** (`--fs-*`). A font size is one of them, never a
  pixel value. Relative sizes (`em`, headings inside rendered notes) and
  `inherit` are fine:

  | Token | px | Job |
  |---|---|---|
  | `--fs-2xs` | 11 | captions, badges, kind labels, key caps, tags and counts — nothing smaller (12 in a Chinese interface) |
  | `--fs-xs` | 12 | meta, hints, a flat section's label (dialogs, popovers), tabs, compact (`sm`) buttons |
  | `--fs-sm` | 13 | the default: buttons, menus, dialog fields |
  | `--fs-md` | 14 | list rows, the settings rail, a setting row's label, a Settings pane's section title, text fields, chat messages (times `--text-scale`) |
  | `--fs-body` | 15 | the notes' reading text (times `--text-scale`), a dialog's title |
  | `--fs-lg` | 17 | section titles, a tile's value |
  | `--fs-xl` | 20 | the page title, a Settings pane's title |
  | `--fs-2xl` | 24 | the largest headings (sign-in, the phone library's title) |

  Text that follows the panel's Ctrl+scroll size multiplies in place:
  `calc(var(--fs-body) * var(--text-scale, 1))`.
- **Line boxes on the grid.** `--lh-caption` 16, `--lh-label` 20,
  `--lh-value` 24 and `--lh-title` 28 px, which follow the Interface size
  as the sizes do. A type role below takes one of them, never `normal`,
  which each face draws its own way (a Chinese fallback taller than Inter),
  so a two-line row is 36 px of text in every language and lands on the
  grid ([Grid and alignment](#grid-and-alignment)). The ratios stay for
  the rest: `--lh-tight` 1.25 (headings, one-line controls), `--lh-ui` 1.4,
  `--lh-read` 1.55 (reading text).
- **Type roles.** In Settings (its cards and its pane heads) and in every
  dialog (a `SubDialog`, a confirm box, a plain `.reportModal`, wherever it
  opens) every piece of text is one of these roles. The global
  `.settingLabel` / `.settingDesc` and the kit's flat look elsewhere
  (popovers, pages) keep their own values for now ([Grid and
  alignment](#grid-and-alignment), what is left for later):

  | Role | Size / line / weight / colour |
  |---|---|
  | Pane title (`h2`) | `--fs-xl` / `--lh-title` / 600 / `--text-primary` |
  | Pane description | `--fs-sm` / `--lh-label` / 400 / `--text-secondary` |
  | Tile value, a profile head's name (the pane's subject: Account & sync) | `--fs-lg` / `--lh-value` / 600 / primary, tabular; one size for a number and for words, which wrap |
  | Dialog title | `--fs-body` / `--lh-label` / 600 |
  | Block title (a card's own heading, a dialog's step) | `--fs-md` / `--lh-label` / 600 |
  | Row label | `--fs-md` / `--lh-label` / 500 / `--text-primary` |
  | Compact list item | `--fs-md` / `--lh-label` / 400 |
  | An empty list's line (`Empty` in a card) | `--fs-md` / `--lh-label` / 400 / `--text-secondary`, its second line the hint |
  | Field label (a dialog's `Field`) | `--fs-sm` / `--lh-label` / 600 / primary |
  | Data line (a timeline's, a log's, a storage breakdown's) | the subject `--fs-sm` / `--lh-label` / 400 / primary (a log's message `--fs-xs` / `--lh-caption` secondary, a toned one primary); its time, size and meta `--fs-xs` / `--lh-caption` / hint; a timeline's day `--fs-2xs` / `--lh-caption` / hint |
  | Pane section title (a card section's `h3`) | `--fs-md` / `--lh-label` / 600 / `--text-secondary`; a flat section's label (a dialog's, a popover's) keeps `--fs-xs` / `--lh-caption` / 600 |
  | Hint, caption, instruction, a tile's detail, a list's foot, a dialog's hint line (`.reportModalHint`) | `--fs-xs` / `--lh-caption` / 400 / `--text-hint` |
  | Tile label, a control's caption (Toolbars' *Preview* before its `Segmented`) | `--fs-xs` / `--lh-caption` / 500 / `--text-secondary` |
  | Sub-group caption inside a card (a card's sub-group, a tray's head) | `--fs-xs` / `--lh-caption` / 600 / `--text-hint`, at S2, 16 above and 4 below |
  | Key and value | `--fs-sm` / `--lh-label` / 400: the key `--text-secondary`, the value primary; columns `max-content minmax(0, 1fr)`, gaps 16 across and 8 down |
  | Tag, badge, count, a section's scope tag | `--fs-2xs` / `--lh-caption` / 500 / `--text-hint` (not `--text-muted` or `--text-dim`) |
  | Numbers (counts, sizes, times) | `tabular-nums` |
- **Contrast.** Every text role reads 4.5:1 on every fill it sits on. The
  hint role, `--text-hint`, is a step from `--text-muted` toward
  `--text-secondary`, as far as it takes on a card (`--bg-block`), the
  pane, a hovered row, a selected line and a popover; Sepia and Solarized
  name their own. A row's hint (`.settingDesc`, and so a `Caption`) reads
  it, and so does the Settings kit's other small text: a tile's detail, a
  tag or a count, a `Segmented`'s counts, a list's foot and a loading
  line, a section's scope tag, a log's time stamps, a timeline's times,
  days and sizes, a dialog's hint line, a `PaneIndex` chip. A log's
  messages read `--text-secondary` (a toned one primary), an empty list's
  line `--text-secondary`, a key of a key and value `--text-secondary` and
  its value primary. On a filled state (hover, selected, an active option,
  a pressed tile) hint-role text is raised to `--text-secondary` all the
  same, and the Settings rail's group captions read `--text-secondary`.
  `--text-muted` stays for glyphs and for text that only decorates. Words
  in a tone (a warning tag, a tile's "1 error", an ok check, an accent
  word in a line) read `--warn-text`, `--ok-text` and `--accent-text`: the
  tone itself in the dark scheme, taken toward the ink in the light one
  until it reads 4.5:1 on a card and on the pane; a glyph, a dot or a fill
  keeps the tone (a status cell's dot, `.setDot`, is the tone beside its
  word in the tone's text colour; a warning's glyph is `--warn` beside
  `--warn-text` words), since a light theme's `--warn-text` is brown and a
  dot in it would read neutral. `tests/themes.test.mjs` holds every one of those pairs at
  4.5:1 in every theme, a floor no baseline lowers.
- **Weights**: 400 for text, 500 for controls and setting-row labels, 600
  for headings, labels and active states; 700 only for **bold** in notes.
  The hierarchy rests on size and colour, weight being a bonus: a Chinese
  fallback face may draw 500 as 400 (Microsoft YaHei has only 400 and 700).
  A Chinese interface turns synthesized bold off (`font-synthesis-weight:
  none` on `:root:lang(zh)`), so a face without a bold never smears one,
  and its `--fs-2xs` is 12 px, since many-stroke ideographs close up at 11.
- **Structure.** The pane title is an `h2`, a section label an `h3` (their
  margins and font reset), and a section's card is a `role="group"`
  `aria-labelledby` its label, so a screen reader moves from section to
  section as the eye does.

### Scales

A component takes its corner, depth, spacing, control size, timing and
layer from these scales instead of a number of its own:

| Scale | Tokens | Use |
|---|---|---|
| Radius | `--radius-xs` 4 · `-sm` 6 · `-md` 8 · `-lg` 12 · `-full` | xs: tags, inline code, key caps, small marks; sm: icon buttons, menu and list rows, chips; md: buttons, fields, popovers, menus, floating toolbars; lg: cards, panels, dialogs, the settings modal; full: pills. A circle stays `50%`, a hairline bar 1–2 px |
| Shadow | `--shadow-1` · `-2` · `-3` | 1: raised controls (buttons, chips, the find box, the composer); 2: what floats (popovers, menus, tips, the guide card, floating toolbars and pills, a hovered card); 3: dialogs and the lightbox. Each scheme defines its own: the dark one shades with black, the light one with a little of the theme's ink. Rings (`0 0 0 Npx`) and inset accent bars are borders, not depth, and stay with their component |
| Spacing | `--space-1`…`-8` = 2 · 4 · 6 · 8 · 12 · 16 · 24 · 32 | the 4 px grid ([below](#grid-and-alignment)): 4 to 32 place blocks, 2 and 6 are half steps within one line of content or one control. Every padding, margin, gap and inset is a step, a `--layout-*` line or a `calc()` of them; the `space` ratchet ([Ratchets](#ratchets)) counts any other length over 2 px and holds the Settings stylesheets at none |
| Controls | `--ctl-btn` 35 · `-btn-sm` 31 · `-icon-btn` 29 · `-icon-btn-xs` 24 · `-close-sm` 22 · `-close` 26 · `-close-lg` 31 · `-tab` 33 | a `uiBtn` and a `uiBtn sm` (an `iconSq` is that square, a topbar icon button a button tall); the frameless icon button (`ctlBtn`, the viewer's control boxes, search toggles); a compact button inside a line of text (find arrows, metadata rows, the chat's change list); the round × in its three sizes; a tab. One set for a mouse and a finger alike: no pointer media query changes them ([below](#one-behaviour-for-mouse-and-finger)). What sits around a control derives from them with `calc()` (a control box's width, a field's room for its eye button, the gap kept clear of the viewer's control boxes), so a size changes in one place |
| Motion | durations `--dur-fast` 100 ms · `-base` 160 ms · `-slow` 240 ms · `-long` 400 ms; easings `--ease-out` · `--ease-swap` · `--ease-pop`; travel `--move-sm` 4 · `-md` 8 · `-lg` 16; `--scale-in` 0.97 · `--scale-out` 0.99; `--blur-swap` 2 px | fast: hover, press, a tooltip going; base: a surface leaving, a swap in place, a tooltip coming; slow: a surface arriving, bars and larger moves; long: a toast or panel arriving, a reveal. `--ease-out` for whatever moves, scales or resizes, `--ease-swap` for a cross-fade in place, `--ease-pop` for a badge or a switch's thumb; a colour or opacity fade leaves its easing out. Loops and attention effects of half a second or more (spinners, pulses, the landed flash) keep their own period and easing. How each kind of thing moves is [Motion](#motion) |
| Layers | `--z-dock` 20 · `--z-float` 30 · `--z-phone-overlay` 80 · `--z-editbar` 90 · `--z-dropdown` 100 · `--z-overlay` 1000 · `--z-popover` 1100 · `--z-modal` 1200 · `--z-modal-pill` 1250 (the status pill over an open dialog) · `--z-subdialog` 1290 · `--z-help` 1295 (the Help panel over an editor dialog over Settings) · `--z-confirm` 1300 · `--z-lightbox` 1500 · `--z-ctxmenu` 1600 · `--z-refpopup` 2000 · `--z-drop` 9999 · `--z-tip` 30000 | every z-index above 9 is a layer token (one step above a layer is `calc(var(--z-dock) + 1)`); 1–9 only orders siblings inside one component |

**Reduced motion.** One rule in app.css's primitives layer honours the OS
setting. Under `prefers-reduced-motion: reduce` every transition and
animation ends at once (1 ms, one iteration). The spinners keep turning
slowly (2.4 s), so a wait never looks like a hang. A component needs no
reduced-motion rule of its own unless it wants a different still state.

### Grid and alignment

The layout grid is a rule of the design system: the `--space-*` scale on a
4 px unit, and the `--layout-*` tokens for the lines and distances a surface
lays out on. Settings is the first surface built on it, and its kit
([settings.md](settings.md#settings-primitives)) is the reference
composition: a new widget there takes the kit's lines, and another surface
that adopts the grid copies them.

**Unit.** 4, 8, 12, 16, 24 and 32 px place blocks. 2 and 6 are half steps
for spacing within one line of content or one control (an icon and its
word, a chip, a joined `Segmented`), guidance that no test reads. Two
independent targets (buttons, switches, swatches, icon buttons) stand at
least 8 apart. The control heights (`--ctl-*`) are a scale of their own,
and a row grows around its control. A 1 px hairline and an optical nudge
of 2 px or less are not spacing.

**Tokens.** tokens.css declares them with the type sizes, on the root and
again on the control-reset selector, each written
`calc(Npx * var(--ui-font-scale, 1))`. So the grid follows the Interface size as text does, and a box that
is itself a control (a clickable tile is a `<button>`) lands on the lines
of the div beside it, since the control's zoom scales its own copy once. A
line computed from the others is computed in the same rule, never
inherited, so it stays right inside a control
(`tests/designTokens.test.mjs` holds both).

| Token | 100 % | Role |
|---|---|---|
| `--layout-inset` | 16 | S1 and E1: a card's content from its outer edge, a row's icon, anything in a card that is not a row; the same on every width |
| `--layout-icon` | 20 | a row's leading icon slot, its 16 px glyph at the slot's start, not centred |
| `--layout-media` | 32 | a media row's leading avatar or provider mark |
| `--layout-gutter` | 12 | between columns (icon, text, control), tiles, a list and its aside |
| `--layout-text` | 48 | S2, inset + icon + gutter: a row's label and hint, the hairlines between rows, a nested row's icon |
| `--layout-text-media` | 60 | S2 of a media list, inset + media + gutter; every row of one list takes one leading kind |
| `--layout-label-line` | 32 | a section header's line, a fixed height with or without actions: the label and the actions centred on it, the label from S0, the actions ending on E0 |
| `--layout-label-gap` | 4 | a header line to its card |
| `--layout-section-gap` | 24 | a card, or a row of tiles, to the next header line |
| `--layout-head-gap` | 16 | a pane head's hairline to the first block |
| `--layout-row` | 52 | a setting row (label, hint, control), its minimum height |
| `--layout-row-nested` | 44 | a nested row (`setSubRows`) |
| `--layout-row-compact` | 40 | a compact one-line list row (shortcuts, pickers, one-line lists) |
| `--layout-row-data` | 28 | a data line inside a block (a storage breakdown, a timeline's or a log's line, a key and its value) |
| `--layout-block-pad` | 12 | a text block's padding above and below inside a card (a note, a caption); a media block (a gallery, a chart, a preview, the pen strip) takes `--layout-inset` all round |
| `--layout-aside` | 320 | the aside column of a two-column widget (a timeline and its detail, a list and its inspector) |
| `--layout-field` | 260 | a text field's width in a row's control column |
| `--layout-form-label` | 160 | an inspector form's label column (Toolbars' item card, a highlighter's editor): the controls start a gutter after it |
| `--layout-pane-x`, `--layout-pane-top` | 32, 24 | a Settings pane's padding. Its own viewport rules (820 and 620 px) drop it to the inset: the pane is the container its rows query, and no container queries itself |
| `--glyph-md`, `--glyph-sm` | 16, 14 | a glyph beside text, sized with the text: a row's, an `Empty`'s, a table row's (md); a tile label's, a tray head's, a note's (sm). An `<svg>`'s size attribute does not follow the Interface size |

The `--space-*` steps themselves stay plain px: the gaps between a block's
own lines and controls (4 between a tile's lines, 8 between a row's
buttons or an inspector's rows) are a density that does not grow with the
Interface size, while the lines, the block paddings, the row densities and
the type do. At 160 % a dense widget's inner gaps read a little tighter
than the space around it, by design.

**Lines.** They are named by the inline direction, S for its start and E
for its end, and measured from a card's outer (border-box) edge:

- **S0 and E0**, the pane column. Every card, row of tiles, `PaneIndex` bar
  and widget frame spans it, and the `PaneHead`'s icon stands on S0. What
  stands in the pane's flow rather than in a card is on the column's lines
  too: a section header's label starts on S0 and its tag and actions end
  on E0, free text between cards (an intro line, a notice) starts on S0,
  and a `PaneIndex`'s first chip's box starts on S0.
- **S1**, 16 in: a row's icon (its glyph box starts there), the first
  character of anything in a card that is not a row (a note, a caption, a
  chart's axis, a widget's content), a `ScrollBox`'s head and foot, a
  table's first column.
- **S2**, 48 in: a row's label and hint, the hairlines between rows, a
  nested row's icon. A media list's S2 is 60.
- **Nested rows** are rows again: a nested row's S1 is its parent's S2, so
  its icon is at 48 and its text and hairline at 80, with no hairline
  between the parent and its first nested row.
- **E1**, 16 from the end: the end of every row control, a table's last
  column, a widget's toolbar.
- The card's 1 px border sits inside the inset. Its content padding is
  `calc(var(--layout-inset) - 1px)`, and a hairline starts
  `calc(var(--layout-text) - 1px)` into its row's padding box, so what is
  inside lands exactly on S1 and S2.
- A list inside a card (a `ScrollBox`, a `LogBox`, a `Timeline`) runs to
  the card's edges, its rows and lines on S1, S2 and E1.
- A two-column widget is `grid-template-columns: minmax(0, 1fr)
  var(--layout-aside)` with `--layout-gutter` between, the tops aligned and
  each column's content on its own S1 and E1. Under a 40rem container the
  aside goes below.
- On a narrow pane a control that wraps spans S2 to E1, and a switch stays
  at E1 on its label's line.
- A surface without cards (a dialog, a popover) has its own S0 and E0, its
  content edges: what is not in a card starts on S0 and ends on E0 (a
  dialog's fields, its buttons), and a card of rows inside it takes the
  lines above from its own edges.

```
S0  S1      S2      S2 of a nested row                    E1   E0
0   16      48      80                                     |    |
Section title                                               [Action]   header line: 32
                                                                    4
+---------------------------------------------------------------+   the card: S0 to E0
|   [i]     Row label                              [control]    |   setting row: min 52
|           Hint                                                |
|           ----------------------------------------------------|   hairline from S2
|   [i]     Row with nested rows                    [switch]    |
|           [i]     Nested row                      [switch]    |   nested row: min 44
|           ----------------------------------------------------|
|   A note or a caption starts on S1                            |   text block: 12 above, 12 below
+---------------------------------------------------------------+
                                                                    24
Next section                                                        the next header line
```

**Vertical rhythm.** From a pane's head down: its hairline, 16, the first
section's header line (32), 4, the card, 24, the next header line; a row
of tiles, 24, the next header line; a row of tiles, 12, a card without a
header of its own (Usage's chart, Maintenance's papers); a header, 4, a
toolbar, 12, its card (Backups' selector and Back up over the
timeline). A row takes 8 above and below its
content and its density's minimum, so a setting row with a label and a
hint on their line boxes is 8 + 20 + 16 + 8 = 52. A text block in a card
has 12 above and below. The pane (and the search layer over it) puts no
gap of its own between its children and a card no padding of its own
above and below them, so every distance is one of these tokens. A density
is a minimum, not a height: a row grows past it with its control or a
second line of hint. Spacing never animates. A jump lands its section's
header at `--layout-pane-top` (`scroll-margin-top`, block start).

**The kit, the reference composition.**

- `PaneHead`: a 32 px icon tile on S0, 12 to the title (which is at S0 +
  44), the title and the description in their type roles, 16 below the
  head, its hairline, then `--layout-head-gap`.
- A section header: its fixed line, the label on S0, the actions ending on
  E0 and 8 apart.
- A card: its border box on S0 and E0, `--radius-lg`, its content on the
  lines above.
- A row in a card: `grid-template-columns: var(--layout-icon) minmax(0,
  1fr) auto` with `--layout-gutter` between the columns,
  `padding-inline: calc(var(--layout-inset) - 1px)`, 8 above and below and
  its density's minimum; the icon at its slot's start, and on the label's
  first line (`align-self: start`, 2 down) when the row has a hint. A row
  without an icon starts its text on S1.
- A media row (`PersonRow`, a connection's card, an avatar): its 32 px mark
  on S1, at the top of its words (as an icon with a hint is), its text on
  60. A card that holds media rows and setting rows is a media card
  (`Section density="media"`): its setting rows take the media lead, the
  glyph centred in the 32 px slot and the words and the hairline on 60, so
  every row of the card stands on one text line.
- A frameless control at a row's end (a ghost link) is moved out by its
  padding and edge, so what it draws, not its box, ends on E1 with the
  framed controls above and below it.
- Tiles (`setStats`): `auto-fit` columns of `minmax(160px, 1fr)` with 12
  between in both directions, spanning S0 to E0. A tile has 12 above and
  below its content and 16 at its sides, so its text is on its own S1:
  first its icon and label, then its value, then its detail, 4 between the
  lines, each on a track the row's tiles share (`grid-template-rows:
  subgrid`), so a label that wraps moves its row's values down together,
  and the chevron or the filter mark 12 from the top and 16 from the end.
  A row of four tiles is four, two or one, never three over one.
- `ScrollBox`, `LogBox`, `Timeline`, `SearchSelect`, `Empty` and
  `FormNotice` keep to the same lines: heads and feet on S1 and E1, lines
  on S1 and S2, and an `Empty` in a card reads as a row (its icon on S1,
  its words on S2). A `PaneIndex` is in the pane's flow: its bar spans S0
  to E0 and its first chip's box starts on S0, the section titles' edge.
- A dialog (every `.reportModal`: a `SubDialog`, the confirm box, a plain
  modal): 24 of padding (16 under 36rem), its title and hint line in their
  type roles, 12 between blocks and 24 above the buttons, which stand 8
  apart and end on E1. A card of rows inside it takes the same lines.
- An inspector form (Toolbars' item card, a detail panel): a label column
  of `--layout-form-label` (160) on S1, the controls from S1 + 160 + 12.
  A tray inside a widget's card (the configurator's hidden items) has an
  inset of its own: its head on the tray's S1.
- Hit areas: a row's switch, and a lone small button in a row's control
  cell, take a 44 × 44 hit area (a pseudo-element), their look unchanged
  and no pointer media query ([Sizes and reveals](#sizes-and-reveals-css-asks-capability)).

**Logical properties.** A rule on the grid is written with logical
properties (`padding-inline`, `inset-inline-start`, `margin-inline-start`,
`text-align: start`), so the lines are the start and end they are named
for, and a right-to-left language costs nothing.

**Checks.** The `space` ratchet ([Ratchets](#ratchets)) holds every
stylesheet under `settings/` at no raw space and every other one to its
count. The browser step "settings: every pane keeps the layout grid"
(`tests/e2e/gridProbe.mjs`, run by settings.mjs) measures each pane: the
section labels on S0 and their last action ending on E0, free text in the
pane on S0, the row icons on S1, the row text on S2 (60 in a media list,
a parent's S2 for a nested row), the row controls ending on E1, the cards
on S0 and E0, the header line 32 tall, 4 to its card and 24 from the
card to the next header, and every row at least its density; the rows of
one card on one text line (S2 or S2m, never both), a frameless control by
what it draws, the data lines (a timeline's, a log's, a table's, a storage
breakdown's), a card that is one media row (Account's profile), a
sticky pane top that holds the pane head (Keyboard's bar, a
`.setStickyTop` with a `.setHead` in it) as the pane head, its icon on S0
and the head gap measured from its bottom, a
widget's own card (Toolbars' `.barCfg`: its blocks from S1 to E1), a
two-column `.setSplit` as one flow box, and a `PaneIndex`'s first chip's
box on S0. It reads the expected lines from the live `--layout-*`
values, within half a pixel times the Interface size, over every pane at
100 %, the densest (Server, Appearance, Tools & permissions, Usage) at
160 %, two in Chinese, and every pane at 390 px (no horizontal overflow,
S1 at 16), with Tools measured again with each tool's table open, Usage
with a month of calls and a plan (routed), and Integrations with two
groups of apps. An exception is named with its reason in the step, and
one that matches nothing fails it.

**Left for later.** The control heights onto the grid (36, 32, 28 and 32);
the Settings rail's row height and padding (the 21 admin panes must still
fit in 800 px); the share popover, the standby page and the kit's other
surfaces outside the dialog onto the type roles; a `Section` inside a
dialog (still the flat look: a label, a rule, a red-edged box) and a
dialog's flat rows onto its content edges; row hairlines in forced
colours.

### Ratchets

Three node tests hold the tokens and the conventions in place. Each may
only get better.

- **Contrast.** `node tools/themes.mjs` resolves tokens.css per theme the
  way a browser does. It prints text contrast for the pairs that matter:
  text on surface, page and hover; faint text; the hint role on a card, on
  the surface and on a hovered, selected and floating fill; the tone words
  (`--warn-text`, `--ok-text`, `--accent-text`) on a card and on the
  surface; the accent; the primary button's label. `tests/theme-contrast-baseline.json` records the pairs
  below WCAG AA. `tests/themes.test.mjs` fails when a change lowers any
  ratio or makes a passing pair fail, and holds the hint role and the tone
  words at 4.5:1 in every theme whatever the baseline says. After a
  deliberate improvement, `node tools/themes.mjs --baseline` records the
  new floor.
- **Raw values.** `tests/designTokens.test.mjs` scans every stylesheet
  under `src/` (tokens.css aside) for values that should be tokens: a
  colour literal, a pixel font size, a corner radius over 2 px, an
  elevation shadow, a z-index above 9, a transition's time under half a
  second or its easing written out (a bezier or keyword: a fade leaves it
  out, anything that moves takes an `--ease-*`), a font family other than
  `var(--font-sans)`, `var(--font-mono)` or `inherit`, or a raw space
  (the kind `space`, [Grid and alignment](#grid-and-alignment)). A raw
  space is a px or rem length over 2 px anywhere in a spacing value,
  inside `calc()`, `min()` or `max()` and in a `var()`'s fallback too. The
  spacing values are `padding`, `margin`, `gap` and every longhand of
  them, the logical ones included; `inset`, its longhands and
  `top`/`right`/`bottom`/`left`; `scroll-padding*` and `scroll-margin*`;
  and a custom property named for a space (one whose name holds `pad`,
  `gap`, `inset`, `indent`, `gutter` or `rule-at`). 0, `auto`, `%`, `em`,
  `ch`, `cq*`, a `calc()` of tokens and a 1–2 px hairline or nudge are
  fine; grid tracks, widths and heights are measures, not spaces, and
  `@keyframes` travel is motion. It fails when a file holds more of one
  kind than `tests/design-baseline.json` records, and lists the new
  offenders, twenty a file and then the command that lists the rest
  (`node tools/designTokens.mjs --list space settings/` lists one kind
  under one path). The stylesheets under `settings/` hold no raw space at
  all: a test of its own fails on the first one, and the baseline never
  records one for them. What is left is mostly the PDF page's own colours
  and the spacing of the stylesheets not yet on the grid. After a cleanup,
  `node tools/designTokens.mjs --baseline` records the lower floor.
- **Conventions.** `tests/uiConventions.test.mjs` scans every script and
  stylesheet under `src/` (tokens.css aside) for code that goes round a
  rule of this document:
  - a native `<select>`, or an `<input type="color">` outside
    `ColorPicker`;
  - an `onContextMenu` or `onDoubleClick` past press.js, or a touch
    handler;
  - a `pointerType`, `maxTouchPoints` or pointer media query past
    pointer.js;
  - an `<input type="file">` past `pickFiles`;
  - a text field's Enter that does not wait for `composing` (an input, a
    textarea, a contentEditable, or a component named `…Input` or
    `…Textarea` such as `AutoGrowTextarea` and `PasswordInput`), and a
    username field that capitalizes or corrects;
  - a text ×, an icon size off the scale, a `strokeWidth` on a sized icon;
  - a class a shared component renders, written by hand (`ctxMenuItem`,
    `popover`, `settingRow`…), and a `role="menu"` outside Menus.jsx;
  - an inline z-index, font size, radius or font family, and an `onWheel`
    that calls `preventDefault`;
  - in a stylesheet, a hover reveal that still takes a tap,
    `text-transform: uppercase`, `transition: all`, `font: inherit` on a
    control, a `:focus` border and an `accent-color` off the root.

  `tools/uiConventions.mjs` holds the rules, each with its fix and the
  section of this document it comes from. The module a rule points to is
  never counted, and the ink layer, where a pen draws and a finger scrolls,
  reads the pointer itself. The test fails when a file holds more breaks
  of a rule than `tests/ui-baseline.json` records, and lists them with the
  fix. `node tools/uiConventions.mjs --list [rule]` prints every break.
  After a fix, `node tools/uiConventions.mjs --baseline` records the lower
  floor. Some rules are heuristics: an Enter passed down as a prop
  (`onEnter`) or a CodeMirror keymap is not read, and a hover reveal is
  paired only within one stylesheet.

A value that is raw on purpose says why in a comment the scanner reads:
`/* ds-allow: why */` on its line, or `ds-allow-start: why` …
`ds-allow-end` around a block. Examples: the syntax palette, the
collaborator colours, the transfer illustration, the custom-colour
swatch's rainbow, a transition that follows the pointer. (The highlight and
ink colours are not in a stylesheet at all: they come from the account's
palette, `shared/model/palette.js`, as inline values.)

A convention broken on purpose says why the same way, and names its rule:
`ui-allow <rule>: why`. In a script the comment is a `//` line, a `/* */`
inside a tag or a `{/* */}`; in a stylesheet, a `/* */`. It covers its own
line, and the next line of code too when it stands alone on its line. A
break inside a multi-line tag counts on every line of the tag, so a
comment on any of them covers it. `ui-allow-start <rule>: why` …
`ui-allow-end` covers a block. The test
fails on an allow that names no rule, gives no reason or exempts nothing.
Examples: the layout's `PHONE_MQ`, the library's double-click open (a tap
opens where a click selects), the custom-colour swatch's native input, the
model picker's listbox drawn as menu rows, and the two portalled popovers.

### The desktop shell and the extension

The desktop shell's chrome and the browser extension's popup and options
page load their pages from disk and can't reach the frontend bundle. Each
keeps a committed copy of tokens.css and the Latin subset of Inter
(`desktop/ui/tokens.css` + `desktop/ui/fonts/`, `extension/tokens.css` +
`extension/fonts/`). `npm run copy-tokens` in `frontend/` refreshes them,
and `tests/themes.test.mjs` fails while a copy differs from its source.
`desktop/ui/theme.css` and `extension/popup.css` repeat this page's control
recipes (buttons, icon buttons, fields, the switch, the focus ring), and
their pages follow the same type, radius, icon and label rules. The
extension can't know the app's pinned theme, so `extension/theme.js` sets
Light or Dark from the OS before the stylesheets paint.

## One control set, everywhere

Reuse the unified classes; never invent a bespoke style for a control that
already exists. Bespoke CSS classes are for **layout only**.

| Class / component | Use for |
|---|---|
| `uiBtn` (+ `primary`, `ghost`, `danger`, `sm`, `iconSq`, `on`) | every button with a label, in the topbar too (there is no generic topbar button style); the hierarchy and sizes are under Buttons below |
| `ctlBtn` / `ctlBtnRow` / `pdfCtlBox` | the flat `--ctl-icon-btn` (29 px) icon buttons (a 16 px icon) of the PDF zoom column: `pdfCtlBox` = the elevated vertical box, `ctlBtnRow` = the same buttons laid flat with no box (chat header), `modeActive` = on, `danger` = destructive (red under the pointer or the keyboard's focus); `pdfCtlGroup` keeps a run of a box's buttons together (a guide anchor) without changing the layout. The zoom column of the PDF and the notebook viewer stands in the account's one Viewer tools order, by default the same buttons first in both (zoom out, zoom in, fit to width, the pen) and what only one viewer has after them; a hidden tool is a row of the ⋯ button that ends the column ([settings.md](settings.md#bars-order-and-modes)). **`ctlBtn` (frameless) is the DEFAULT style for any icon button** — new icon toolbars (e.g. the image tools) use it, not bespoke button styles |
| `uiClose` (+ `uiCloseSm`/`uiCloseLg`) | every × close button: round, `--ctl-close` 26 px (Sm 22 for chips and rows, Lg 31 for dialogs and panes) |
| `MenuButton` ([Menus.jsx](../../frontend/src/shared/ui/Menus.jsx)) | a row's or a card's "⋯": the visible way into the menu its right-click or held finger opens ([below](#one-behaviour-for-mouse-and-finger)) |
| `aiKeyInput` | every text/number/password input in dialogs and settings; in a settings row one width, and a list or a pair of fields on a line of its own (`Row wide`, [settings.md](settings.md#settings-primitives)) |
| `Palette` ([shared/ui/Palette.jsx](../../frontend/src/shared/ui/Palette.jsx)) / `PagePicker` ([library/PagePicker.jsx](../../frontend/src/library/PagePicker.jsx)) | every dialog that picks one thing from a long list by typing: a field near the top of the window, the options in sections under it (↑↓ go round, Enter takes, Esc closes), a line saying what a pick does and the keys, led by the `note` when the list cannot say it (quick open's file search under way, failed, or matching nothing). Quick open (Ctrl+P and the command palette) is one; `PagePicker` is the palette over library pages, with quick open's rows (`PageOption`, a sub-page naming the pages it is in) and its ranking: Move to page, Move into page, the PDF's link dialog. A new page picker is a `PagePicker`, never a list of its own |
| `switch` / `switchTrack` | every on/off toggle |
| `MenuSelect` / `ActionMenu` ([Menus.jsx](../../frontend/src/shared/ui/Menus.jsx)) | every dropdown: Codex-style pill trigger + checkmarked `ContextMenu`; a glyph for the choice goes in its options (`[value, label, Icon]`), never in `display`; an option's fourth element is its row's `trailing` hint after the label (the chat picker's muted "offline", amber "not ready") and its fifth the row's title, the row still pickable; `locked`, a sentence, shows the choice and takes none, the sentence each row's title (the composer's folder chip once the conversation has a turn); `actions` end the menu after a rule as plain rows (the folder chip's *Add folder…*), and an `ActionMenu` item that is `{heading}` alone heads a group of the rows after it (`MenuGroup`; the share popover's Copy as); `start` opens it from the trigger's left edge, for a trigger at a bar's start, and a `block` trigger's menu opens from its left edge too, at least as wide as the field (`minWidth`), never a fixed width hung from its far end; `ghost` draws the trigger frameless for a choice inside a line of text or a header (the chat's agent picker); `listbox(at)` opens a surface of the caller's at the menu's place instead of the checkmarked rows (the trigger then says `aria-haspopup` with `popup`, `"listbox"` by default): `TaskModelMenu` opens the model menu through it, a search box over a `ModelMenuList` whose star is a `ctlBtn` sized to `--ctl-icon-btn-xs` ([ai.md](ai.md#the-model-menu)), and the chat's model chip its panel, a `"dialog"` ([ai.md](ai.md#the-model-chip)). A choice no longer available turns the trigger amber (`--warn`), as a task row's missing model does (`.aiTaskMissing .uiSelectBtn`). No native `<select>` anywhere |
| `useMenuTrigger` ([Menus.jsx](../../frontend/src/shared/ui/Menus.jsx)) | the menus a toolbar's buttons open on the press, one at a time per toolbar: the recording player's mode and speed, the tool strip's More, Tool and Style, the selection menu's Style and Convert, a dock window header's actions and its "⋯" ([below](#menus-and-submenus), [Dock windows](#dock-windows)) |
| `MenuItem` / `MenuLabel` / `MenuGroup` / `MenuDivider` / `SubMenuItem` ([Menus.jsx](../../frontend/src/shared/ui/Menus.jsx)) | every row inside a menu, context or popover: icon column + ellipsizing label (+ `danger`, `trailing`, `keys`); `MenuGroup` a `MenuLabel` over the rows it heads, in a `group` it names; `MenuDivider` between groups. `SubMenuItem` is the nested flyout — hover-opened, safe-triangle guarded; a popover menu hosts one through `MenuScope` |
| `StopSlider` ([shared/ui/StopSlider.jsx](../../frontend/src/shared/ui/StopSlider.jsx)) | a choice of one among a few ordered steps (the chat's reasoning effort, [ai.md](ai.md#the-model-chip)): a thick rounded track filled up to a thumb a little larger than it, which glides to the stop picked, with a dot on each stop ahead (`marks`: only on those values, for a slider of many stops, Highlight matching's threshold); with none picked the track is bare. The control is a native range over the paint, so a press, a drag, a finger and the arrow keys work, and it says the stop's name; the thumb takes its focus ring. An unordered choice is a `Segmented`, a text budget a `BudgetSlider` (a popover's compact one a `CharSlider`), a small number a `Stepper` |
| `categoryTag`, `uiTag` | chips and small badges |
| `StateTag` ([shared/ui/StateTag.jsx](../../frontend/src/shared/ui/StateTag.jsx)) | a `uiTag` whose state changes while it is shown, a thread's turn of an agent (`comments.js` `turnChip`, on the thread and in the Comments window) and a work folder's agent at work in the page chip's card (`vaultState.js` `agentLine`), and a synced folder's keeper and sync on its row, card, Files window root and folder view heading (`vaultState.js` `folderKeeper`, `.keeperTag`): a spinner and `.shimmerText` while work is under way, its label through `MorphText`. `StateDetail` puts the state's `detail` (the agent's progress, why it failed, red then) on a line under what the tag is on, so nothing waits behind the tag's hover title. An agent at work is worded once, `vaultState.js` `agentWorking` ("Codex is working…", "Codex is working: Editing intro.tex"), which the desktop sync panel copies; an agent that cannot run is `.agentProblem` (`--warn`) wherever it is said, only the chosen agent's, but for the chat picker's "not ready" on each agent's row |
| `FormNotice` ([SettingsKit.jsx](../../frontend/src/settings/SettingsKit.jsx)) | the one line a settings pane, a form or a dialog says what failed or wants care: `tone` `error` (the default, `--danger`, `role="alert"`), `warn` (`--warn`) or `info` (muted), a Try again button after the words where one helps; `role="status"` on a warning or a note that appears on its own (Server › Plan's grace period after a sync), so it is heard too. It sits in the section the thing happened in, just above the actions it came from; a success goes to the status pill, never a line. The sign-in pages have their boxed `LoginError` / `LoginNotice` instead ([Sign-in and status pages](#sign-in-and-status-pages)) |
| `Stat` / `StatText` with `onClick` ([SettingsPaneKit.jsx](../../frontend/src/settings/SettingsPaneKit.jsx)) | a summary tile that leads to what it sums up (the section, the list filtered): a `<button>` in the tile's look, a quiet `ChevronRight` in its top corner at rest that steps forward on hover and focus, the hover fill and the focus ring of any control; its name is its label and value, then `actionLabel`. With `pressed` it is a filter tile (`aria-pressed`): off, a quiet ring sits in its corner, so a tile that filters differs at rest from one that only reads; on, the ring fills with a check and the tile takes the chosen look (`--bg-selected`, an `--accent` edge). Its edge is the choice's alone: a toned filter tile colours its value instead, so a warning never reads as chosen. A value may be parts, a toned part coloured (`[{text: "1 error", tone: "danger"}]`). Without `onClick` it stays a plain reading. A `data-setting` on it is the search and jump target (Usage's Shared tile); pressed tiles one of which is on at a time are a chart's tabs (Usage's Est. API spend, Tokens, Calls) |
| `PaneOverview` ([SettingsPaneKit.jsx](../../frontend/src/settings/SettingsPaneKit.jsx)) | a pane's summary tiles (Server's, Users') as a plain `Section` titled "Overview", so the pane's index starts at it: the tiles one `.setStats` row, `status` (a loading line, a notice) standing in their place while they are read or could not be, the heading kept |
| `ScrollBox` / `FilterField` ([settings/ScrollBox.jsx](../../frontend/src/settings/ScrollBox.jsx)) | every Settings list that can grow: past `boundAt` (8) lines a card of a bounded height (`maxHeight`, by default min(420 px, 55 % of the window); a fixed `height` for a log) that scrolls on its own, the wheel going on to the pane at its ends (no overscroll containment: Chromium would hold a wheel over a list with nothing left to scroll), its top edge fading where there is more above (`useScrollEdges`, shared/ui/scrollEdges.js, a mask) and its bottom edge casting `--scroll-shade` with a firmer hairline at the cut where more waits below, in a dark theme too; a shorter list is as tall as it is, never a scroller inside the pane's. A `head` over it and a `foot` under it stay put, the foot's `count` saying "12 of 50" while a filter hides some, a polite live region. `FilterField` is the search box a list puts in its head once it passes about 8 items: the magnifier, an `aiKeyInput`, a × once something is typed; Escape clears it before it closes anything. `Marked` marks the typed words as the settings search does. Its fill is a section card's and its content is `setRows`, so `Row`s in it look as a card's (padded, hairlines from their text, quiet icons): a managed list of rows, Citations › Your styles or the glossary, sits in a `plain` section with the box as its card; straight in a section's card it gives up its frame and is the card's list |
| `Timeline` / `TimelineDetail` ([settings/Timeline.jsx](../../frontend/src/settings/Timeline.jsx)) | a history, drawn as a git log draws one: one vertical `--border` rail through a column of dots, a dot per item toned by what it is (`accent` filled, `hollow` an accent ring, `warn` an amber diamond, `danger` a red ring, `muted` a dashed ring, `pending` a turning ring; a shape for each, not a colour alone), newest first under sticky month or day heads (the shared section label), one ~30 px line per item with a day column said only where the day changes, in a `ScrollBox`. It is a listbox: one line in the tab order, ↑↓ Home End PageUp PageDown move the selection, which is `--bg-selected` and enlarges its dot and scrolls into the box's view; lines rise in and leave as a row (`ListMotion`). `TimelineDetail` puts the selected item's `TimelinePanel` beside the list on a wide pane and unfolds it under its line (`Collapse`, a tinted well without a frame) on a narrow one, measured by its own width; with no item there is only its `empty` line, no count, legend or panel. Saved snapshots, server backups, a connection's changes |
| `SearchSelect` ([settings/SearchSelect.jsx](../../frontend/src/settings/SearchSelect.jsx)) | a choice of one among many (workspaces, accounts, connections): a `MenuSelect` trigger (block by default) showing the choice's name, its muted detail and its status, whose `listbox(at)` menu lists the options under group headings, each with its glyph, a trailing detail ("31 · Nov 26") and a status (a spinner, an amber or a red dot), and past 8 options a `FilterField` at its top that narrows them as one types, the matches marked. The keys are the model menu's: ↑↓ go round, Enter picks, Escape closes, the focus in the search box |
| `PaneIndex` ([settings/PaneIndex.jsx](../../frontend/src/settings/PaneIndex.jsx)) | a long Settings pane's sections as a slim bar of chips under its head, drawn by `PaneHead` for every pane with at least `INDEX_MIN` (3) card sections, read from the pane's own section headers (`usePaneSections`, on the pane's first paint; `PaneHead index={false}` opts out: the search results' head, and Keyboard, whose own bar already sticks under its head), sticky at the pane's top by the shared `setStickyTop` rule (settingsDialog.css, which Keyboard's bar takes too; a hairline once stuck), publishing `--set-stuck` on the scroller so the pane's other sticky things (a tool table's head, a timeline's detail panel) stand under it: the chip of the section in view lit by a pill that slides from chip to chip, a click scrolls the section up under the bar and focuses and marks its header, as a jump does; on a narrow pane the chips scroll sideways, never wrapping. One tab stop, ← → between the chips |
| `TileEditor` ([settings/TileEditor.jsx](../../frontend/src/settings/TileEditor.jsx)) | things a person arranges as tiles dragged between zones, as a phone's quick settings are edited (Settings › Toolbars' three bars and its text highlighters, [settings.md](settings.md#settings-primitives)): one card with an optional head, a read-only picture beside or over the zones, the zones (a box each, the hidden one a dashed tray) of wrapping tile grids, a caption and an editor of the selected tile (`.tileForm`, an inspector form). A tile is a glyph in a round over its label, the same in every zone, dashed for an auto item, faded for what does not apply, a badge at its corner; a zone's fixed tiles are muted and out of the drag. A hold drags a tile (`useDragOrder` `zones`, the tiles `touch-action: pan-y` so a swipe scrolls), a refusing zone dims and says why; a tap opens the tile's menu (the caller's rows, a move to each other zone, Move earlier / later) or selects it. Each zone a listbox, one tab stop: arrows walk, Alt+arrows move (↑ ↓ to the zone before or after), Shift+F10 the menu, each move said in a live region. `BarConfigurator` ([settings/BarConfigurator.jsx](../../frontend/src/settings/BarConfigurator.jsx)) is its adapter for a `defineBar` bar: the Preview `Segmented` that decides the zones (one pane, side by side, phone; per viewer), the bar's miniature, `bar.drop` as the one edit and `barItemRows` (app/barItemMenu.jsx, App's right-click menu's rows too) in the tile's menu. The frame is `data-frame`, never an app class name |
| `BudgetSlider` ([settings/BudgetSlider.jsx](../../frontend/src/settings/BudgetSlider.jsx)) | a text budget read in pages (Settings › Chat › What a message reads): a log-scaled native range over 100 … 1,000,000 characters that snaps to round numbers, "≈ 33 pages" beside it in a readout of one width (so the tracks of a card line up), and the exact characters in the kit's `UnitInput`, which commits on blur or Enter; no marks on the track (a preset is the row that sets it); the range says the pages and the characters, both controls named by `label`. The scale is `settings/charBudget.js`'s, which the chat popover's compact `CharSlider` (SettingsKit) shares |
| `KeyCaps` / `KeyBinding` ([shared/ui/KeyCaps.jsx](../../frontend/src/shared/ui/KeyCaps.jsx), shared with the guide; `KeyBinding`, `KeyFinder` and `ShortcutGroup` in [ShortcutBrowser.jsx](../../frontend/src/settings/ShortcutBrowser.jsx), the Keyboard pane's lazy module) | a keyboard chord as `.keyCap` key caps; `KeyBinding` is the rebindable version (click, press the new keys; reset button when changed), `KeyFinder` records a chord to find what answers to it, `ShortcutGroup` a heading that folds its card of rows — [hotkeys.md](hotkeys.md) |
| `ColorPicker` ([shared/ui/ColorPicker.jsx](../../frontend/src/shared/ui/ColorPicker.jsx)) | a colour with alpha, where the native `<input type="color">` (no alpha, a different dialog per browser) will not do: a saturation / value square, a hue bar and an alpha bar (any pointer drags, arrow keys step; `role="slider"`), a preview over a checkerboard, a hex field that takes `#rrggbbaa`, an opacity field in percent, and the eyedropper where `window.EyeDropper` exists. Controlled, `{hex, alpha}`; its gradients are inline, so the stylesheet keeps no raw colours. Appearance › Colors' swatch editor ([settings.md](settings.md)); the tool strip's custom-colour swatch keeps the native input |
| `popoverAnchor` | the `position: relative; inline-flex` wrapper every popover trigger sits in (`data-popover="…"` on the same element) — never inline that style |
| `Section`'s `scope` tag (`.setScope`, [settings.md](settings.md)) | where a settings section's values live, at the right end of its label line, on every section of preferences, at rest too: a 14 px muted icon and a word in the small caption size, a browser section's monitor and "browser", an account section's person and "account" (a cloud once synced with Gamma Cloud), and in their place what is happening to the values (spinning refresh *saving*, warning *not saved* or *not synced*, the warning the only colour). The sentence is the hover `title` and `aria-label`, never text |
| `Section` in the Settings panes, a card ([settings.md](settings.md#settings-primitives)) | the section's title above (the pane section title, on S0), its tag and action on that line's right, then its rows grouped in one `--radius-lg` card (`.setGroup`: `--bg-block` fill, `--border-subtle` edge), divided by hairlines that start at the rows' text; a row at any depth in a card with the shared hover fill edge to edge (the card's corners on its first and last row) and its icon without a tile, a widget's own list of rows the card's with `setRows`, a list's box in a card without a frame of its own. `plain` drops the card for a widget that is its own surface; `fold` makes the title the button that folds the card (`.setFoldBtn`, the chevron at the line's end; Keyboard's groups); outside the dialog's panes (popovers, pages, editor dialogs) a `Section` stays flat: a label and a hairline rule over its rows |
| `Empty` / `Caption` ([SettingsKit.jsx](../../frontend/src/settings/SettingsKit.jsx), `Caption` in [SettingsPaneKit.jsx](../../frontend/src/settings/SettingsPaneKit.jsx)) | `Empty`: a list or a section with nothing yet, its glyph and one sentence (`loading`: fading in after a moment), an `action` button after it; in a section's card or a list's box it reads as a row: the glyph in the icon column at a row glyph's strength, the words in a row label's size and colour, a `.settingDesc` child as the hint line, the action at the line's end and a button among the words at its own width (a loading line stays muted); centred only where it stands alone (a popover, the search results). A widget with nothing to show is that line alone, not its filters, count or detail. `Caption`: an instruction a widget gives ("Select a button to change it", "Nothing hidden"), the rows' hint voice (`settingDesc`) on one line, never a box |

Diagram previews (Mermaid and SVG) in notes and chat use the shared
component and toolbar described in [diagrams.md](diagrams.md). The toolbar
is the note image's strip of `ctlBtn` icon buttons, shown on hover and
while the object is selected, and the diagram resizes with the same
two-sided grips as an image (`shared/ui/ResizeGrip.jsx`). A Mermaid diagram
follows the color scheme; an SVG drawing keeps a white page in every theme,
like a picture.

Rendered note HTML is untrusted, including collaborative notes and imports.
`editor/noteSanitize.js` runs `rehype-sanitize` after `rehype-raw` and before
KaTeX. It removes executable documents, forms, global styles and event
handlers; IDs are prefixed to prevent DOM clobbering. The schema keeps
callouts, task lists, tables, image sizes, internal links and diagram-fence
metadata. Spans retain only text/background colors, not arbitrary CSS.
KaTeX adds its own generated MathML and styles after this boundary. Test
with `node --test tests/noteSanitize.test.mjs` and
`node tests/e2e/markdownSecurity.mjs` from `frontend/`.

### Buttons

One hierarchy, the same on every surface:

| Class | Look | Use |
|---|---|---|
| `uiBtn primary` | solid accent fill | the one main action of a surface (Save, Copy link, Invite, Log in) |
| `uiBtn` | the secondary button: a bordered rect on the elevated surface with `--shadow-1` | every other action |
| `uiBtn ghost` | no frame or fill until hover | tertiary actions: a toolbar's text button, "Set up AI…" |
| `uiBtn danger` | outlined, red at rest | a destructive action beside others (Delete…, Leave…, Stop sharing, Remove) |
| `uiBtn primary danger` | solid red | the confirming click of a destructive action |

Sizes are the control tokens ([Scales](#scales)): the default is
`--ctl-btn` (35 px) tall, `sm` `--ctl-btn-sm` (31; settings rows, popovers,
toolbars); `iconSq` is a square at the same heights. `ctlBtn` is the
frameless `--ctl-icon-btn` (29 px) icon button, `uiClose` the round × (22 /
26 / 31). Buttons and fields
take `--radius-md`, icon buttons and chips `--radius-sm`. States: hover
`--bg-hover`, pressed `--bg-active`, while the frameless ones, `ghost` and
`ctlBtn`, hover at `--bg-active`, so they still show on a row the pointer
lights with `--bg-hover`; `on` (a chosen option) `--bg-selected`
with an accent border, disabled the faint text colour with no lift (a filled
button fades as a whole). Native checkboxes, radios and ranges take the
accent from one `accent-color` on the root.

### Alt variants

A control whose Alt+click does something else shows that variant while Alt
is held over it, so the outcome is visible before the click lands.
`useAltVariant()` ([altVariant.js](../../frontend/src/shared/ui/altVariant.js))
reports Alt held under the pointer or the keyboard's focus, and nowhere
else, so an Alt held over the PDF (the translation peek) restyles nothing.
An Alt already down when the control engages counts: the window's key
events keep whether it is, for the render a pointer's arrival waits on.
The control swaps its icon for the variant's; a destructive variant adds
`danger` and takes its own name and `title`. The click still reads
`e.altKey`. The chat header's New chat, which becomes Discard chat, is the
model.

### Icons

Icons are the one stroke set in `shared/ui/Icons.jsx` (lucide-style, a 24
grid). Three sizes: **14** inline with text (chips, menu rows, a label's
glyph), **16** in buttons and toolbars (the default; an `iconSq` or `ctlBtn`
button's icon), **20** in pane headers, empty states and card tiles; 48 is
for illustrations. A few 9–10 px glyphs stay where they sit inside a badge
or a chip smaller than the text (a token count's arrows, a chip's folder).
The stroke is drawn at 1.6 px whatever the size: `Icon` sets `strokeWidth`
to `1.6 × 24 / size` (`iconStroke`), so a 14 and a 20 beside each other look
equally heavy; a check mark is a touch heavier (`weight` 2). Pass
`strokeWidth` only for an icon sized by CSS (`size={null}`). A close button
is `uiClose` with an `XIcon` inside (14, inline with the title it closes;
16 in `uiCloseLg`), never a text ×. The conventions ratchet
([Ratchets](#ratchets)) counts a size off this scale, a `strokeWidth` on a
sized icon and a text ×, on any `…Icon` component and on a glyph picked into
a plain `Icon` (`const Icon = agentKindIcon(kind)`). The one exception to
the stroke set is an AI provider's logo (`ai/ProviderLogo.jsx`), the
brand's own filled mark at these sizes, its colours lifted on a dark
scheme ([ai.md](ai.md#other-services)). A synced folder's file
and directory icons are drawn in the same stroke, a mark per kind on the
file sheet or the folder ([File icons](#file-icons)).

### Section labels

Panel and section names (dock titles, Library, Recently viewed, Pinned, the
popover, search and menu section captions, the
handwriting strip's option-row captions) share
one rule in app.css (the `:where()` label list): sentence case,
`--fs-xs`, weight 600, `--text-secondary` (dock titles a step up,
`--fs-sm`). A Settings section's label (`.setSectionLabel`, an `h3`, over
its card or a flat section's rule: the share popover, a dialog's section)
is on that list; over a card in a Settings pane it is the pane section
title, a step up (`--fs-md` / `--lh-label`, on S0: [Grid and
alignment](#grid-and-alignment)), and a flat section's keeps the 12 px
label. The rail's group captions are on the list too, on `--bg-page`,
where `--text-dim` would not read 4.5:1 ([Type](#type), contrast).
Labels get no `text-transform: uppercase` or letter-spacing: the text keeps
its own case, so only acronyms ("PDF") are capitals. The conventions
ratchet counts every `uppercase` left. A new label class joins
that list and keeps only its layout in its own rule. The shared rule is a
`:where()` list, defaults with no weight in the cascade, so a component's
own rule on the label always wins; a colour or weight set on the label's
parent does not reach the label, which carries the shared rule itself, so
a component styles the label element. The kind label on a card
("Page", "PDF") is the small muted version: `--fs-2xs`, weight 500,
`--text-muted`; in the list it is a plain muted column.

### Keyboard focus

- **One ring**: every button, link, summary, `role="button"`, checkbox,
  radio, range and tabbable element shows `outline: 2px solid
  var(--focus-ring)` (the theme's accent) at a 2 px offset on
  `:focus-visible`, so mouse clicks never show it. The rule sits in the
  primitives layer of app.css with only `:focus-visible`'s specificity:
  a widget that draws its own focus overrides it (the switch's track, the
  key chip, a shape handle's dot, rows that highlight like `.chatHistRow`).
  A control hidden over another takes the ring there: the custom-colour
  swatch rings itself for its invisible native picker
  (`.inkCustomColor:has(input:focus-visible)`).
  Rows that fill a list (menu items, popover items, search results, the
  Settings rail, the Files window's tree) draw it inside
  (`outline-offset: -2px`), where the list can't clip it.
- **A tree** is a WAI-ARIA `role="tree"` with a roving `tabIndex`: exactly
  one row is in the tab order (the one the keys were last on, else the
  selected row, else the first), so Tab reaches the tree and leaves it in
  one step, and a row focused by a press is where the arrows move from.
  ↑↓ move (no wrap), Home/End go to the ends, → opens a folder or moves
  into it, ← closes it or moves to its parent, Enter opens a file or opens
  and closes a folder, Space selects, Shift+F10 or the menu key opens the
  row's menu at the row. Chords with Alt, Ctrl or ⌘ pass through (Alt+←
  is Back). The trees are the Files window's (`explorer/FileTree.jsx`),
  a synced folder's folder view (`explorer/FolderTree.jsx`) and the folder
  browser (`explorer/FolderBrowser.jsx`), all with the keys and the focus
  of `explorer/useTree.js` (`fileTree.js` `keyAction`) ([Trees](#trees));
  a new tree takes the same. No typeahead
  yet.
- **Fields** show focus as the accent border plus a 3 px `--accent-bg` halo,
  on click and keyboard alike. The field list is next to the ring rule. A
  field inside a framing box (`.searchInputWrap`, `.homeFindBox`,
  `.pdfPageWidget`, `.chatComposer`) leaves the halo to the box
  (`:focus-within`). A new field joins that list instead of writing its own
  `:focus` border.
- **Hover-revealed controls reveal on focus too.** Every rule that shows a
  control on hover (`opacity`/`visibility`) has a twin for the control's own
  `:focus-visible` (or the row's `:focus-within` when the row holds the
  focus), so the ring never lands on something invisible. Where nothing
  hovers the control is shown at rest instead
  ([below](#one-behaviour-for-mouse-and-finger)).
- `outline: none` only on an element that has its own focus style, or on a
  borderless inline editor where the caret is the focus (the block editor,
  the chat bubble edit, the label input, table cells, which are outlined
  while edited).

### Interface size and text size

**Interface size** (Settings → Appearance, `gamma-ui-scale`, a `Stepper`
over the `UI_SCALE` range in `app/prefDefs.js`, 70–160 % in 10 % steps)
scales both interface text and controls. `index.html` applies the stored
value before first paint and App.jsx keeps it in sync. PDF page geometry and
its text layer keep their own zoom.

- The `--fs-*` sizes multiply by `--ui-font-scale`, inherited from
  `--ui-scale`.
- Controls (buttons, summaries, button roles and the shared control classes)
  use CSS `zoom` for their box, text and icon. They reset `--ui-font-scale`
  to 1, so the text scales once. Nested controls reset `zoom` to 1 as well.
- A custom property resolves its `var()`s where it is declared, so tokens.css
  declares the `--fs-*` sizes, the type roles' line boxes and the
  `--layout-*` lines a second time on the same control selector. A
  control's `var(--fs-sm)` is then 13 px before the zoom, and a clickable
  tile's `var(--layout-inset)` 16 px, so it lands on the lines of the div
  beside it ([Grid and alignment](#grid-and-alignment)).
- A control that takes its parent's type writes `font-family: inherit` (and
  weight), not `font: inherit`, and leaves its size to the control reset
  (its parent's size, scaled once) or gives it a `--fs-*` token. The
  shorthand and `font-size: inherit` copy the parent's already scaled size
  and zoom it a second time, as `line-height: inherit` does a parent's
  `--lh-*` line box: a control's line height is a `--lh-*` token or
  unitless. uiConventions' `inherit-size` holds every stylesheet to it;
  a rule that sizes no zoomed control (a span, a field) says so in a
  `ui-allow`.
- A box that holds controls (a popover, a menu) keeps its pixel widths
  while its rows zoom. Where the rows have to fit, the width multiplies by
  `--ui-scale` (the account menu's `min-width`), and a row gives up its
  least important text first: the workspace row ellipsizes its meta, never
  the name.
- PDF-coordinate positioning stays on an unscaled wrapper with the control
  inside it (`pdfNoteAnchor` / `pdfNoteBadge`). Zooming the positioned
  element would scale its offsets too, and it would drift off the highlight.

**Text size** is per panel and per session: Ctrl/⌘+scroll over the notes
list or the chat transcript. `useTextScale` (`shared/ui/Widgets.jsx`) owns
it, as a native non-passive wheel listener: React's `onWheel` can't
`preventDefault`, and the browser would zoom the page. Each ~40 px of
accumulated delta is one ×1.1 step, so mouse notches and trackpad pinches
both land on whole steps. It is clamped to 0.6–2.5 and snaps back onto
100 %. The scale goes on the panel as the `--text-scale` custom property,
which the base font sizes multiply in: `.blockRendered`, `.blockEditor`,
`.blockEditorCm .cm-scroller`, `.chatBubble`. A transient `.textScaleBadge`
pill (the panel's first child, sticky, zero height) reads out the
percentage. Nothing is stored: reload resets it. On the home library the
gesture is left to the browser.

### Zoom gestures in a viewer

The viewport meta turns the browser's own zoom off, so a viewer that zooms
reads the gestures itself. Both gestures come from one place,
`shared/lib/viewerZoom.js`, so the PDF's pages and the notebook's sheets
zoom the same way. The `wheel` listener is native and non-passive:
React's root listener is passive, so the `preventDefault` that stops the
browser zooming the page would not work from an `onWheel` prop.

**Ctrl/⌘ + wheel** (also what a trackpad pinch reports) zooms by
`e^(-deltaY · 0.0015)` per event, so a notch is a fixed ratio whatever the
device reports in pixels. Firefox's line-mode deltas are converted first.
The scale compounds on the module's own `live` value, not on the committed
scale, which is a frame or two behind. The dispatch is coalesced to one per
frame, because every commit re-lays-out every page. A viewer pushes its
committed scale back in with `sync()`. That is ignored while a dispatch is
in flight: the events that arrived since are already in `live`, and
overwriting it dropped them (a 6-notch train zoomed about 3 notches' worth).

**Two fingers** pinch to zoom and drag to pan. The pinch does not commit
while they are down: it previews as a CSS transform on the content layer,
compositing only, so it is blurry until they lift, like every native PDF
app. A commit per move event is more re-layout than a tablet keeps up with.
The layer must be the scroller's first in-flow child with
`transform-origin: 0 0`, which is what the math assumes. `preventDefault`
on the two-finger move blocks native scrolling along with the browser's
zoom, so panning is the caller's job too: fingers held the same distance
apart are a drag, and the commit gets the midpoint's travel to move the
view by.

Each viewer supplies only the two commits, since anchoring depends on its
layout. The PDF's re-bases scroll and lets its zoom-anchor effect re-place
the point (`pdf/PdfViewer.jsx`). The notebook's names the sheet and the
fraction of it to hold ([notebooks.md](notebooks.md)). The picture's
(`documents/viewers/FileViews.jsx` `ImageViewer`) holds the point of the
picture under the cursor or under the fingers' midpoint, in the picture's
own pixels, and puts it back there at the new scale; a fit ("page-width",
the PDF's word) is `comments/marginLayout.js fitBeside`: the whole picture
within the pane, never enlarged by fitting, and beside the comment column
while the document has cards, which the PDF's fit-width never leaves room
for. A resize at fit refits.

**How the committed scale reaches the content.** A commit renders the
viewer, never its pages or sheets:

- The viewer writes the scale as `--viewer-scale` (`SCALE_VAR` in
  `viewerZoom.js`) on its content layer, `.pdfZoomLayer`, `.nbColumn` or
  `.imgLayer`.
- `registerScaleVar` (`viewerZoom.js`, run as the first viewer installs
  its gestures) registers it with `CSS.registerProperty` as a `<number>`
  that does not inherit. An inherited custom property restyles every
  element under the layer each time it changes, every text-layer span and
  ink path, which costs more than the renders it saves.
- What sizes with the zoom picks the variable up with
  `--viewer-scale: inherit`: a page box, a sheet, a picture's box
  (`.imgBox`), a built text layer, a translation layer. Anything else that
  reads it gets 1, silently.
- Each of those carries an inline style written by script: React's `style`
  or the text layer's build. WebKit's matched-properties cache gives an
  element with no inline style, or only one parsed from markup, the value
  it was first styled with, so its `inherit` never follows the layer.
  Chromium and Firefox follow in every case. `registerScaleVar` first
  checks that an `inherit` written that way follows its parent, and leaves
  the variable inheriting where it does not, or where the browser has no
  `CSS.registerProperty`: slower per frame, and the same picture.
- A box is `scaledPx(w)`, `calc(var(--viewer-scale) * wpx)`. A text layer
  is `scale(var(--viewer-scale))`.
- Everything placed on a page is a percentage of its box: highlights, note
  badges, link boxes, find marks, the review ghost, a pending area.
- No page or sheet takes the scale as a prop. The PDF's pages in
  comment-margin mode are the exception: the card column's offset is
  worked out in px.
- Code inside a page that needs the scale as a number reads the viewer's
  `pdf/pageScale.js`. `get()` is the live value, which the raster reads.
  `rest()` is the value once the zoom has stopped for `ZOOM_SETTLE_MS`,
  at which the text layer is re-measured. The translation layer needs
  neither: it is laid out once at its reference scale, and its one
  transform reads `--viewer-scale` (`pdf/TransOverlay.jsx`).

### Fullscreen on touch devices

The fullscreen button asks for native fullscreen first. App fullscreen
(`.app.pseudoFullscreen` + `html.appFocusFullscreen`) is the fallback when
the Fullscreen API is missing (iOS Safari) or rejects the request. It hides
the app bars, confines overscroll, and exits through the same button or
Escape; the browser's own bars may stay visible. The button handles a
stationary touch release itself, because a mobile browser may omit the
compatibility click after a scroll. The click that does follow is consumed,
so one tap cannot toggle twice. Mouse and keyboard keep the plain click path.

### Menus and submenus

Every cursor-anchored menu is a `ContextMenu`. It measures itself and is
clamped inside the viewport; `anchorRight` / `anchorBottom` take the point
as its right or bottom edge, `flipY` is the other side of what it opens
from, taken when its own side has no room, and `bounds` a band it stays in
([below](#menus-and-popups-open-in-place)). Every row inside one
is a `MenuItem` (icon column, ellipsizing label, optional `trailing` node or
`keys` — the row's shortcut, e.g. the page menu's Enter / F2 / Del —
`danger` for destructive actions). Groups of rows are separated by
`MenuDivider`; `menuGroups(...groups)` drops empty groups and puts one
divider between the rest, so a menu a viewer sees half of has no doubled
rule. A menu or flyout none of whose rows has a glyph keeps no empty icon
column (one rule in app.css): its labels start at the rows' own padding.
A flyout drawn inline in the phone's sheet keeps the column the sheet's
rows have, so its rows stay indented under their row's label. A `MenuSelect` longer than it can show opens
scrolled to its checked row, in its middle (a style far down its class). Popover menus use the same rows: the topbar's account, View and Add
menus and the page header's Document popover. The account, View and
Document menus render their panel as a `MenuScope` (the flyout state and
the menu role a `ContextMenu` carries), so a flyout among their rows is a
`SubMenuItem` like any other; the Add popover, whose rows sit under its URL
field, keeps a plain panel. A
click on a flyout's trigger opens it and never toggles it shut. A row that opens a nested list is a
`SubMenuItem` — it renders its panel *inside* the parent menu's DOM (a
portalled panel would sit outside the parent's outside-pointerdown test, and
the parent would dismiss itself before a click on a flyout row could land),
flips to the other side and clamps vertically when the viewport is tight,
and with room on neither side (a phone's width) opens over its own menu,
under its row and inside the window (`flyoutPlace` in placement.js).
In the compact shell's More sheet a flyout opens inline under its row
instead (`.phoneBottomBar .popover .ctxSubMenu`): beside it, the sheet's
own scroll box would clip it. An open menu takes Escape first, on the
capture phase. So Escape in a dropdown inside a dialog or a popover closes
only the dropdown. A `ContextMenu` rendered inside another one's rows
(the handwriting selection menu's Style picker and its Convert button
each open one) is a part of that menu: a press in it never dismisses the
menu it came from, and Escape closes it first (`NestCtx` in Menus.jsx).

A page's citation rows are one group of the page menu (`menuGroups`),
shown only where an acted-on page has a record, after Copy to workspace
and before Copy link (`citations/CitationMenuRows.jsx`,
[citations.md](citations.md#the-menus-and-the-commands)): Copy citation
(only while Quick Copy is the style), Copy bibliography under the Quick
Copy format's label, then a Copy as flyout in labelled groups (Formats,
Cite keys, Your styles with the default marked, Other styles). Copy
citation and every surface that makes or sets a citation take the
quotation-mark glyph (`QuoteMarkIcon`); a quote block takes the lines
and bar (`TextQuoteIcon`). The rows carry the commands' chords where
they act on what the commands do: opened on the library's own rows, whose
selection the commands copy. A folder's menu has the same group, without
Copy citation, after its Export… group, where a paper filed in the folder
or below it has a record.

A menu a toolbar's button opens comes from `useMenuTrigger({side})`
(Menus.jsx). It opens on the button's press, as a native menu does, not on
the click that follows (`triggerPress`, [below](#gestures-shareduipressjs)).
A primary press opens or closes it: a mouse's left button, a finger or a
pen. The click after the press does nothing. A click no press led to
(Enter or Space on the focused button) toggles the menu too. While the
recording player is open, Space plays and pauses wherever the focus is
outside a text field ([recording.md](recording.md)), so then only Enter
opens these menus from the keyboard. The press takes the button's tooltip
away (`InkTooltips`), and the menu comes in the same frame.

One hook holds the menus of one toolbar, one open at a time.
`trigger(kind)` is a button's props: its id, the press, the keyboard's
click, `aria-haspopup="menu"` and `aria-expanded`. `menu` is the open
menu's `ContextMenu` props, which name it by its button
(`aria-labelledby`). `close()` is what a row calls before it acts. The
pressed button is the open menu's `ignoreRef`, so a press on it closes the
menu rather than closing and reopening it. A press on another button of
the toolbar swaps the menus: the open menu's outside press queues its
close first, so the new kind opens. `side` (`"below"` or `"above"`)
places the menus from their buttons, each by its button's left edge
(`menuAnchor`, [below](#menus-and-popups-open-in-place)).

The menu is rendered outside any `InkTooltips` host. React bubbles a
portal's events up to the host, which would raise a tooltip for every row
the pointer crosses. Nothing moves the focus: the menu takes none, so
after Escape closes it the focus is where it was (on the button, when the
keyboard opened it). The recording player's mode and speed menus open
above the bar. The tool strip's More, Tool and Style menus and the
selection menu's Style and Convert menus open below their buttons. Each
takes its button's other side when its own has no room and that one has
(`menuAnchor`'s `flipY`). `MenuSelect` and `ActionMenu` open on the click
(`useDropdown`), and `MenuButton` is a row's stand-in for its right-click
menu ([below](#menubutton)).

To assistive technology a menu is WAI-ARIA's
[menu](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/). The element
around its rows, the `MenuScope`, has `role="menu"`: every `ContextMenu`
and the account, View and Document menus. A menu is vertical, the role's
default, so nothing sets `aria-orientation`. Inside a menu a `MenuItem` is
a `menuitem` and a `MenuDivider` a `separator`. A row whose check the
row itself sets passes its own role with `aria-checked`. A toggle is a
`menuitemcheckbox` (the View menu's windows, a page's labels, the strip
More's Ruler, Shapes and Zoom window). One of a set is a `menuitemradio`
(`MenuSelect`'s choices, the account menu's workspaces, the player's mode
and speed, the Style menu's brushes, a strip highlighter's colour groups,
a `Segmented` inside a menu). A
`MenuSelect` with headings puts each set of radios in a `group` named by
its heading, and a heading over action rows heads a `group` of them as
well. Both are a `MenuGroup`: a `MenuSelect`'s heading and sections, an
`ActionMenu`'s `{heading}` items, the Copy as ▸ flyout's Formats, Cite
keys and styles. In Move to folder (a page's) and Move to (a folder's) a check
marks the folder it is in. That is no state the row sets, so the row stays
a `menuitem`, and its title says so.

Every other control in a menu is a `menuitem` too: the account card, a
notice's link and the highlight menu's colours. No other role stands
between an item and its menu or group, so a notice is no `status` region
there, and its sentence describes its link. The one control that is no
item is the page menu's "New label…" field, a text box in the labels
flyout, which the menu role has no place for. A flyout is a menu of its
own inside its row's wrapper, as the pattern nests a submenu. So a
flyout's rows sit in two menus and every other row in exactly one. No
element adds a second `role="menu"` around rows that already have one.
Outside a menu (a dialog's list, the Add popover, a settings popover) a
`MenuItem` stays a plain button. Rows of one choice there are radios in a
`radiogroup` instead, the checked one the group's Tab stop and the arrow
keys moving the choice (the selection popup's colour groups, the same
`GroupRows` as the strip menu's flyout). A `ContextMenu` that holds something
else passes `role="none"`: the handwriting selection menu and the text
box menu are toolbars, and the model picker's list is a listbox. The
selection menu's Style picker and its Convert button each open a menu of
their own, portalled outside that toolbar.

A menu is named by what opens it. `MenuSelect`, `ActionMenu`, a flyout
and every `useMenuTrigger` menu (the player's mode and speed, the strip's
More and Tool, the selection menu's Convert, a dock window header's
action menus and its "⋯") point `aria-labelledby` at their button or
row. Another menu with a button of its own takes that button's name as
its `aria-label` (Account & settings, View, Document, Translate, Comment
actions, Recording actions, Table options). The Style menu is named Pen style, not by its picker, whose
name is the brush it shows. A context menu opens at the pointer, on a
right-click, a held finger or a row's "⋯" standing in for them. No
control of its own names it, so it goes without a name, as a native
context menu does. The dropdowns' buttons, every `useMenuTrigger`
button (the chat's Export among them), a flyout's row and the account,
View and Document buttons say `aria-haspopup="menu"` and `aria-expanded`. A `MenuButton` says
`aria-haspopup` alone. The roles change neither the keyboard nor the
focus. The rows are Tab stops, and the pattern's arrow keys and its focus
moving into an opening menu are not built. The browser suite's
`assertMenuRoles` (harness.mjs) reads an open menu this way. The last
step of `touch.mjs` calls it, and so do the handwriting and replay steps
that open the strip's, the selection's and the player's menus.

A menu that lists commands lists their ids: `CommandMenuItem`
(`app/CommandMenuItem.jsx`) draws a catalog command ([hotkeys.md](hotkeys.md))
as a `MenuItem` with its label, its glyph (`app/commandIcons.jsx`) and the
key this account gave it. The row is greyed while the command's `when`
fails, with `disabledTitle` as its title then (the reason it does not
apply). It runs the command with the context its key runs it with and
then tells `onRun` (a menu that closes itself). Any other prop is the
row's, and an id the catalog does not know renders nothing. The View menu's Undo, Redo, Go to page and
Command palette are such rows: the way to them without a keyboard. So are
the translate button's Translate this page, Translate whole document and
its show-or-hide toggle, which `label` and `icon` name for what it does
now (Show original, Show translation) while the key stays the command's.

Submenus open on hover, and the hover-switching is guarded by
[menuAim.js](../../frontend/src/shared/ui/menuAim.js): while a flyout is open, a
pointer move that stays inside the triangle from the cursor's recent position
to the flyout's near edge counts as "aiming at the flyout", and the hover
change it would cause is held until the aim breaks or the cursor stops. That
is what lets a diagonal move into the flyout pass over the rows below the
trigger without closing it. The module is plain geometry plus a `useMenuAim`
hook (`setTarget` / `guard` / `keep`) — any other menu surface can adopt it
without going through `shared/ui/Menus.jsx`. The triangle's base is the
panel's edge facing the cursor: a side edge for a flyout, the top or bottom
edge for a hover card under or over its anchor. A link's card
(`LinkHover`, shared/ui/LinkCard.jsx: a citation pill's, a page link's, a
web link's) is such a card: leaving the link for it holds the close while
the pointer heads into the card, so the card's buttons can be clicked.
So is a (?)'s hover card (`HelpCard`, help/HelpCard.jsx, under or over its
button, [help.md](help.md#the-hover-card-helpcardjsx)). A move that lands inside the panel keeps it, and `active: false` stops the
hook from tracking the pointer while nothing is open.

### Menus and popups open in place

A floating surface is first seen where it stays: never on one side of its
anchor and then the other, never over its button and then above it, never
grown in place and then moved. A surface placed from its own size knows
that size only once it is laid out, so
[placement.js](../../frontend/src/shared/ui/placement.js) holds the one way
to place it:

- `placeFloating(size, {x, y, anchorRight, anchorBottom, flipY, bounds})`
  is the pure geometry (`tests/placement.test.mjs`): its own side of the
  point, the other side (`flipY`) when its own has no room and that one
  has, then inside the window and the `bounds` band.
- `menuAnchor(rect, {side})` is where a menu that opens from a button
  goes, as `ContextMenu`'s anchor, from the button's rect: its left edge
  on the button's, 4 px under it (`side: "below"`) or over it (`"above"`,
  with `anchorBottom`), and the button's other side as its `flipY`. So a
  menu from a button near the window's edge opens on the button's far
  side rather than be pushed back over the button, where a second press
  would land on a row instead of closing it. Pure too
  (`tests/placement.test.mjs`);
  `useMenuTrigger` places its menus with it, and the browser suite's
  `assertMenuFrom` (harness.mjs) checks each of them there.
- `scrollBox(el)` is the box an element is seen through: its nearest
  ancestor that scrolls, else null for the window. A surface that follows
  the element (the selection toolbar, an ink layer's menus) keeps inside it.
- `useFloatingPosition(ref, place, deps, {follow})` measures and places it
  in a layout effect, before the browser paints it, and returns null until
  then, while the surface stands hidden. When its size changes later (a row
  of options opens, a translation streams in), the window's does, or, with
  `follow`, the page scrolls, it is placed again in that same frame
  (`flushSync`). A surface hidden this way (or while its anchor is out of
  sight) is hidden by `visibility`, which a child set `visibility: visible`
  overrides: nothing inside such a surface sets it, or that child shows
  alone where the surface stands. A child kept unseen for a while (a
  picture until it loads) is hidden by a rule that lets go of it after,
  so it inherits again (`.hlReviewShot:not(.loaded) img`). The browser
  also takes the focus from what it hides, dropping it to the page: a
  surface that holds the focus and hides while its anchor scrolls (the
  review card, `pdf/HighlightReview.jsx`) remembers the control the focus
  was on, and puts it back once shown when the focus is still on nothing.

The rule behind the second half: a state update from a ResizeObserver, a
scroll listener, a `requestAnimationFrame` or a passive effect renders
only after the browser has painted, so a position set there shows one
frame of the surface where it stood. The side is chosen by the surface
itself, from its measured size, never by a caller from a guessed one: the
handwriting and text box menus give `ContextMenu` the selection's edges
(`useSelectionMenuAnchor`) and it picks above or below. `ContextMenu`, the
selection popups of the PDF, the code view and a picture's drawn region
(`shared/ui/TipFrame.jsx`: from the point where the mouse was released,
when that is near the selection, else under the selection or the region;
`pdf/selectionTip.js`) and the caret-anchored popups
(`useCaretAnchored`: "/", `[[`, `@`, the LaTeX completion and preview) and
a note's selection toolbar (`SelectionToolbar.jsx`: above the selection's
first line, else under its last, inside the box the note scrolls in,
`scrollBox`) and the review card of a highlight placed after its PDF was
replaced (`pdf/HighlightReview.jsx`: under the highlight, else over it,
following the page, [highlight_relocation.md](highlight_relocation.md#in-the-web-app))
are built on it; the guide card's anchor is measured the same way
(`GuideOverlay`). A surface placed in its event handler before it renders
(the tooltips, the citation preview) or by CSS under its button (the
popovers) has nothing to correct. The browser suite's
`assertOpensInPlace` (harness.mjs) checks a surface frame by frame.

A surface grows in from where it opens ([Motion](#motion)), so for a few
frames its rect is smaller than the box it lays out at. It is placed by
`surfaceSize(el)`, which takes that arrival scale back out, and never by
its rect. `growFrom(x, y, pos)` is the transform-origin that makes it
grow from the point it opens from, also when it took the other side or
was kept inside the window.

### Dialogs

`.reportOverlay` › `.reportModal` is the one dialog surface (settingsKit's
`SubDialog` wraps it for the settings editors), on the layout grid in one
geometry for every dialog: 24 around its content (16 under 36rem), 12
between its blocks, its title 15/20 and its hint line in the hint role
([Grid and alignment](#grid-and-alignment)). `DialogOverlay`
(`shared/ui/Surfaces.jsx`) renders the backdrop, so every dialog fades in
growing from its middle and leaves the same way ([Motion](#motion)). Confirm-style dialogs — the
shared `confirmBox`, the external-link prompt — add a `.confirmHead`: an icon
chip (`.confirmIcon`, `.danger` for destructive) leading a title plus one
line of explanation, the same shape as a settings `PaneHead`, over the
right-aligned `.reportModalBtns` row. Escape closes them.

A press on the backdrop closes a dialog only when it goes down and comes
up there (`backdropPress` in `shared/ui/press.js`). A click alone lands on
the nearest element both ends of the press share, so text selected in a
field with a drag let go past the dialog's edge would otherwise close it,
or raise the unsaved-edits question. Every `reportOverlay` dialog uses it
(Settings, its `SubDialog` editors, the confirm box, the external-link
prompt, Rename label, the chat's page picker, and the palette: Quick Open
and the page pickers).

A dialog that holds work a close would lose asks first on the backdrop,
Escape and ×. An edited draft asks "Discard your unsaved edits?"; other
work names itself through `SubDialog`'s `guard` (`{question, keep,
leave}`). The import review before Import is the example: "Stop uploading
…?" while the file goes up, "Close without importing?" once the review is
in. The question goes away when the work ends on its own (the upload
fails). When the focused control goes, the question by Keep or on its own,
a button disabled while its work runs (the import review's Import while
it uploads), the dialog takes the focus back, so Escape still closes it. The footer's Cancel
stays direct: it is the labelled way to stop. It asks only for a draft, or
when the guard says the Cancel itself destroys something (`cancel: true`).
The question (`.settingsUnsaved`) stands in the footer's place, and Escape
while it shows dismisses it, so no second question stacks under it.

A dialog takes the focus as it opens, unless something inside it holds it
already, and gives it back on close to what had it as it opened. When
Settings opens with an editor dialog in it (the chat's AI tiles open it on
the connect dialog), the editor holds the focus, Escape closes the editor
alone and Settings has the focus back; a second Escape closes Settings and
the tile has it. Closing Settings closes its editor too, so the next visit
to the pane never shows the one left open.

**The tracking dialog** (Choose files…, `explorer/TrackDialog.jsx`,
[work_folders.md](work_folders.md) "The tracking dialog") is the import
review's shape: a `SubDialog` (`.reportModal.trackDialog`) holding a header
with the directory's name, a toolbar of format filters that tick (`uiBtn sm`
with `aria-pressed`, `.on` while every file of theirs is ticked) beside
Select all and Deselect all, the import review's `ImportTree` with a
tri-state box per row (`boxOf`) and its folders read as they open
("Reading…"), a `role="status"` summary line from the server's preview (a
`<details>` names the pages that leave), the library switch as a
`Toggle`, and Cancel and Save. The dialog's errors (the read, the preview,
the Save) and warnings (the tick that cannot be, the secrets a remote's
upload carries, the file cap) are `FormNotice` lines, as the import
review's; only a tree row's own warning keeps the row's amber bar
(`.importFileText .importWarning`). A row's muted hint says "git ignores it",
why it is never tracked, or that Gamma reads it later; its kind chip names
the format. Cancel of a work folder still being made removes it, so its
guard has `cancel: true` and the footer Cancel asks first, as Escape and ×
do ("Cancel making this work folder?"); Choose files… asks through its
draft once something changed ("Leave without saving?").

**Stop syncing** (a synced folder's *Stop syncing with TIM-PC…*, the API's
detach, `explorer/DetachDialog.jsx`, [work_folders.md](work_folders.md)
"Detaching a work folder") is a `SubDialog` (`.reportModal.detachDialog`)
in the report dialog's shape: a muted line that leads with what it does
("Gamma stops syncing it with TIM-PC."), then the files and those in the
library, the two choices as its radios (`.reportReasons`), each with what
it does under its name (`.detachChoice`, what keeping stores), the line
that the directory on the computer stays as it is, a `FormNotice` (`warn`)
for a computer offline, one for a refusal, and one for a read that failed
("Could not read the folder." with Try again, the button disabled until a
read succeeds), and Cancel and Stop syncing ("Stopping…" in its
`MorphText`), red once *Remove them from Gamma* is picked. The word
"Detach" stays a clone's and a Zotero link's, a pause that keeps the
link; this one is permanent, so its menu row (the folder menu's, the page
chip's card's after a `MenuDivider`, the desktop panel's) is a `danger`
row, disabled while its plan is read and, titled with who may, where the
account may not.

Destructive affordances all read from one set of tokens — `--danger`,
`--danger-bg`, `--danger-border` — so the solid confirm button
(`.uiBtn.primary.danger`), the outlined one (`.uiBtn.danger`) and a menu's
`danger` row are the same red in both themes. Never hardcode a red.

An irreversible action in a settings pane or editor dialog lives in its
**Danger zone**: settingsKit's `Section tone="danger"` (a red label, the
rows in a `--danger-border` box: in a Settings pane the section's card with
a red edge, in a dialog a red rule over the box). Its buttons are `uiBtn sm danger`,
red at rest, and each row's hint says what is lost in one line ("Deletes
every page, PDF, chat and backup in it, for all 2 members; the server keeps
one final copy."). The workspace manager (Leave, Delete workspace) and the Users
account editor (Delete account) use it; a menu row that replaces data (a
backup restore) or deletes it (Delete task) is a `danger` row. A list row's
own delete that nothing brings back (a snapshot, a bucket's copy, a report)
is its `uiBtn sm iconSq danger`, its `aria-label` naming what goes ("Delete
the snapshot from Sep 23, 3:00 AM PDT", the date as the row shows it).

### The status pill

App's `setStatus(msg)` logs a message (Settings → Diagnostics) and posts
it to the floating pill: one ending in "…" is in progress and spins,
anything else is final and fades after a second. It rises into place
when it comes, and a new message morphs out of the one it replaces
(`MorphText`, [Motion](#motion)); an error, which wraps to be read in
full, shows at once. `setStatus(msg, action)`
with an `action` `{label, run}` puts its button on the pill
(`.statusPill.interactive`), which then stays 8 seconds to be pressed.
Each source posts to a channel of its own (`postPill(channel, entry)`),
and the pill shows one entry: an error first, then a final message, then
any other, the newest first among equals. An entry with `question: true`
ranks with the final messages. So a question on its own channel stays
over a spinner or another button, and a newer final message shows over
it for its second and goes. The pens question is one
([handwriting.md](handwriting.md) "Presets follow the account").
`sayUndoable(msg, run)` is that with Undo, which clears the pill and
runs `run`. `undoableStatus(msg)` is the one whose Undo runs the
`app.undo` command: a deleted note says "Block deleted." with Undo
beside it, in reach without a keyboard. A stroke edit's pill (a snapped
shape, a scribble erase, a stamped line) comes from
`ink/useInkDocument.js`'s `undoableInkStatus(msg)`, whose Undo steps
the stroke history. A finger that scrolls a page while a tool is
armed and only a pen draws gets "Fingers scroll while a pen draws" with
**Draw with finger**, once a session and never after a pen has drawn
([handwriting.md](handwriting.md)).

A page opening says "Opening…" only once it has kept the reader waiting
300 ms (`OPENING_PILL_MS`, on a channel of its own), and takes it down as
the page lands. "Ready." answers it only for a page opened where none was
(the library, a link): a switch between pages is answered by the page
itself.

### The share popover

`sharing/SharePopover.jsx` (the topbar link button) is the one place a page
is published. An open folder's link button opens the same popover with a
folder `target`: folder wording, no Citation or Gamma Cloud section. It is a popover under its button, like the account menu (App
wraps it in a `data-popover="share"` anchor, so the outside-click and Escape
rules close it; on phones the bottom bar's popover rule spans it across the
screen), built from the settings kit like the workspace Manage dialog.
The title names what is shared (Share "<page title>" / Share folder
"<name>"). Before a share exists the popover holds only the Link row — one
wrapping line and a primary **Share** button — then Gamma Cloud and the
citation: nothing is shared by opening it, and Share creates the share as
Signed in · View, the access controls appearing with it. `Section`s once
shared, top to bottom — Link (the address as the row hint, Copy link as the
primary button and Stop sharing beside it as a `uiBtn sm iconSq danger` —
the cloud link's Copy / Unpublish pair — opening the same inline
`mirrorConfirm`, naming how many invited people lose access), Who has access
(the invite box on top — a compact `AccountPicker` beside a primary Invite,
no modal in a popover; on a server that invites by e-mail
(`cloud.email_invites.members`) the section's action is a This server /
E-mail `Segmented`, and E-mail makes the box an e-mail field (`type=email`,
"name@example.org", invited to view); then `PersonRow`s (`aiProvRow`, from
the settings kit):
the requests to join that came through the link, tagged *asks to join*
with the e-mail address, an Approve `uiBtn sm` and a Decline
`uiBtn sm iconSq`; you, a shared workspace's members as one row tagged
*workspace*, each invited account with its own View / Edit `Segmented` and
a `uiBtn sm iconSq` remove (its sub line names its Gamma Cloud account
where that differs from its name here), each invitation by e-mail still
waiting (a manager's view only), named by its address with a mail icon,
tagged *invited*, "Invitation sent · joins once they accept" under it, its
View / Edit toggle, a resend `uiBtn sm iconSq` and a withdraw — the three
wait on one another, so a double click mails once — and each invitation
by cloud username still
waiting, tagged *pending*, with the same toggle and a withdraw), General access
(pictured, not described: three `IconChoices` tiles — Anyone / Signed in /
Invited only — and, as the section's action, one View / Edit `Segmented`,
disabled under Invited only; one summary sentence under the tiles is the
only prose, amber `.shareWarn` when a link is editable without sign-in).
Below them the page's Citation section (`citations/CitationShareSection.jsx`,
which App hands the popover; [citations.md](citations.md#the-share-popover)).
Its action is **Copy as ▾**, a labelled `ActionMenu` whose `{heading}`
items group BibLaTeX, RIS and CSL JSON under Formats and the key commands
under Cite keys. Then three parts, each under a `citeHead` label line,
all at the section's one left edge (the line wraps on a phone, its
control under the label): **Reference**, its line carrying the record's
provenance tag (the registry's name, or a red "!" and the hint under the
line when nothing tied the record to the document) and, at its end, the
style picker (a `MenuSelect` with `citations/CitationChoices.jsx`
`styleMenuProps`, the account's styles first and then the classes,
ending, for an account, in the More styles… action; its trigger names the
style short, "APA 7th", the full title on hover), over a `CopyBox` — text with the copy button
pinned top-right — holding the reference as the style renders it
(`.citeRefPreview`, "Formatting…" while it renders; the no-metadata hint
when the page's answer has no entry), and under that a `uiBtn sm` **Copy
citation** (the quotation-mark glyph, a tick once copied) with the in-text
citation beside it on two lines at most (`.citeInText`; none for a
numeric style or a page with nothing to cite); **Slide citation**, its line
ending in the regenerate `uiBtn sm iconSq`, over its `CopyBox` (with no
AI service connected, a line saying one writes it and a ghost Set up
AI…); and
**BibTeX**, a `CopyBox` of the entry the `.bib` prints, when the page has
one.
On a server with cloud sign-in a *Gamma Cloud* section sits above the
citation (`PublishSection`): Publish, or the published link with Copy and
an inline-confirmed Unpublish, the sync state line with Sync now, and the
cloud share's access as the same tiles and View / Edit toggle
([mirror.md](mirror.md) "What the person sees").
Opened again on the same page or folder it shows the settings it had at
once and asks for them again in place; a first load, and the Gamma Cloud
section's state, come into focus where they will stand (`Reveal`).
Every change saves at once; nothing is a bespoke control. There is no
"reset link": stopping and sharing again mints a new address. The read-only
view's top bar is the visitor's side of it: the brand mark (the way to the
server's front door; a folder share keeps its Back to the shared folder
button), the title, the access pill (`sharing/ShareAccess.jsx`: an eye or a
pencil with "View only" / "Can edit", then "· shared by" with the owner's
avatar initial and name, the sentence behind it as its hover title; phones
keep the icon and the role), "as <name>" for an editing visitor without an
account, and one action: Sign in for a visitor with no account, "Add to my
library" for a signed-in one (on a page, and on a folder share's listing,
where it copies the folder browsed), "Open in my library" for the owner.

### The properties popover

`editor/BlockProperties.jsx` shows what a block is and every key it
stores, read-only. It is one `.popover.propsPopover` (`role="dialog"`),
loaded on first use and rendered by App through a portal like
`ThreadPopover`. It opens from the handle menu's Properties, the palette's
Block properties and Page properties, a tab's menu (Page properties), the
home menu of one page, one folder or a label, and the PDF highlight menu
(a plain row without an icon, as its neighbours are). A read-only page draws
its rows without a handle, so a viewer reaches it through the palette and
the other menus. It hangs under what opened it, by their left edges, and
follows it as the page scrolls. An element in a note row stands for the
whole row, so the row stays in sight. A menu's point stands in when there
is no element; with neither, the block's row handle (its row on a read-only
page) or its highlight on the PDF is found by id, and only when none is on
screen is it centred near the top. An element keeps it below the top of
the pane the element scrolls in, and it is out of sight (`data-away`) while the element
is scrolled out of that pane. A press outside it (not one in its own row
menu), Escape or another page closes it. Escape gives the focus back to
what had it, or to the library card or "⋯" a menu opened it from; a row's
handle or a highlight cannot take it. The keys it does not use stay with
it (all but the app's chords), so Enter or Delete there never reaches the
library's selection.

The head is Back (after a step into another block), the kind's tile (a
highlight's colour swatch), the kind and a one-line preview, and Close. A
step and Back change the popover in place: its place, height and view
stay, and the new block's rows come in through `Reveal`.
Status chips (`uiTag`) follow when any applies: changes not saved yet
(when a read of the server asked 4 s after they began still differs,
"This tab differs · N keys" with a Refresh button that reads the server
again), a block the server does not have yet, the block deleted while the
popover is open, Recently deleted, a highlight still to check, lost or
measured on an older PDF (the open page's blocks only), a block not
written back to Zotero, a transcript, a failed load with Retry. A Details / JSON
`Segmented` (remembered in `gamma-props-view`) and Copy JSON make the
bar. Details is built from the metadata popover's parts: a `.popoverSection`
label over a `.metaTable.propsTable` of rows, one per key. The label is the
key's name, with the raw key path as its title. Copy is a `ctlBtn` that
turns into a check in place (`IconSwap`, no toast). The row buttons show on
hover and focus under `(hover: hover)` and stay shown on a touch screen;
each is named after its row. A row that names a page or block steps into
its properties. A right-click, a held finger (`menuPress`) or the row's
"⋯" `MenuButton` (the row is a `.rowMenuHost`) opens the row's menu: the key path as its label
(the only way a touch screen sees it), then Copy value, Copy as JSON, Copy
key path, Copy SQL path (not through a share), then Copy id and Show its
properties on a row naming another page or block, and Copy link to block
on the ID row. Imported from, Zotero,
Technical and Other keys are disclosures. Other keys starts open, and
Technical's values are dimmed. In a row's value column a BibTeX entry, a
slide citation and an unfolded JSON value wrap. A disclosure opens at once, with a turning
`Chevron` and no `Collapse`, because the surface is placed from its size.
JSON is a Properties / Whole block / Server `Segmented` (Server only when
the server's copy differs from this tab's) over a `CopyBox` holding the
text, coloured by `highlightCode`. The body's height only grows, up to the
room the surface has, so switching views, closing a section or a step
never shrinks the popover. A resized window measures again. Its motion is the
kit's: the popover's grow-in and `useLeave`, the `Segmented` pill,
`Reveal` while the server's copy loads, `MorphText` on Last edited. The
rows come from `editor/blockProps.js` (pure, `tests/blockProps.test.mjs`)
and are styled by `editor/blockProperties.css`, whose colours, spacing and
radii are tokens (component sizes such as the 420px width and the 40px
thumbnail are fixed).

### Sign-in and status pages

Until the first real screen there is one splash: the one `index.html`
paints before the bundle, then the same one drawn by `Splash`
(`shared/ui/BrandMark.jsx`) while the server's config, the session and an
assistant's consent request are read. Its mark is drawn in place, not
loaded as a picture, and its spinner turns on from where it was, so no
hand-over shows; under reduced motion it turns slowly, as every spinner
does. The library's listing stays blank until it has come
back, so it never says it is empty before its rows arrive. A read that
fails ends the wait too: New page and New folder show under "Could not
load the library." and a Try again button.

`AuthShell` in `auth/LoginPage.jsx` frames every page shown before or
instead of the app: the login (also a share link's sign-in gate), an
unavailable workspace, a session conflict, a blocked share link, an
assistant's consent (wider, with the settings' `Section` and `Toggle`
inside, [mcp.md](mcp.md) "Asking first") and the page of a server that
cannot open its library (`auth/StandbyPage.jsx`, wider for a row per
workspace, [migrations.md](migrations.md) "When the server cannot open the
library"). It
shows the brand mark (`shared/ui/BrandMark.jsx`, the favicon artwork) over the name, or over the
situation's headline on a status page. The card hangs at a fixed height near
the optical centre instead of being centred, so an error that appears
mid-form grows it downward and the fields never move. Its buttons are the
app's own, `uiBtn primary` and `uiBtn`, laid out full width by
`.loginBtn`, `.loginGuestBtn` and `.loginCloudBtn` (layout only). Log in is the one
primary button; Gamma Cloud is a secondary above an "or use your
account on this server" divider. On a Gamma Cloud server (`cloud.lead` in
`GET /api/server-config`: a hosted container or the share host, where every
account signs in through Gamma Cloud) the cloud button is the primary
(`.loginCloudBtn.primary`) and the password form folds behind Admin sign-in,
as a demo server folds it behind Try the demo. A failed sign-in says why (wrong password,
too many attempts, server unreachable) in a `--danger`-tinted `.loginError`
box, and a refused password also takes the focus and a red border. A
sign-in's outcome that is no failure — a request to join sent, or still
waiting — is the same box in the accent's tint (`.loginNotice`,
`role="status"`, a mail icon); a declined request is a `.loginError`. Both
are `LoginError` and `LoginNotice` (`auth/LoginPage.jsx`, the notice taking
an `icon`), which the consent page renders too: its error stands right above
Allow, where the eye already is on a card taller than a laptop's window. Where
a newcomer's Gamma Cloud sign-in asks to join (`cloud.join_requests`), the
`.loginFoot` says so, whom it asks (the person who shared the page, on a
share link's gate; else the admin) and that they see the username and
e-mail address.

## One behaviour for mouse and finger

Every interaction a mouse has works under a finger through the same code:
no touch branch in feature code, and the same controls at the same sizes
on a desktop, a touch laptop and a tablet. A gesture goes through
`shared/ui/press.js`, a size or a reveal through CSS, and the few questions
neither can answer through `shared/lib/pointer.js`.

### Gestures: `shared/ui/press.js`

A right-click and a long press both ask for an item's menu; a double-click
and a double tap both ask for its second action. The browser cannot be left
to translate: iPadOS Safari sends no `contextmenu` for a long press, and
its `dblclick` for a double tap is not dependable. A call site spreads one
helper where it had `onContextMenu` or `onDoubleClick`, and its handler
never learns which gesture it was.

- **`menuPress(open)`**: a right-click, or a finger or pen held still for
  500 ms (`HOLD_MS`; it may wander 10 px). `open` is the handler
  `onContextMenu` had. For a hold it gets `pressAt(x, y, el)`, a stand-in
  carrying what a menu opener reads: the point, `currentTarget` and
  `target`, and no-op `preventDefault` / `stopPropagation`.
  - The click the lifting finger makes goes nowhere, so it never opens
    the item whose menu just appeared.
  - A draggable ancestor is not draggable for the length of the press:
    iPadOS would lift it at the moment the hold completes.
  - Android's own `contextmenu` for a hold already answered is ignored.
  - One press reaches every element around the finger, and the innermost
    one wins: a chip in a row keeps its own menu.
  - The element carries `data-press="menu"` (below).
- **`doublePress(run)`**: a mouse keeps the browser's `dblclick` and the
  system's double-click speed. A finger's or pen's two releases on the
  same element, within 400 ms and 30 px, are counted here, each once, by
  the innermost element it reaches. The browser's `dblclick` after a
  counted double tap is ignored.
- **`triggerPress(run)`**: a button whose menu opens on the press, as a
  native menu does, not on the click that follows. `useMenuTrigger`
  ([Menus and submenus](#menus-and-submenus)) is built on it.
  - `run` is called for a press with the primary button: a mouse's left
    button, or a finger's or a pen's contact, which is button 0 too.
  - It is called for a click no press led to as well (`detail` 0: Enter
    or Space on the focused button).
  - The click after a press belongs to the press, so it does nothing. The
    right and middle buttons do nothing either.
- **`tipPress(run)`**: `triggerPress` for a selection popup's button,
  which must not take the selection it acts on. It answers the mouse's
  press (a finger's and a pen's send one too), whose default it prevents
  and which it keeps from the page's listeners (`keepSelection`) for
  every button, and runs `run` only for the primary one, or a click no
  press led to.
- **The timings** are exported (`HOLD_MS`, `HOLD_SLOP`, `DOUBLE_MS`,
  `DOUBLE_SLOP`) for gestures these helpers do not cover: the reorder
  drag (`shared/ui/useDragOrder.js`, below) and the finger-undo chords
  (`ink/fingerChords.js`) read them.
- **Where they are.**
  - `menuPress`: the library's rows, cards and chips, tabs, the Back
    button, highlights, their note badges and PDF links, the translate
    button, the note object frame, file chips, chat history rows.
  - `doublePress`: the dock grip's fold, a diagram's source, a picture's
    zoom, a resize grip's natural size.
  - `triggerPress`: the buttons `useMenuTrigger` drives (the recording
    player's mode and speed, the tool strip's More, Tool and Style, the
    selection menu's Style and Convert, a dock window header's menus).
  - `tipPress`: every button of the selection popups (the PDF's, the code
    view's, a picture's region tip, the chat transcript's), their marks
    (`TipMarks`' `act`) and their tools (`shared/ui/SelectionTip.jsx`).
  - A widget built outside React (the editor's picture and table widgets,
    `BlockCmEditor.jsx`) attaches the same handlers with
    `addEventListener`.
  - `tests/press.test.mjs` covers the counting and which press or click
    `triggerPress` and `tipPress` answer.

### Reorder by dragging: `shared/ui/useDragOrder.js`

A row or a list whose items the user puts in order drags them through one
hook, `useDragOrder({ containerRef, axis, start, onMove, onStatus, bounds, zones })`:
the handwriting strip's presets along a row
([handwriting.md](handwriting.md), "Reorder by dragging"), the chat's
queue down a column, and Settings' tile editors across zones
([settings.md](settings.md#settings-primitives)).
The caller marks each slot with `data-order-id`, and their DOM order is the
order seen.

- **Where the drag starts.** `start: "hold"` is for a slot that is a button
  with a click of its own: a mouse drags it past 6 px (`DRAG_PX`), a finger
  or pen after holding it `HOLD_MS` and then moving, and a hold that never
  moved is its click. A source that lets the page pan (`touch-action:
  pan-y`, a tile in a scrolling pane) gives a finger's move before the
  hold to the browser, which scrolls and cancels the press; once the hold
  has begun the drag, a touchmove inside the container is cancelled (a
  non-passive listener on the container alone, so a touch anywhere else
  never waits on it), and the finger moves the item instead. `start: "handle"` is for a ⋮⋮ grip with no click of
  its own (`touch-action: none`, `user-select: none`): any pointer drags it
  past 6 px.
- **What shows.** `drag` is `{ id, x, y, to, bar }` while a drag is live.
  The caller draws the 2 px `.dropBar` at `bar`, in the container's
  coordinates (so the container is `position: relative`), and a `.dragGhost`
  at `x, y`, and dims the source. "Drop to reorder." goes to `onStatus`.
- **Where it lands.** A release inside `bounds()` (the container by
  default) calls `onMove(id, to)`, `to` a visible slot, and eats the click
  that follows. A release outside, Escape, a window blur or a
  pointercancel leaves the order. Outside `bounds()` `bar` is null, so the
  drop bar shows only where a release lands. A list gives a looser
  `bounds` than its own rect: the handwriting strip's is the whole bar.
- **Zones.** `zones: [{id, ref, axis, wrap, accepts(id), bounds()}]` in
  place of the one container: several containers an item moves among (a
  bar, each pane's strip and the tray of hidden items; the shown and the
  hidden highlighters). The first zone whose `bounds()` hold the point and
  whose `accepts` takes the item takes the drop, so a zone drawn inside
  another is listed before it. `drag.zone` names it, the slot counts that
  zone's own slots along its axis (`wrap`: a row or a grid of tiles that
  runs onto more lines, the point's line counting first; there the bar
  stands in the middle of the gap between two slots of a line, and after
  a line's last slot for a point on that line), the release
  calls `onMove(id, to, zone)`, and `keyProps` moves within the zone. Over
  zones that all refuse the item there is no bar, `drag.refused` names the
  first (the caller dims it and may say why), and a release there calls
  `onRefuse(id, zone)` (the highlighters run their own move, whose pill
  says why). An empty zone has no bar, so the caller rings the zone
  `drag.zone` names. Without `zones` nothing of this applies.
- **The keyboard.** `keyProps(id)` on the focused slot or grip moves it a
  slot with the arrow keys along the axis, and to either end with Home and
  End, through the same `onMove`. A list says each new place in a polite
  live region ("Search: 2 of 7") and keeps the focus on what moved.
- **The order.** The caller's `onMove` applies `moveVisible`
  (`shared/model/barLayout.js`), so the items a filter hides keep their
  places between the ones moved round them.

### Device questions: `shared/lib/pointer.js`

What press.js and CSS cannot decide, feature code asks here, rather than
reading `pointerType`, `matchMedia` or `navigator` itself:

- **`lastPointer()`**: the pointer of the last press, `"mouse"`,
  `"touch"` or `"pen"`, from one capture-phase `pointerdown` listener. A
  `click` does not say which everywhere. The library reads it (a tap
  opens where a click selects), so does a highlight's note badge (a tap
  opens its tip where a click jumps to the note), and so does the
  `selectionchange` path that gives a touch selection its highlight tip.
- **`touchTyping()`**: text is typed on an on-screen keyboard, because
  the primary pointer is coarse or the last press was a finger or a pen.
  Return is then a line break's only key, and Tab and the Ctrl chords are
  missing. The editing bar ([ipad.md](ipad.md#the-editing-bar)), the
  chat's Return key ([ai.md](ai.md#the-composer)), and a field whose `autoFocus` would
  raise a keyboard read it. So does a new highlight's note (App's
  `addHighlight`): it opens for typing under a mouse, and under a finger
  or a pen it waits for a tap on its row.
- **`touchScreen()`**: the device has a touch screen at all
  (`maxTouchPoints`), whatever is in use right now. The area-note toggle
  in the viewer's zoom column and the refusal of Safari's gesture events
  follow it.

Where a pointer's kind is the point, the code reads it where it is: the ink
layer, where a pen draws and a finger scrolls ([handwriting.md](handwriting.md));
the layout, which follows the screen (`PHONE_MQ` in `app/useIsPhone.js`,
[ipad.md](ipad.md#layout-by-orientation)).

`shared/lib/pickFiles.js` opens the system file picker from code. iOS
Safari may not open it for an `<input>` outside the document, or may drop
that input before its `change`, so the input joins the page, hidden, for
the pick and leaves after it. Every pick goes through it: the Add
popover's uploads, the empty library's, a page's PDF attach and replace,
the backup restore, the imports, the chat's attachments and a hand-off
card's PDF, the note's `/image` and the markup strip's Picture button. No
`<input type="file">` of its own stays in the page.

### Sizes and reveals: CSS asks capability

- **One size set.** Controls take the `--ctl-*` tokens ([Scales](#scales)),
  the same for every device: no `(pointer: coarse)` rule changes them. A
  thin target gets a larger hit area rather than a larger look (a resize
  grip's `::before`, a splitter's `hitAreaMargins`). Two sizes stay apart:
  the editing bar's 36 px buttons, which only a touch screen shows, and
  the text box's handles under `(pointer: coarse)` ([text_boxes.md](text_boxes.md)).
  `tests/designTokens.test.mjs` fails on any other `(pointer: coarse)`
  rule that sets a width or a height.
- **Hover is a capability.** A rule that reveals a control on hover sits
  under `@media (hover: hover)`, or pairs its `opacity: 0` with
  `pointer-events: none`: a hidden control takes no press, so a stray tap
  never lands on something invisible. Under `(hover: none)` the control
  shows at rest, or by state (the focused row, a selected object's
  `.mdObjectSelected`, `:focus-within`):
  - A row's or a card's "⋯" is always there. A list row's, a folder view
    row's or a card's pin shows only when pinned (Pin is in the menu;
    where a pointer hovers it shows with its row, `.fileRow` or
    `.fileTreeRow`, on hover or `:focus-within`), and a recents card's ×
    at 70 %.
  - Every note row's ⋮⋮ handle stays at 40 %, so its menu and drag are in
    reach; its "+" comes with the row being edited, and its × and the
    attach-mode button with the focused row.
  - A code block's Copy sits beside its language badge. A chat message's
    Copy and Edit, and a chat code block's Copy, are always there.
  - A selected picture or diagram shows its toolbar, its grips and its
    "⋯". A table's "+" strips and handles show while a cell is edited or
    the table is selected, and a touch places the handles as a hover does
    (`pointerover`).
- **A held finger opens Gamma's menu only.** `[data-press]` turns off the
  system's link and image callout everywhere, and its text selection where
  nothing hovers; fields inside keep theirs.

### `MenuButton`

`MenuButton` ([Menus.jsx](../../frontend/src/shared/ui/Menus.jsx)) is a
row's "⋯" (`ctlBtn rowMenuBtn`, a `MoreIcon`). It calls the same opener
as the row's `menuPress`, with a press under the button so the menu drops
from it, and keeps its click and double-click from the row. Inside a
`.rowMenuHost` it shows with its row (hover, `:focus-within`) where a
pointer hovers, and always where none does (app.css). The library's list
rows and cards, Select mode's selection, the chat history rows, the
Properties popover's rows, a picture's and a diagram's toolbar
(`ObjectMenuButton` in `editor/MdObject.jsx`) and the PDF selection popup
on a page that shows its translation (the paragraph's menu, round like the
popup's other tools) carry one.

### Dock windows

`DockWindow` (`shared/ui/Widgets.jsx`) is the header the Notes, Chat,
Comments and Files windows share: the grip ("⠿ Chat"), the close button,
then what the window's body puts in its header, then the window's own
controls (`headerContent`: the chat's Read only or
Not saved tag, the Comments' Open and Resolved) and its actions (`actions`: the chat's
icon strip, the Comments' Notify me, the Files window's
Collapse all). The body's part is `InWindowHeader`: its children are drawn
in the open window's header (a portal into `.dockHeaderSlot`, which is
`display: contents`), nowhere while the window is folded, and in place
outside a dock window. The notes put the page's buttons there (the editing
mode, the state chips, the page header's buttons and its ⋯, `.pageActionCol`),
the live page's and a pane's stand-ins alike, so in the Notes window they
sit in its title bar as the chat's controls sit in the Chat window's, and
beside the title where the notes are the center or a page in a group;
there the review switch keeps its name down to a 26rem header, and a
window too narrow for them and its title on one row takes them onto a
second row of the header, at its right (they have their own ⋯, so they
never fold into the header's). App keeps
the four in one layout of three slots (left, right, bottom), each window's
showing its own flag and its grip's guide anchor one table (`GRIP_GUIDE`);
a window shown with no slot holding it takes its first one (Comments last
on the right, Files first on the left, which is empty by default).

- **The grip** spans the header's full height and is padded past its
  text, with a clear gap before the close button.
- **Nothing leaves the window.** A header too narrow for what it holds
  gives way in this order. The grip's title ellipsizes, down to its
  `min-width` (4em, about "⠿ C…"). A `Segmented` whose options have icons
  shows the icons alone, each word kept as its button's name and tooltip:
  an open window's header is a size container (`dockHeader`), and the
  compact form turns on at 34rem, so at the same place for every
  interface size. Then the actions that still do not fit fold into a "⋯"
  at the header's end, from the last one, those with a `keep` rank after
  the others, the higher later (the chat's Find, History, then New chat,
  the last to go). As one shown beside the "⋯" takes the room it would,
  the fold takes two or more at once. `useHeaderFold`
  measures the room once per resize (a `ResizeObserver` on the header,
  its grip and its spacer) and after each render: the header's width less
  everything else at its narrowest, the same however many are folded, so a
  fold never undoes itself. Every action is a `ctlBtn` of one size, so
  the room counts in buttons. An action is `{id, icon, label, title,
  onClick}`, plus `on` for a toggle (`aria-pressed`: the chat's Find; a
  preference is a switch in the window's settings popover, as the chat's
  Tools, never a header toggle beside ⚙), `disabled` with its reason as
  the title (the chat's New chat while a thread's conversation is shown,
  whose way back is the line in the composer's place), `popover` and
  `open` for one that opens a popover, `items` for one that opens a menu
  (the chat's Export) and `choice` for a choice of one (the Comments'
  Notify me); its menu opens on the press (`useMenuTrigger`, one at a time
  with the "⋯"'s). In the "⋯" menu a toggle is a `menuitemcheckbox`, a
  menu or a choice a `SubMenuItem` (the choice's rows `menuitemradio`).
  A popover hangs from the header's right edge, 8 px in and never wider
  than the window less 16 px (`.dockHeaderPop`), whether its button shows
  or is folded. It is never taller than the room from the header to the
  window's foot either: as one opens, and as the window resizes,
  `DockHeader` measures that room into `--dock-pop-room`, its
  `max-height`, and it scrolls inside, so a window low in its column (the
  chat under the notes) keeps the popover's last rows in reach.
- **Drag.** A press that travels 8 px drags the window (App's
  `startWindowDock`); the drop preview re-renders only when the zone
  changes. A `pointercancel` (the system took the touch) moves nothing,
  and the drop's click is swallowed.
- **Fold.** A double press on the grip folds the window to its header
  (`onFold` through `doublePress`). Folded, the header is a bar in its
  slot beside the open windows (`DockBar`), and one press anywhere on it
  but a button opens the window. When that press was the first of a
  double-click, the second, landing on the opened grip within 800 ms,
  does not fold it again. A finger's double tap folds on its second
  release, and that tap's click, landing on the bar where the grip was
  (Notes, first in their column), does not open it again.
- **A fold keeps the window.** The folded window stays mounted in its
  panel, which takes no room (`.dockPanelFolded`): its body is inert and
  out of sight, at the size it had as it folded, so nothing in it lays out
  again. The focus leaves it, so a note's editor open there closes, and no
  editor opens there while it is folded (`useDockFolded`): the one a
  highlight made on the PDF opens, or an empty page's first block, mounts
  with the focus and its editing bar as the Notes open, and the jump to
  its row and the chat's cursor chip wait for them too. The window opens
  in the frame of the press on what it held, with nothing read again: the
  chat's conversation at the place it was read, a half-typed message, the
  notes at their scroll. While another window of the slot is open, a
  folded panel is pinned at no size, so the slot's sizes are the open
  windows' and a splitter stands only between two open windows. The slot
  keeps a saved layout for each set of folded windows.
- **Close.** A closed window forgets its fold: shown again, from the View
  menu or anywhere, it comes back whole.
- **Splitters.** Each `PanelResizeHandle` between docks takes a press
  6 px past its 5 px on each side, for a mouse and a finger alike
  (`SASH_MARGINS` in App.jsx). react-resizable-panels' own 15 px for a
  coarse pointer reached over half a window header, grip and close button
  included.
- **The compact shell** neither drags nor folds a window: without
  `onGrip` the title is a plain label, with no "⠿".
- **Tab groups.** Pages stand side by side in the dock's middle, two
  panes left and right, each with a strip over it, split by a tab's menu,
  the topbar's right-click or a tab dragged onto a side of the page
  ([tab_groups.md](tab_groups.md)). The live pane is ringed in
  `--focus-ring`, as keyboard focus is, round its strip and its page. The
  page's own topbar buttons stand at the end of each pane's strip, in the
  topbar's own look (`.topbar.paneBar`). The windows stay around the
  groups, at their own sizes, and follow the page on screen; a press that
  moves the page on screen to another group moves nothing else.

### The PDF viewer

- **What a drag does.** A mouse draws an area note with Ctrl held. A
  finger has no Ctrl, so on any touch screen (`touchScreen()`, in either
  layout) the zoom column carries a sticky text / rectangle toggle
  (`viewer.selectMode`).
- **Selecting across the marks.** A highlight and a link box lie over the
  text and take the pointer, and a selection's hit test stops at them
  (`pdf/textDrag.js`; `data-text-drag` on the viewer lets only the text
  answer, app.css). A mouse's press on the text is the browser's own
  selection, with its double and triple clicks, Shift and the autoscroll at
  the edge; the marks are deaf until the button goes up, so its end may lie
  in a highlight (over one, the browser put it at the end of the page's
  text). A mouse's press on a mark lands on the mark, so its drag is read
  as a pen's is ([handwriting.md](handwriting.md) "Claiming input"): the
  selection set from the caret under it, the marks deaf once it has gone
  8 px, its mousedown heard but its default prevented. Its release is a
  mouse's as any (the popup, the highlighter, the chat). A click on a mark
  is still the mark's; a drag from one is not. That drag does not autoscroll
  at the viewer's edge, as a pen's does not.
- **Menus.** A highlight, its note badge, a link and the translate button
  open their menus through `menuPress`. A strip tool hidden in the ⋯ menu
  keeps its menu: the Translate row opens the translate button's menu beside
  itself rather than as a flyout, since that menu has a flyout of its own
  (the language) and a menu's flyouts share one open state. A translated paragraph's menu
  ([translation.md](translation.md#a-paragraphs-menu)) is the exception: a
  hold on its text is the system's selection, so a mouse's right-click opens
  it (one `onContextMenu` on the page, after the items' own), and a finger
  or a pen reaches it through a visible way in, rule 1 under [Adding a
  control](#adding-a-control): the selection popup's ⋯ (`MenuButton`), and
  a failed paragraph's mark.
- **One region drag.** The pointer's part of an area drag is
  `shared/ui/regionDrag.js` `beginRegionDrag`, which the PDF page and the
  picture's view share: the primary pointer alone, document-level move and
  up listeners so the drag survives leaving the box, the rectangle clamped
  to the box and coalesced to one update per frame, under 6 px either way a
  click (`regionGeometry.js`), the click after the release swallowed
  (`press.js swallowClick`). Each viewer keeps its own gate: the PDF's area
  key and rectangle mode (`PdfPage.beginAreaDrag`), the picture's mouse,
  pen and region-mode finger.
- **A second finger** turns a one-finger gesture into a pinch: it cancels
  an area drag (`beginRegionDrag` takes the primary pointer only) as it
  cancels a finger's ink stroke ([handwriting.md](handwriting.md)). Under a
  pen another touch is a palm and changes nothing.
- **The highlight tip.** The selection listeners subscribe once while
  annotating is allowed, not on every App render, so the pending
  `selectionchange` timer (350 ms) of a touch selection survives. The tip
  is placed on the screen, so a scroll of the pages closes it; a touch
  scroll sends no `mousedown`. A touch scroll keeps the selection, and
  the tip opens again where it is 350 ms after the scroll stops, as the
  system's own menu comes back. In the iPad app that menu is off over the
  PDF's text, since it opens where the tip does, and the tip carries Copy
  in its place ([ipad.md](ipad.md#the-host-contract), `editMenu`). A
  selection in a translation's text is the PDF's text too: a held finger or
  a pen's drag selects it and the tip opens, for the original's blocks under
  it ([translation.md](translation.md#selecting-translated-text)). No
  `menuPress` sits on a translated paragraph: its hold is the selection's,
  and the tip's ⋯ opens the paragraph's menu.
- **When the tip shows.** A mouse selection released by its text waits
  for the mouse to move on (`MOVE_TO_SHOW`, 3 px, `pdf/selectionTip.js`),
  then opens where it was released: a double or triple click never has it
  jump between presses. A press, or a scroll in between, drops the wait.
  The release is read a timer after the `mouseup`, and a move made before
  that counts too (`tipWaiter`): a hand that moved on at once and rests
  still gets the tip.
  A finger's, a pen's or a script's selection (a release far from the
  text) has it at once; an area drag too, its box drawn under it. The text
  highlighter's bar over the highlight it made waits the same way.
- **Move mode.** While a highlight waits for its new place (a `move`
  wait, `pdf/useHighlightWait.js`), `.pdfMoving` lets the pointer through
  every highlight (app.css), so a drag over highlighted text selects it.
- **Add a passage.** While a highlight waits for another passage of its
  page (an `extend` wait), it is drawn as the active one and lets the
  pointer through, as the page's link regions do, so the text beside and
  under it selects; the page's other highlights take a press, which joins
  them to it. The tip over a selection has the one button *Add to the
  highlight* (`TipAddHere`), and an area drag opens nothing.
- **Tabs.** A page's notes keep their place for the session: leaving a
  page records the row at the notes' top and how far into it they were
  scrolled (App's `notesPlaceRef`, `captureScrollPos`), and its tab lands
  there again, without the landing's flash. A text-only page also syncs
  that row in `read-pos` (`{page: 0, block}`), what a reload lands on.

### The code view

A text document's pane (`documents/viewers/TextViewer.jsx`,
[documents.md](documents.md) "Viewers"): a read-only CodeMirror view in
its own chunk.

- **Read-only, not disabled.** `EditorState.readOnly` and
  `EditorView.editable.of(false)`, never a contenteditable with `readOnly`:
  a tap would raise the virtual keyboard. The content carries `tabindex="0"`
  and an `aria-label`, so it takes the focus for Ctrl+F, Ctrl+A and copy;
  the selection is the browser's own (no `drawSelection`), as in the block
  editor, so it takes the theme's `--selection` as every selection does
  (*Surfaces* above), and with a text highlighter armed the highlighter's
  tint (`--selection-color`), as over a PDF's text.
- **Colours.** The grammar's tokens are mapped to the `.hljs-*` classes
  app.css colours for every theme (`viewers/hljsTags.js`, the notes' and
  the chat's fenced code), so the view brings no colour and no
  `EditorView.darkTheme`; its chrome and gutters are the tokens
  (`viewers/viewers.css`).
- **Find.** Ctrl+F opens Find at the top (the pane's foot holds the × and
  the full-screen box; the scroller pads its bottom 56 px for them); App's
  `app.search` declines inside `.docTextView`, so it opens alone. It is
  CodeMirror's search with its panel built from the app's find row
  (`viewers/FindPanel.jsx`, `search({ createPanel })`), the pieces of the
  search popover's and the chat's: the field in `.searchInputWrap` (the
  fields' focus ring), the count and the `searchNavBtn` arrows, the
  `searchToggle` toggles Match case, Match whole word and Regular
  expression, and a `uiClose uiCloseSm`; never CodeMirror's own field,
  buttons and checkboxes. Typing goes to the first match from the
  selection (from the top of the view when the selection is out of
  sight); Enter and Shift+Enter step, Escape closes. CodeMirror's Go to
  line is left out, its dialog being CodeMirror's own.
- **Keys and touch.** A finger has no Ctrl+F, so the bar carries **Find**
  (rule 1 under [Adding a control](#adding-a-control); its title names the
  chord), beside **Wrap** (on by default in the phone layout; session
  state) and **Download**. Ctrl+wheel over the view is the text size,
  through `useTextScale` on the editor (`--text-scale`), not a page zoom.
- **The head first.** A file opens with one Range request of its first
  2 MiB (`viewers/textLoad.js`), cut at its last whole line (a file that is
  one line, a minified bundle, shows that line) and at 10,000 characters a
  line; a bar at the foot says what shows and **Show all** reads the rest,
  up to 16 MiB. A byte-order mark picks the encoding; invalid
  UTF-8 shows as � with a line saying so; a NUL, or more than 5% of the
  text �, means the file was no text, and the pane hands over to the file
  pane.
- **The bar's word** is the Format column's (`formatLabel`: MATLAB, INI),
  not the grammar's name.
- **Place.** The top line (`{line}`) is what the view reports and opens at,
  so a tab group's pane and the live page stand at the same line; a closed
  pane opens again at the line it showed, and Back scrolls to the line the
  reader left (no mark).
- **The marked line.** A line link's lines (`.docLineMark`) are the PDF
  citation mark's accent wash (`--accent` at 16%, still: a code line is
  read, not found) with a 3 px accent bar at the gutter's edge, whole lines
  and every wrapped part of them; the view centres a line, and puts a
  range's first line at the top. Moved, lost
  and past-the-end say so in `.docMarkNotice`, a bar under the toolbar in
  the `.docTextNote` place with the same accent bar, `--bg-elevated`; the
  plain "Line N marked." is for a screen reader alone (`.srOnly`). Escape
  or a press off the marked lines ends both, as the PDF's mark ends.
- **The highlights** ([documents.md](documents.md) "A range of a text
  file") are the PDF's looks on a themed page (`viewers/viewers.css`): a
  wash of the colour at 45% (no blend mode; a dark scheme reads the
  dark-tuned colour), a commented one stronger with a line at its foot,
  one to check outlined dashed, one not placed again yet faint at 25%, the
  active card's strong; lines at the foot are box-shadows, so no line
  moves. A line style's line is app.css's rule for both surfaces
  (`:is(.pdfPageWrap [data-hl-id], .docTextView .docHl)[data-hl-style]`),
  drawn as the background's image while every state sets
  `background-color` alone; as on a PDF page the line wins over the
  commented look, and the active card's lays a faint wash under it. A
  lost one is a hollow dashed tag at its old first line, never a mark
  over the text there now. Every range's
  lines carry a 3 px bar in its line tone inside the line's padding (dashed
  when lost), beside a line link's bar at the gutter's edge, so both show
  on one line. The selection's popup is the PDF's (`.plainTip`, its
  swatches, highlighters and fold) with Copy where the host's menu is off
  and Comment, the PDF's tools (`shared/ui/SelectionTip.jsx`); its
  buttons act on the press, which keeps the selection (`tipPress`).
  The comment column stands at the view's right edge, not beside a page,
  in a band the scroller leaves it (a long line never runs under the
  cards), and the badges ride at the ranges' ends ([comments.md](comments.md)
  "The code view's column").

### The image view

A picture's pane (`ImageViewer` in `documents/viewers/FileViews.jsx`): one
page of a PDF viewer in all but rendering.

- **Zoom and fit** as [above](#zoom-gestures-in-a-viewer): the shared
  gestures, the zoom column's buttons through App's `zoomTo`, a fit that
  leaves room for the comment column. No inversion in a dark theme; a
  checkerboard of the surface tones under a transparent picture.
- **What a drag does.** A picture has no text to select, so a mouse or a
  pen drag draws a region with no key held; a finger pans, and draws only
  with the strip's region toggle (`viewer.selectMode`, the PDF's text /
  rectangle toggle, which reads "Draw a region with a finger" here); two
  fingers always pinch. Never from a comment card, a note badge or the tip,
  and not at all when the page is read-only (a share, a tab group's pane).
  The rubber band is `.regionMarquee`; on release the tip (the PDF
  selection popup's frame, marks and tools: `TipFrame` under the drawn
  box, `TipMarks area`, `SelectionTip.jsx`) offers the colours (each
  makes the region, its row's editor open), Comment and Ask AI, and the
  drawn box stays until it is answered or dismissed (a press outside,
  Escape).
- **Regions** are drawn as the PDF draws areas, in percent of the box, with
  the `commented` and `active` looks, dashed with a title when drawn on an
  earlier version of the picture, flashed once by a jump; each carries
  `data-hl-id`, so the thread popover, the margin's outside-press rule and
  the comment card find it as they find a highlight. Threads stand in the
  same margin (`CommentMarginSlot`, page 1) while the column has room, else
  a note badge (`comments/NoteBadge.jsx`, the PDF's) opens the popover.
- **A replaced picture** keeps the scale and the scroll fractions; its
  regions stay where they were, dashed. One that would not load shows the
  file pane until the next version of the file, which gets a picture with
  its zoom and gestures again.
- **A closed pane** keeps its fit and zoom, and opens again where it stood.

### Adding a control

1. A menu on an item: spread `menuPress(open)` where `onContextMenu`
   would go, and give the menu a visible way in, a `MenuButton` in a
   `.rowMenuHost` row or a button of its own.
2. A menu from a toolbar button: `useMenuTrigger`, the button spreading
   its `trigger(kind)` and the menu rendered outside the `InkTooltips`
   host ([Menus and submenus](#menus-and-submenus)).
3. A second action on an item: spread `doublePress(run)`, never
   `onDoubleClick` alone.
4. No `pointerType`, `(pointer: coarse)` or `maxTouchPoints` in feature
   code: ask `pointer.js`.
5. A control shown on hover: hide it under `@media (hover: hover)` or
   with `pointer-events: none` beside its `opacity: 0`, add the
   `:focus-visible` twin, and decide what shows it where nothing hovers.
6. Sizes from `--ctl-*`, and what sits around them by `calc()` of them.
7. Drag alone is not enough: what a drag files or orders has a menu row
   too (the folder menu's Move to, Move up, Move down), keys on its
   grip (the chat's queue, `useDragOrder`'s `keyProps`), or a card with
   the same edits (Settings › Toolbars' selected chip: Show, its place,
   its Position with a button a place each way; a text highlighter's
   editor: its Position, and its menu's actions as buttons).
8. A text field's Enter handler returns early while an input method
   composes (`if (composing(e)) return;`, `composing` in
   `shared/lib/hotkeys.js`), and an `autoFocus` that would raise an
   on-screen keyboard is `!touchTyping()`. A username or account field
   turns capitalization and correction off.
9. A file pick goes through `pickFiles`.
10. A style that follows what an element holds keys on a class the
    component sets where it knows (`Row`'s `noIcon`), not on a `:has()`
    over its children. Chrome checks every `:has()` in the stylesheets
    again on each DOM change of a page, whatever is on it:
    `.setRow:has(> .setIcon:empty)` cost a page of 430 text boxes about
    50 ms of restyle a change ([research/test-speed.md](../research/test-speed.md#november-2026-the-shards-at-their-cap)).
    `:has()` stays for a state only the browser holds, a focus inside a
    control (`.inkCustomColor:has(input:focus-visible)`).
11. On the grid ([Grid and alignment](#grid-and-alignment)): its spacing a
    `--space-*` step, a `--layout-*` line or a `calc()` of them, its text
    in a type role, its rules written with logical properties, and in a
    Settings card its parts on S1, S2 and E1 like the kit's rows.

The conventions ratchet ([Ratchets](#ratchets)) checks items 1, 3, 4, 5
and 9, and item 8's Enter and username fields; the design-token ratchet
checks item 11's spacing, and the Settings browser step its lines.

## Motion

Motion says where a thing comes from and where it goes. It never
decorates and never makes anyone wait. The timings, easings, travel,
scale and blur are tokens ([Scales](#scales)), and a value is chosen by
what the motion does, not by the nearest number:

- **Coming is slower than going.** A surface arrives on `--dur-slow` and
  leaves on `--dur-base`. A toast or a panel arrives on `--dur-long`. Hover,
  press and a tooltip's going take `--dur-fast`. A jump's landed mark
  fades over `--dur-landed`.
- **What moves eases out.** A move, a scale or a resize takes `--ease-out`,
  both ways: a quick start that settles softly. A cross-fade between two
  things in one place takes `--ease-swap`. A badge or a switch's thumb may
  overshoot once with `--ease-pop`, nothing else does. A colour or opacity
  fade leaves its easing out.
- **Small distances.** A surface grows from `--scale-in` and shrinks to
  `--scale-out`. Text lifts `--move-sm`, a toast `--move-md`, a panel
  `--move-lg`. A cross-fade passes through `--blur-swap`, which makes a
  short move read as a whole one.
- **Name the properties.** A transition lists the properties it animates,
  never `all`, so an unrelated change does not ride along.
- **Reduced motion ends everything at once.** The global rule in app.css
  ([Scales](#scales)) covers every recipe; a component adds a rule of its
  own only for a different still state.
- **A theme changes in one frame.** Every colour switches together: for
  the frame that draws the new theme the root carries `.themeSwitch`
  (`applyTheme`, `app/theme.js`), whose rule in motion.css turns every
  transition off, so a button or a row never eases from the old theme's
  colour while the rest has changed.

### Surfaces come and go

`shared/styles/motion.css` holds the recipes, keyed by the surfaces'
classes, so a new menu, popover or dialog moves with no code of its own.
They animate the individual `scale` and `translate` properties, never
`transform`, so a surface's own centring transform stays its own. Both
rest at none, so nothing a surface holds is positioned against it.

| Surface | Arrives | Leaves |
|---|---|---|
| Menus (`ContextMenu`) and popovers (`Popover`) | fades in growing from `--scale-in` over `--dur-slow`, from the point it opens from: `ContextMenu` sets that origin (`growFrom`), a popover grows from its button's corner (top right; `.popUp` bottom left; bottom centre in the compact shell's bar) | shrinks to `--scale-out` fading over `--dur-base` |
| Flyouts (`SubMenuItem`) | fade in over `--dur-fast`: growing, they would make a pass down the rows feel slow | at once |
| Dialogs (`DialogOverlay`) and the lightbox | the backdrop fades in over `--dur-base` while the dialog or picture grows from its middle over `--dur-slow` | together, over `--dur-base` |
| Tips and the citation preview | fade in where they stand over `--dur-base` | at once |
| The PDF selection popup, a note's selection toolbar and the caret's popups ("/", `[[`, `@`, LaTeX) | fade in over `--dur-fast`, so typing never waits on one | at once |
| Toasts: the reminder cards, the status pill | rise `--move-md` into place through `--blur-swap` over `--dur-long` | sink back out over `--dur-slow` (the cards; the pill fades) |

React takes a closed surface out of the page at once. `useLeave(kind)`
(`shared/ui/leave.js`), the callback ref on its root, puts a still copy
of it where it stood, and the copy plays its kind's way out
(`[data-leaving="surface" | "dialog" | "toast"]`) and goes.
`DialogOverlay`, `Popover`, `ContextMenu`, `ThreadPopover`, the
Properties popover, `Lightbox` and the reminder cards carry it. The copy is plain DOM outside React:
inert, `aria-hidden`, without ids or guide anchors, and it takes no
pointer, so nothing in it answers a press or a key. What stands in its
DOM but over the window (a sub-dialog, the caret's popups) goes at once,
so the copy holds none of it. A surface that arrives takes the place of
a copy of its kind still leaving, as a native menu does: only one of a
kind is ever seen going, and never while another stands. A dialog opened
as one closes keeps the dim that was there (`data-over`). One opened
inside a dialog still arriving (Settings opened straight onto an editor,
as the chat's AI tiles do) waits for it to land, unseen, then arrives
itself (`data-wait`): growing together, its backdrop was laid out inside
the growing dialog and snapped to the window as it landed. Toasts stand
side by side, so a toast takes no other's place, and one leaving a stack
that moves (the reminders, hung from the window's bottom) leaves from
where it was seen. Under reduced motion there is no copy. Code that asks
whether a surface is open skips the copies and what they hold
(`:not([data-leaving], [data-leaving] *)`, as `topDialog()` in
appCommands.js does). A box read while a surface is arriving is the
smaller one it grows from: the guide's card waits for its anchor to land
(`arriving(el)`, `shared/ui/motion.js`, which counts only the arrivals
that move or size what they hold).

A pane that takes another's place comes into focus where it stands (a
Settings pane, keyed by its name; a window the compact shell's bottom
bar shows; the library's listing for another view, kind filter, folder
or label, its `.listingIn` played again on it in place), and the guide's
card rises `--move-sm` into place.

A page that takes another's place does not move at all: the switch is
instant and whole, since a fade would only make the reader wait. The tab
pressed is selected in the press's own frame (`selectTab`), the page it
leaves stays on screen, whole and in use, until the new page's tree lands
(`openBlock`), and the new page then takes its place in one frame, its
threads asked for alongside its tree and a PDF's pages drawn where they
were left, with their highlights and margin cards ([pdf_loading.md](pdf_loading.md)
"Coming back to a document"). Until it lands, a press on the tab of the
page on screen, or on the close of the tab pressed, takes the press back:
the open is let go, and the page on screen keeps its tab, not read again.
What an open was asked to land on or do (a `[[ref]]`'s block, the home
menu's Share…) goes with it when a later open overtakes it.

### Things that change in place

What changes without leaving its place uses a widget from
`shared/ui/MotionWidgets.jsx`, whose recipe is in motion.css. At rest each
is plain markup, and a first render never moves.

- **`IconSwap`** `swap from to`: two icons in one slot (copy and its
  check, play and pause, an eye and a struck eye). The one going shrinks
  into `--blur-swap` as the other grows out of it, on `--ease-swap`. Both
  stay in the DOM, so the slot never changes size. Not for an icon chosen
  by an item's kind, and not for a state with a spinner.
- **`MorphText`**: a short label that changes in place (Copy → Copied,
  Save → Saving…). The letters both texts share at each end stay; the
  part between cross-fades and its width eases, so the button around it
  resizes smoothly. Mid-swap, assistive technology reads the new label
  whole. It shows the new label at once under reduced motion, when the
  label changes faster than a swap takes (a progress count), and when an
  ellipsis cuts the old or the new one, and while `still` holds (a label
  a load changed, as a chat reply's read again). Not inside a surface
  placed from its size (the selection popup): its width would move it
  every frame. Mid-swap the label is positioned (`.morph.moving`), so the
  hidden text inside it stays in whatever scroller holds the label.
  Otherwise, low in a long list (the reply pill under a long
  conversation), that text stretched the page past the window: a page
  scrollbar for the length of the swap, and every column narrowed and
  widened again.
  The chat's reply pill is one label from the start of a turn:
  "Thinking", each step running, "Responding", then its summary, every
  change a morph. The one transcript draws it with `StepsPill`
  (`chat/StepsPill.jsx`) for every agent, each message bringing its words:
  Gamma AI's replies and a computer agent's turns alike, in one wording
  (`chat/agentSteps.js`): a computer agent's call of Gamma's tools reads
  as Gamma AI's own call of it, and its finished pill is the same summary
  with its files and commands ("3 steps · read 2 files, ran latexmk").
- **`Collapse`** `open still`: a body under the header that opens it. Its
  row grows from nothing over `--dur-slow` while it comes into focus, and
  folds over `--dur-base`; shut, nothing is rendered, and while it folds
  the body stays, inert. In a column with a gap, the gap above it folds
  with it; while it moves nothing scrolls it (a field focusing itself as
  it mounts). While `still` holds it opens and shuts at once: the outline
  moves only the fold a person makes, and a jump that reveals a block
  opens its parents still, since it scrolls to the block right away. The
  outline's bodies fade in without the blur. Not inside a surface placed
  from its size, which would move as it grows. A native `<details>` opens
  the same way where the browser animates `::details-content`.
- **`Chevron`** `open dir`: one glyph that turns with what it opens:
  `"right"` turns down, `"down"` flips up. A text caret ▸ turns the
  same way with `.turnCaret`.
- **`useSlidingPill(ref, value)`**: the chosen option's frame in a
  segmented group slides to the next one chosen (`Segmented`, the
  library's view and kind toggles). The group renders a `.slidePill` as
  its first child; its stylesheet gives the pill its look.
- **`.shimmerText`**: text that says work is under way (the chat's
  Thinking, a thread's turn's `StateTag` while its agent works) carries a soft
  light across its letters while it holds.
- **`.countIn`**, keyed by the number: a badge's number rises into
  place when it changes; the Inbox badge also pops on when it comes.
- **`FADE_IN`**, spread on an `<img>`: a picture fades in once loaded
  (the library cards' snapshots, the Import and Export dialogs' Zotero
  mark); one already in the cache shows at once.
- **`.loadingHint`**: a lone "Loading…" placeholder that fades in only
  after `--dur-slow`, as a `Reveal`'s fallback does, so an answer that
  comes quickly takes the place of a blank, never of the word (the chat's
  History popover on its first read; a document pane waiting for its
  chunk, the code view for its text, the picture for its pixels:
  `.docViewHint`). A button that reads more says "Loading…" in its
  `MorphText` and is disabled while it reads (the search's Show more, the
  code view's Show all). What
  was read before shows instead while it is read again in place: the
  History popover keeps each page's list, the chat keeps the last twenty
  conversations it showed. Under reduced motion the word shows at once.
- **`Reveal`** `ready k fallback`: where a first load lands (the share
  popover's settings, the Inbox's listing, Recently deleted's pages).
  While it waits it holds, blank, the height its content last had under
  `k`, and its `fallback` ("Loading…") fades in only after `--dur-slow`,
  so a load that answers fast never shows it. Content that takes the
  place of a placeholder comes into focus as a pane does; content ready at
  once is plain. It is a column, and it never eases a height: what holds
  it changes size once, as the content lands, so it is not for a surface
  placed from its size (the thread popover), which would jump. Under
  reduced motion the fallback shows at once. Content already there is
  better than any placeholder: the share popover keeps a target's
  settings while it asks for them again, the Inbox opens each tab on the
  first page it showed last and refreshes it in place, and Recently deleted
  asks for its list with its module, as the pointer or the focus reaches
  its button, so it lands whole. A Settings pane does the same: its reads go
  out as the pointer or the focus reaches its sidebar button, the pane
  before stays until they are in (at most 250 ms), and a pane read before
  shows at once and is read again in place ([settings.md](settings.md)
  "What a pane reads"). Search results, which change with every key, take
  none.
- A switch's thumb travels with `--ease-pop`, its one overshoot.
- **`.shakeNo`**, replayed by removing and adding it: a field that
  refused what was typed shakes once, a small no (a wrong password at
  sign-in).

The desktop shell's and the extension's own stylesheets move on the same
tokens (their copies of tokens.css): the switch's thumb, the buttons, the
extension's drawer and cookie badge.

### Lists that change

A list whose items are added, removed or reordered in place wraps them in
`ListMotion` (`shared/ui/ListMotion.jsx`), which has no box of its own.
Its items are the elements under it with a `data-motion-key`, unique in
the list. An item may hold others, as a row's children body holds rows,
and what it holds travels with it.

- **What moves glides.** The page is laid out at once in its new order.
  An item whose place changed is drawn from where it stood and glides to
  its place on `--dur-slow` `--ease-out`: a Web Animation of `translate`
  ("list-move"), so the item's own animation and transitions are left
  alone, and it carries `data-moving` meanwhile. One interrupted starts
  again from where it was seen.
- **What comes comes in where it will rest** (`enter`, motion.css
  `[data-entering]`). `"fade"`, the default, fades in a moment late, so the
  items around it have opened its room first: an outline's row. `"rise"`
  lifts `--move-sm` into place: a message, a tab. `"card"` grows in as a
  surface does. A fading item never travels, so a box read right after the
  change is its own. A new item that holds one that was already there,
  such as the body a row was just indented into, does not come in. While
  it comes in the recipe stands in for the item's own animation, so an
  item in such a list has no arrival of its own.
- **What goes leaves from where it stood** while the rest closes up over
  its place (`leave`, `[data-leaving]`): `"row"` fades, `"tab"` sinks back,
  `"card"` shrinks away. It goes through a still copy made while it stands
  (`stillCopy`, leave.js), so the list renders the `keys` it holds, in
  order, for ListMotion to see which went. The copy drops its key and the
  attributes in `strip`, those app code finds the list's items by. Without
  `leave` it is gone at once. Its holder should position it
  (`position: relative`), so the copy is clipped and scrolled with the
  list.
- **The scroller around it holds still.** While items are drawn past the
  place the list rests in (gliding from where they stood, leaving from
  there, rising in), a scroller whose box follows its list would hold more
  than it shows: the Background tasks panel, shrunk at once as a finished
  task's bar goes, showed a scroll bar for the length of the glide. So the
  nearest scroller around the list stops scrolling along each axis the
  list fits at rest (`holdScroll`, motion.css `[data-scroll-held]`) until
  every list moving in it has landed. One that scrolls at rest keeps its
  scroll bar, and a motion cut short by the next keeps its hold.
- **Nothing moves** on a first render, in a new `scope` (another page,
  another filter), for a change marked `still` (a load, another client's
  or the agent's edit, a text box's measured size), while it is `off`,
  under reduced motion, or while the list is out of sight. It plays only
  when `shape` changed (by `same`; with neither, the `keys`). Only what is
  near the window moves, and a change that moves more than 60 items or
  brings or takes more than 8 does that part at once (a paste of
  many blocks, Mark all read). `moves={false}` leaves the places alone
  where they transition already (the comment margin's cards).
- **Boxes are the window's**, so an insert above the view that scroll
  anchoring absorbs moves nothing, and a scroll the change forces on the
  list's own scroller glides what it carries: a strip scrolled to its end
  that a close narrows scrolls back, and what is left closes up from the
  left. A glide is turned into the item's own pixels, so an item starts
  from where it stood under a text zoom around the list and under a zoom
  of its own (the Interface size every button carries, as the Comments
  window's rows do).
- **A popup over the window stays put.** An item holding what matches
  `hold`, such as the caret's "/" or `[[` menu, stays still, since a
  moving ancestor would carry it off. Text typed or pasted in the list,
  from any keyboard or input method, and a press outside the list (the
  editing bar's Insert…) land every glide at once, so a popup they open is
  placed against a row at rest. A press in the list aims at what is drawn
  and lands nothing.

`arriving(el)` counts a glide as an arrival, so the guide's card waits
for its anchor's row to land.

The notes outline is the first list on it. Its rows and their children
bodies are the items, with the agent's row still being written (a
create_block streaming, which glides with its neighbours when the person
changes the tree above it) and the backlinks and the tail under them; it
plays only when the tree's shape changed (`sameShape`,
`shared/model/blockModel.js`), so a keystroke or a fold moves nothing.

The chat's transcript is another: a question sent and its reply rise in
together (`enter="rise"`, `moves={false}`, keyed by their places, one
scope per conversation), while a conversation loaded, switched to or read
again shows still: its messages are the ones a load just delivered. Its
rows are keyed by the conversation too, so a switch renders its own from
the first frame, and in a conversation that came from a load each reply's
steps pill opens and shuts at once and its label changes without a morph
and is not read out: only this tab's own reply is a live region. A row
that had ended when it was first drawn holds still the same way whichever
agent it is of (`ChatTranscript`'s rule per row: a computer agent's turn
in a conversation opened from History too), and a computer agent's strip
under the header is a plain line, never read out.

The tab strip (`OpenTabs`) is another. A tab opened rises in, one closed
sinks back out where it stood while the tabs after it glide over its
place, and a tab dragged along the strip moves the others through the
same glides. A tab still gliding under the pointer is not one to swap
with, so a swap never swaps back. Closed at the end of a strip scrolled
there, a tab sinks out where it was seen as the tabs before it glide over
its place from the left. Tabs read from this browser's cache or the
server's copy come still, and so does any change before the person has
pressed or typed anything in the window (the page it opened on getting
its tab): that is the window loading. The strip is as tall with no tab
as with one, so the topbar never grows as the first one opens.

The library's listing, in both views, is another. A row comes in fading
and goes fading, a card grows in and shrinks away, and a delete or an
item its sort moves glides the rest. A listing's `scope` is its view, kind
filter, folder, label, sort, filter text and how many rows Load more has
shown, so typing in the filter box, opening a folder or Load more moves
nothing: the rows arrive at once. Its holders (`.fileList`, `.fileGrid`)
position the copies. The listing mounts once it has loaded (or its read
has failed), so the first one a load or a page left brings is a first
render. The reads that are loads come still: the listing read again on
coming home, on the window's wake or as a metadata lookup ends, an import
started elsewhere landing, and the server's view history landing after
it. Each marks what it sets, and a change is still when all it
changed was read that way, so a delete right after a load still moves.

The small lists are on it too. An empty state can be an item of its own
(its key "empty"), so it fades in as the last item leaves; a section's
header is one, so it goes with its last row.

- **The Inbox**: its rows and day headers; a row read in Unread or
  archived leaves (`"row"`) and a new one fades in. Each tab is a scope,
  and Mark all read empties the tab at once (`still`).
- **A Settings timeline** (`settings/Timeline.jsx`): a new item rises in
  (`"rise"`, a snapshot just made) and one deleted leaves (`"row"`), its
  month head going with its last line; the pending dot at the top comes
  and goes the same way. Each list it shows is a scope (another
  workspace's snapshots arrive at once).
- **Background tasks**: a task that finishes glides past the header to
  the top of Finished (with nothing else running, In progress goes with
  it and Finished's header glides up), one removed leaves (`"row"`), and
  Clear finished takes them all at once.
- **The PDF margin**: a card grows in and shrinks away (`"card"`), and
  `moves={false}`, since stackCards places the cards and their `top`
  moves them on `--dur-slow`. A new comment sent shows in its card over
  the emptied field while it is on its way, and stored, the thread's card
  takes that card's place still, where it stood: the two never stand
  together.
- **The Comments window**: a thread rises in (`"rise"`) and one with a
  new reply glides to the top. A list that fills from none (the page's
  threads loading) comes in still.
- **A thread's comments**: a reply rises in. A margin card opening to its
  whole thread is another scope.

The copies drop the ids the app and the tests find these items by
(`data-inbox-id`; `data-card-for`, `data-thread-id`, `data-comment-id`).

### Trees

A tree of folders and files draws every row with one component,
`explorer/TreeRow.jsx` (its styles `explorer/tree.css`), and takes its keys
and focus from `explorer/useTree.js` ([Keyboard focus](#keyboard-focus)).
There are three: the Files window's (`FileTree.jsx`), a synced folder's
folder view (`FolderTree.jsx`, [work_folders.md](work_folders.md) "The
folder view"), which stands in the listing's place for a work folder's
directory whatever the library's view, and the folder browser
(`FolderBrowser.jsx`, below), which chooses a folder of a store.

- **A row** (`.fileTreeRow`, a `treeitem`): indented by its `--level` (14
  px a level), a guide line down the middle of each folder's chevron above
  it (its `::before`, `--border-subtle`), a 24 px chevron slot (44 px under
  `.phoneUI`, the guides with it), its icon ([File icons](#file-icons)),
  the name cut with an ellipsis, what follows it, and the "⋯"
  `MenuButton` (`.fileTreeMenu`) revealed with the row as a
  `.rowMenuHost`'s. Selected in `--bg-selected`, the focus ring inside, a
  folder a page may be dropped on in `.dragOver`. A "Show {n} more files"
  row ("Loading…" in its `MorphText` while it reads) and a muted note row
  (Reading…, a `.loadingHint`; Could not read this folder. with Try again;
  No tracked files here.) are tree items too. A synced folder's root row
  says who keeps it and how it syncs after the name, a `StateTag`
  (`.fileTreeKeeper`, `vaultState.js` `folderKeeper`: `live` while it
  syncs, `warn` while it does not or its computer is offline, the reason
  in its title), which ellipsizes before the name does (`flex-shrink` 10,
  at most 45 %, the name at least 4em); the library's row (`.folderKeeper`),
  its card's kind line and the folder view's heading say the same.
- **The folder view** (`.folderTree`) is the listing's width: 32 px rows
  in `--fs-md`, hovered in `--bg-block`, selected as the listing's rows
  (`--accent-bg-light`, an accent border), and after each name one column
  table that the header (`.fileListHead.folderTreeHead`, its name column
  starting where the rows' names do) draws too: `fileRowFormat`,
  `fileRowSize`, `fileRowDate`, `fileRowComments`, the pin slot and the
  ⋯, so they line up; a narrow view drops Comments and the date as the
  library's list drops its date. A directory's Format cell counts its
  files. The bar keeps the filter box ("Filter by name") and a sort
  `MenuSelect` of its own (Name, Format, File size, Modified), never
  inherited from the library's sort, and hides the view and kind toggles.
  Rows come and go as directories open: no `ListMotion`, as in the Files
  window. Its heading leads with the synced folder's glyph, follows the
  crumbs with the keeper's `StateTag` and a `MenuButton` for the menu of
  the directory shown, and the synced folder's own crumb spreads
  `menuPress` for its menu. Under `.phoneUI` a row is a grid: the name
  wraps on its line, the cells (`.folderTreeCells`, `display: contents`
  beside the header) go on a muted line under it, the header goes, and a
  file's chevron slot keeps 24 px (a folder's 44).

- **The folder browser** (`.folderBrowser`, `explorer/FolderBrowser.jsx`,
  its rows `folderBrowser.js` `browserRows`) chooses a folder of anything
  listed a level at a time, handed in as a `source` ({name, icon, list,
  create?}, the listing gamma/backup_store.py's `listing`): Settings →
  Backups uses it for a cloud's folder (Google Drive's or OneDrive's, in
  its Edit dialog) and the bucket's prefix (`FolderBrowserDialog`, from Browse… beside the field,
  [settings.md](settings.md)). A bar over a framed tree: the folder chosen
  as `crumbBtn` crumbs from the top in a `nav` (each choosing its folder),
  New folder and Refresh (`ctlBtn`). A press on a folder chooses and opens
  it, on the folder chosen opens or closes it; the keys are the trees'
  (Enter and the arrows open and close, Space chooses); each folder is
  read the first time it opens (Reading…, then a failed read's reason
  with Try again, empty, or that one page of more was shown). Files are
  muted rows with their size and date, never chosen; rows have no "⋯".
  New folder puts a name field (the folder view's rename field,
  `fileRowRename`) among the folders of the one chosen: Enter or leaving
  it makes the folder where the source makes folders (`create`, the path
  it answers chosen, unless another folder was chosen meanwhile; the
  form's Save waits for it, `onBusy`), else draws it until something is
  saved in it, as it draws a folder of the path chosen that is not there:
  tagged `new`, "Not made yet" under it. Only a "/" is refused before the
  store sees a name; the store's refusal is a `FormNotice` under the tree,
  the field keeping its text. Escape drops the field. A dialog holding
  one is `.folderBrowserDialog`, wider than a form's.

### File icons

A synced folder's files and directories are drawn in this stroke set, by
the kind their names say, never by a third-party theme: a theme's filled,
brand-coloured logos would be the one foreign set in the app.
[`shared/ui/fileIcons.js`](../../frontend/src/shared/ui/fileIcons.js) is
the one place the icons are defined: which names give each kind, each
kind's mark and each file kind's tint. `shared/ui/FileIcon.jsx` draws one;
the catalog on the design page
([look.md](../design/look.md#shape-depth-and-icons),
`docs/design/assets/file-icons.svg`) is drawn from the same tables by
`tools/designSheets.mjs`, and `tests/themes.test.mjs` fails while the
committed sheet is stale.

<img alt="Every kind of file on the sheet in its tint, and every kind of directory in the accent folder, each with the first names that give it" src="../design/assets/file-icons.svg" width="100%">

- **A kind** is a concept, shared by files and directories where both
  have it: `code` is a `.py` file and `src/`, `image` a `.png` and
  `figures/`, `tex` a `.tex` file and `paper/`. `fileKind(path)` reads a
  file's whole name (`Makefile`, `.gitignore`), then the name before its
  first dot (`README.*`, `LICENSE.*`), a `.env` or `.…rc` dotfile, then its
  longest dotted extension (`tar.gz` before `gz`; LaTeX's `synctex.gz` is
  `plain`); `folderKind(path)` a directory's name without the dots and
  underscores around it (`.github` is `git`, `__pycache__` `temp`). Case is
  ignored. A file of no kind draws its page's format (`glyphKind`: text is
  `code`, a binary `plain`, a note `doc`), a directory of none the plain
  folder. Each table lists the common names first, which the catalog shows.
- **A file** is `FileGlyph` (`Icons.jsx`), the library's sheet with its
  folded corner, filled `--bg-raised`, its kind's mark (`KIND_MARKS`)
  under the fold, tinted by kind (`KIND_TONES`, a class library.css
  colours): `.pdf` in `--kind-pdf`; `.code` in the accent (code, shell
  scripts, notebooks, TeX, diffs); `.data` in `--kind-data` (tables,
  datasets, JSON); `.media` in `--warn` (pictures, audio, video); the rest
  in `--text-muted`. `--kind-pdf` and `--kind-data` are scheme constants of
  one lightness and chroma, so no theme moves them. A PDF keeps its band at
  a small size and its "PDF" lettering on a card. A library page's sheet
  is the same glyph by its format, so a page looks alike in the library
  and in its synced folder.
- **A directory** is `FolderKindIcon`: `FolderIcon`'s folder with the same
  mark two units higher, in its body (`FOLDER_MARK_SHIFT`), in the accent
  as a library folder is. An open directory keeps its icon: the row's
  chevron says it is open, as a library folder's does.
- **The synced folder itself** (its card, row, Files window root and folder
  view heading) wears `SyncedFolderIcon` (lucide's folder-sync; `FileIcon`
  draws it for `root`), its arrows in the tone of its sync (`.syncBadge`
  in library.css: `--ok` synced, the accent while syncing, `--warn` not
  syncing or offline, the folder's colour where nothing is known), at 16
  in a row and at the cover's size on a card (`tileGlyph`, `size={null}`).
- **A mark** is drawn on the 24 grid, in the sheet's box x 7.5–16.5,
  y 11–19, as `[tag, attributes]` elements in the icon's own stroke, and
  for the 16 px icon first: its 1.6 px stroke is 2.4 units, so two strokes
  stay 3.5 units apart and a small round is a dot (`fill: currentColor`),
  not a ring. Strokes, never letters: a letter a mark's size cannot be
  read at 16 px (the PDF's stamp is a band there). Check a new mark at 14,
  16 and 20 px at a pixel ratio of 1 and 2, in a light and a dark theme.
- **A new kind** is its mark, its tone if it has one, its names in the
  tables and its label in `designSheets.mjs`, which refuses to write a
  catalog missing a mark; then `node tools/designSheets.mjs`.
  `tests/fileIcons.test.mjs` fails on a table naming a kind with no mark,
  or a name listed under two kinds.

## Block editor interactions

`editor/BlockTree.jsx` owns row interactions and the editor's popups;
`editor/BlockCmEditor.jsx` supplies the CodeMirror facade. Opening rendered
text maps the clicked character through `clickToSource.js` and keeps that
line under the pointer. A drag that began on rendered text continues as a
selection in the editor. A blur while the window is unfocused (Alt+Tab or
a file dialog) must not close the editor: `document.hasFocus()` gates the
blur callback, and the browser restores the active element on return.

A row draws what its block is. Plain text is a paragraph: no dot and no label,
only the empty `.dotSlot`, which keeps paragraphs, headings and highlight text
on one left edge. A block placed on the PDF keeps `p.N` (`.blockMeta`) and its
marker; while its editor is open the marker's button gives way to the quiet
`.noteBulletDot`. A list's marker is its own Markdown, so `- x` shows one.
`isPlainNote` in `blockModel.js` is the test for a block that holds only text:
no property but its fold and `t0`. An empty plain note keeps its
`.blockPlaceholder` for the row's height, `.blockPlaceholderQuiet`: the "(empty)"
shows only on a hovered or focused row and never on a read-only page, since a
gap between paragraphs is ordinary, and a copy across the row leaves it out
(`data-markdown-copy-ignore`). Any other empty row, such as a picture or a text
box, keeps its word as something to click.

The row gutter (`.rowHandles`) holds the add button and the drag/menu handle
side by side, as in Notion: "+", then ⋮⋮, then the row. Both are 18 px icons
(`PlusIcon`, `GripIcon`), never glyphs, whose width would be the font's: two
⋮ are 34 px wide on Linux, and the gutter overflowed into the pane's edge and
the sash. Both stay within the
row's height, on its first line and level with its text at any text size, a
heading's taller line included (`--row-line`); on a tall block that is its top.
The gutter is 36 px wide and starts 6 px left of the row's box, so it stays
inside the row's own span whatever the depth: at depth, over the indent and
clear of the parent's guide line; at the top level, over the pane's padding,
which `.blockList` reaches into so the "+" is not clipped, and clear of the
6 px hit margin of the sash beside the pane, which would take the press. A
row's text therefore stands 12 px further right than the drag/menu handle alone
needed. A read-only row has no gutter. `onBlockDragOver` counts in the same
12 px: a drop nests past the row's text edge, 62 px from the row's box, and
`BlockDropIndicator`'s line starts 40 px in, 22 px short of that edge.
Add uses the same sibling creation path as Enter: below by default, above with Alt+click;
a home-library row creates a page. The handle menu copies a link or the block
with its sub-blocks ([Copying and pasting notes](#copying-and-pasting-notes)),
shows the block's Properties ([The properties popover](#the-properties-popover)),
attaches the block to chat (also Ctrl+click), duplicates with fresh IDs and
without highlight anchors (`shared/model/blockCopy.js` `copyFor`), moves to
another page, or deletes. A click on the handle selects its block, as Notion's does; on one of
several selected notes it opens their menu instead ([Selecting
notes](#selecting-notes)).

Clipboard handling preserves Markdown storage:

- A URL offers the existing link/mention/embed choices; Gamma page/citation
  links are stored without host or workspace ([PDF citations](pdf_citations.md)).
- Strict TSV offers Table / Text / Blocks; other multiline text offers Text /
  Blocks, or the placements below. Blocks uses `POST /api/markdown-blocks`,
  the Markdown import parser, and inserts siblings, replacing an empty block
  without children. A list stays list blocks. Notes copied in Gamma skip all
  this and come back as they were ([Copying and pasting
  notes](#copying-and-pasting-notes)); when only their text arrives (a
  plain-text paste), Blocks still rebuilds them from the tab's memory of its
  last copy (`sourceCopy.copiedBlocks`, tested on the raw clipboard text).
- Other multiline text keeps its shape and moves to the level of the line it
  lands on (`mdLines.pastePlacements`; not in a code fence or `$$` math). The
  chooser names the placements by that line's container: At this level (in
  its quote, or beside its list item) / Nested (in a quote inside it, or under
  the item) / As copied / Blocks. Lines copied out of a quote merge into the
  quote they land in; a copied callout keeps its own level and stays a box.
  In a list, pasted lines of text become items. A single line pasted onto an
  empty item takes its place without the chooser (`- eggs` onto `> - ` is
  `> - eggs`), unless its math converts (below). Blocks parses the pasted
  text (its math in dollars, before any placement) and puts the line back as
  it was (`restore`). A paste over a selection takes the selection's place
  in every placement.
- Math pasted as `\( … \)` and `\[ … \]` goes in as `$` and `$$`
  (`editor/pasteMath.js`, [LaTeX editing](latex_editing.md)). The chooser
  then always opens. One line offers Math / As copied, or, onto an empty
  item, its placements and As copied. In every case As copied puts the
  clipboard's own text in.
- What the chooser makes of a paste is part of the paste: one Ctrl+Z takes
  both back, never to the text as first pasted. The choice's editor change
  carries `foldEdit` (`editor/BlockCmEditor.jsx`), and App commits it, and
  Blocks' insertion, through `foldBlocks`, so the block history records no
  step of its own. A choice that lands after the block was typed in (a
  title fetched late) is a step of its own.
- A clipboard containing one HTML table becomes a formatted Markdown table.
  Files upload and insert at the caret ([files and documents](block_centric.md#stage-4--files-and-documents-done-2026-09-13)).

An editable `![[embed]]` card writes to its source block, including checkbox,
image, table, and raw-text edits. Same-page sources use `onChangeText` and the
page's normal save path; cross-page sources use `PUT /blocks/{id}` with `base`
and reconcile the reference cache with the response ([collaboration](collab.md)).
Its editor shares `useMathUi` (`editor/useMathUi.js`: completion and
preview), and image/table paste with the ordinary row editor. The card footer navigates to the source.

### The selection toolbar

Selected text in a note's open editor gets Notion's floating bar
(`editor/SelectionToolbar.jsx`): bold, italic, underline and
strikethrough; inline code, inline equation and link; highlight and Color.
Every tool but Color is a block command of the Formatting group, run on
the editor's text, so a button does what its key does, and its title names
the account's chord. The command's `state` ([hotkeys.md](hotkeys.md))
presses the button (`.modeActive`, `aria-pressed`) where the selection
carries the mark and disables it where the command would do nothing. The
bar does not show where no tool applies, such as math or a code fence.
Color opens two rows under the tools: Default and the eight text colors,
then Default and the eight background tints (`TEXT_COLORS` in
`editor/mdMarks.js`, the palette the "/" color commands write). Each
choice is an "A" drawn as the text would come out, and the selection's
own color is the pressed one. A choice recolors the selection
(`markCommands.colorPlan` over `mdMarks.recolor`): part of a colored run
splits it, runs that end up alike merge, and Default takes the color off.

When it shows is `editor/useSelectionToolbar.js`. A mouse selection shows
it once the button is released, so a drag or a double-click never has it
jump along. A keyboard selection shows it at once. Escape puts it away
until the selection changes. On an on-screen keyboard it stays hidden,
and the editing bar has the same tools. It sits above the selection's
first line, or under its last when there is no room, inside the box the
note scrolls in. It is placed before it is painted and follows that box's
scrolling (`useFloatingPosition` with `follow`), and it is out of sight
while the selection is scrolled away. Its buttons take no focus, and a
press is kept from the editor and the row, so the selection stays where
it was. It joins the shared floating surface, at `--z-refpopup` with the
editor's other popups.

The bar is the shared editor's, not a row's. `BlockCmEditor` with
`formatting` draws it, runs its tools with itself alone as the command
context (`{ editor }`), and takes the Formatting group's keys under the
account's bindings (App's `KeybindingsContext`). Every editor of a note's
text has it: a note's row, a table's cell (`editor/TableCellField.jsx`),
a comment's field and a text box. The block commands (move, indent, a new
block) stay a row's. In the editor's keydown, Escape over a shown bar
puts it away first and goes no further, so neither a popover the editor
sits in nor App's Escape closes anything with it. The owner's `onKeyDown` comes next, with its popups
and keys. The formatting keys come last, for a key the owner left alone.
The selection an editor opens with is its own, not the person's: a cell a
key moved to opens with its whole text selected (`selectAll`), and the
bar waits for a selection the person makes. A press on the bar is no
press outside a comment's popover or margin card (`.selTools` in
`COMMENT_POPUPS`), nor outside a selected text box. The editing bar
follows a note's row only, so on a touch screen a cell, a comment or a
text box has the keyboard's own B / I / U.

### Selecting notes

Text across notes and whole notes are selected as in Notion
(`editor/useBlockSelection.js`; a selection across notes is read in
`editor/noteText.js`, and whole notes' state and pure ranges are in
`editor/blockSelection.js`):

- A drag that starts in a note selects its text in the editor its press
  opened. Once the pointer leaves that note's row up or down, the drag goes
  on selecting text across the notes, from where it started to the text
  under the pointer. Above or below a note that is its start or end; beside
  it, the line under the pointer (`notePointAt`). The editor closes at once
  (`flushSync`) and its selection's anchor carries over to the rendered
  note, placed by its text as other people's carets are (`renderedPointAt`).
  On a read-only note, or in a Ctrl+drag, the browser's own anchor stays.
  The selection is the browser's, set each frame and at the release
  (`setBaseAndExtent`). While it stays in the list,
  `.noteTextSelection` on the list keeps the rows' buttons, handles and
  labels out of it and hides the gap line.
- A selection across notes holds each note's part (`noteTextParts`: the range
  cut to that note's rendered view, and whether it runs past either end).
  A copy takes each part's Markdown (`selectionMarkdown`), with a blank line
  between notes. A Ctrl+drag attaches one chat chip per note, each with its
  part's source range ([ai.md](ai.md#pointing-the-chat-at-notes)). A plain
  drag drops the Selection that the Cursor chip kept from the closed editor.
  Esc selects the notes the text runs across, as Esc in a note's editor
  selects that note. Typing does not edit across notes: a note is edited in
  its own editor.
- A drag from blank space draws a box (`.blockSelectBand`), and the notes
  whose rows it touches are selected. Blank space is a press right on the
  list or on the tree's own boxes between rows (`.listMotion`,
  `.sortableBlockWrap`, `.rowHandles`, `.blockFold`, `.blockChildren`),
  never on a row, a handle, an object frame or the tail below the notes,
  whose press starts writing.
- Either drag scrolls the list while the pointer is within 36 px of its top
  or bottom edge or past it; the box keeps its start where the press was in
  the list. While the box is drawn, `.blockSelecting` on the list stops the
  browser's text selection. The click that either drag's release makes is
  swallowed.
- Shift+click selects from the note being written in (else the selection's
  anchor, else the focused row) to the one clicked; in the note being
  written in it grows the text selection. Alt+Shift+click (⌘⇧ on a Mac)
  adds or removes one note. Ctrl+click stays the chat's.
- Esc in a note's editor selects that note, after its popups had their
  Esc, and Ctrl+A in a note whose text is all selected selects every note.

A selected note takes the notes under it along: they draw selected
(`underSelected` down the tree) and every action works on
`selectionRoots`, the selected notes none of whose ancestors is selected,
in document order. Each row gets a `selected` flag of its own, as it gets
its comment count, so a change of the selection draws only the rows it
changes. The selection is the viewer's own, like the open editor: never in
the tree or the room. Blocks the tree loses leave it (`pruneSelection`),
an editor opening ends it, and a plain press anywhere but a menu lets it
go. It is mouse only: a finger scrolls and a pen writes.

With notes selected, their keys go before every other handler (a capture
listener on the window), unless a text field or a menu has the focus:
↑ / ↓ select the note above the top one or below the bottom one,
Shift+↑ / ↓ grow or shrink from the anchor, Ctrl+Shift+↑ / ↓ move a run of
siblings (`moveSiblings`), Enter opens the last one picked, Delete and
Backspace delete, Tab / Shift+Tab indent and outdent (`indentBlocks`
refuses when one of them is the first of its siblings; `outdentBlocks`
goes from the last), Ctrl+D duplicates after the last one (the copies are
selected next), Ctrl+C / Ctrl+X copy or cut them ([Copying and pasting
notes](#copying-and-pasting-notes)), Ctrl+V pastes after the last one (the
pasted notes selected next), Ctrl+A selects every note and Ctrl+/ opens
their menu. Esc stays App's: it closes the popovers and lets every
selection go, this one too, unless a note's editor took it to select its
note. They are the outliner's own keys, listed
in `commands.js` `fixedKeys` ([hotkeys.md](hotkeys.md)). Dragging the
handle of a selected note moves the selection's roots together
(`_dragState.draggingIds`, `insertBlocks` one after another where the drop
line says). The handle's menu for several notes has Copy, Add
to chat, Duplicate, Move to page… (each root after the one before, so they
keep their order there) and Delete. Every change to the tree is one
`setBlocks`, so one undo step and one batch for the room, and a locked
page's notes refuse what the single-block action refuses
(`blockSelectionAction` in App). On a read-only page (a viewer's, a share
link's, a page set to Reading) notes are still selected, to copy: the
selection's `edit` does nothing there, and Copy runs before the read-only
check.

The PDF selection popup on a read-only page (`PdfViewer`'s `selectable`,
`PlainTip`'s `marks` off) is one `.colorRow` of the read tools alone: Copy
(where nothing may be marked), Copy with citation, Translate and the
paragraph's ⋯. The swatches, Link, Comment, Move here and Add here are
left out. The selection reaches the chat as any does. One rule in the
shared layer, so a viewer gets it too.

### Copying and pasting notes

Notes copied whole (Ctrl+C or Ctrl+X on a selection, the handle's Copy,
Edit ▸ Copy while notes are selected) go on the clipboard in two flavours
at once (`editor/blockClipboard.js`). They are written in one synchronous
copy event: `shared/lib/utils.js` `copyFlavours`, through a hidden
textarea's `execCommand("copy")` or into the browser's own event. Only a
copy event writes a type of its own (the async clipboard cannot), and it
works over plain HTTP too.

- `text/plain`, what every other app pastes. One note without sub-notes is
  its own text. Several notes, or one with sub-notes, are an outline of one
  `- ` per note, its sub-notes indented two spaces (`subtreeMarkdown`).
- `application/x-gamma-blocks`, what Gamma pastes:
  `{type: "gamma/blocks", v: 1, from, page, doc, blocks}`, each block
  `{content, props?, children?}`. It holds no ids. `from`, `page` and `doc`
  are FNV-1a tokens of the server and workspace, the page and its file;
  they only tell a paste whether a place still holds. Past 5 MB or 5,000
  notes the text goes alone, and the status line says so.

The text alone could not carry the notes back. A note whose own text is a
list writes the same lines as a note with sub-notes, a plain note the same
as a list note, and properties have no text. So Gamma parses Markdown
(`POST /api/markdown-blocks`) only from other apps.

A paste reads the type as untrusted, since any web page can write it
(`readBlocks`). `validateBlocks` takes JSON within the caps (5 MB, 5,000
notes, 100 deep, a note's text within the server's 200,000 characters),
walked without recursion. Each property passes only through `COPIED` in
`shared/model/blockCopy.js`: the keys a copy carries, each value read as
its kind (a colour normalised, a picture's or stroke file's address an
upload, a link http(s) or relative, a recording finished and held by no
tab). The server checks the inserts as it checks any edit. Without the
type a paste is text, even of this tab's own copy; then only the chooser's
Blocks row rebuilds the notes, from the tab's memory of its last copy when
the text is exactly that copy's (`sourceCopy.copiedBlocks`). Ctrl/⌘+Shift+V
reads no notes: Chromium leaves the type off that paste, and a keydown flag
(by the key's place, `KeyV`) does it in the other engines. A share link's
page has no workspace, so its copies count as another workspace's.

Where pasted notes land:

- In a note's editor, several notes, nested ones or one that is more than
  its text go in as blocks beside the note, with no chooser. A selected
  range goes first, and an empty line gives its place. One plain note goes
  in as its text at the caret, as written (no `pasteMath`). In a text box,
  a comment, an embed or the chat composer a Gamma copy is text, as
  written.
- With notes selected and no editor (Ctrl+V, Edit ▸ Paste), after the last
  one, the pasted notes selected next (a document `paste` listener in
  `useBlockSelection.js`; the `before*` events cancelled so WebKit offers
  the menu items). Another app's text is split by
  `POST /api/markdown-blocks`, or goes as one note where that fails (a
  signed-out share editor). A paste of image files is the page's
  (`markup/usePictures.js`).
- A read-only page, one set to Reading, and a locked page's notes take no
  blocks; on a locked page the text goes in as text.
- A paste is one `setBlocks`: one undo step (the status line's Undo), one
  batch for the room, one suggestion in Reviewing.

What a pasted note keeps is Duplicate's rule (`copyFor`, by where the copy
lands; Duplicate's own place is `SAME_PLACE`):

| What | Kept when | Otherwise |
|---|---|---|
| Text, sub-notes, fold, `t0`, quote, colour, style, transcript, a sheet's paper, a link's address | always | — |
| A highlight's, link region's or text range's place on its document | on another page of the same document, in the same workspace | left out; quote, colour and style stay (on its own page a copy would draw the mark twice) |
| A text box, picture or handwriting on a PDF page | on the same document, in the same workspace (on its own page, over the original) | a box is a note of its text, a picture a note of its image line, handwriting a note of its caption, or left behind and counted in the status line (a paste of nothing else changes nothing in the editor) |
| The same on a sheet of paper | under a sheet (a pasted sheet's own sub-notes too) | as above |
| A link's target page or highlight, a note's highlight, a recording | in the same workspace | left out; a recording is a note of its title |
| The agent that made it, Zotero's marks, the annotation it came from, a recording's hold on the microphone, any key `COPIED` does not list | never | — |

Every copy takes new ids; `[[refs]]` in the text stay as written. Roots
selected at different depths paste as siblings, each with its own
sub-notes. A cut pastes as a copy, with new ids; Move to page moves notes.
A text selection across notes copies text, not notes
([Selecting notes](#selecting-notes)). `tests/blockClipboard.test.mjs` and
`tests/blockCopy.test.mjs` (which also holds every Properties catalog key to
a decision) pin the format and the rule; the browser step "notes copied
whole paste back as they were" drives it.

## File map (frontend/src)

| File | Owns |
|---|---|
| `app/App.jsx` | routing, block-tree editor state, docks, the page's live session glue, AI chat glue (decomposition in progress) |
| `documents/formats.js`, `documents/pageDocument.js`, `documents/documentView.js`, `documents/viewers.js`, `documents/DocumentPane.jsx` | a page's document ([documents.md](documents.md)): a file name's format and language (twin of `gamma/documents/formats.py`), the one read of what a block carries (`pageDocument`, the view, and its predicates `ownHash`, `fileHash`, `isPdf`, `pdfFileHash`, `inPlace`, `isListed`, `sourceAddress`; `documentViewerUrl`, `documentFileUrl`, `copyDocument`), which viewer a page shows and whether it shows (`documentView`, App's `docView` and `PagePane`'s), the viewer registry and what each pane brings to the frame (`viewers.js`), and the pane that draws the viewer it names: the PDF and the notebook from the host's render functions, every other format from its own lazily loaded viewers, given one surface object |
| `documents/viewers/TextViewer.jsx`, `documents/viewers/FindPanel.jsx`, `documents/viewers/FileViews.jsx`, `documents/viewers/textLoad.js`, `documents/viewers/hljsTags.js`, `documents/viewers/viewers.css` | the code view ([above](#the-code-view)) and its Find row, the picture ([above](#the-image-view)), the player and the file pane; the file's head and its decoding; the grammar tokens mapped to the notes' `.hljs-*` palette; their layout and the CodeMirror chrome on the tokens |
| `shared/ui/regionDrag.js`, `shared/ui/regionGeometry.js` | the one region drag of the PDF page and the picture ([The PDF viewer](#the-pdf-viewer)), and its arithmetic: the drag's rectangle, the click threshold, the picture's frame, a region's stored `image_position` and the fractions it is drawn by |
| `comments/NoteBadge.jsx` | the speech-bubble badge at a highlight's or a region's edge: a note's hover tip, the threads' count, the popover's anchor where no margin card shows them |
| `collaboration/usePageCollab.js`, `shared/model/blockOps.js`, `collaboration/Presence.jsx` | the live session (ops out, ops + presence in), the pure tree diff/apply, the avatar stack / row chips ([collab.md](collab.md)), and `PersonAvatar`, the avatar of someone not on the page by username (a share's owner), `AgentAvatar`, an agent's by its kind (`agentKindIcon` in `chat/agentIcons.js`: Gamma AI's sparkles, a computer agent's bot, a connection's link, on a neutral disc; its glyph 14 in the 20 px disc, 10 in a highlight row's 16 px one, the `size` prop), and `ActorAvatar`, whoever wrote or did something, either one by its `kind` (a comment's author, a Comments window row's, an Inbox item's actor, a person or an agent in the `@` menu), so an agent never reads as a person named after it |
| `collaboration/MirrorPopover.jsx`, `collaboration/MergeResolver.jsx`, `collaboration/conflictKinds.js`, `settings/SettingsMirrors.jsx` | a clone's sync pill with its settings and conflicts views, the conflict card + the row chip, what each kind of conflict row says (pure), Settings → Workspaces' synced rows (`SyncLinkRow`, a clone's, a Zotero link's, a publication's) and its Zotero section ([mirror.md](mirror.md)) |
| `app/boot.js`, `app/theme.js` | the first load's reads, sent as `main.jsx` starts and taken once by the code that would ask for them (`startBootReads`, `takeBootRead`: the server's config, the session), and the account's theme and language put on from the session's `profile` (`adoptAccountLook`, `languageSeen`; [settings.md](settings.md), [i18n.md](i18n.md)); the theme list (`THEMES`, `DARK_THEMES`, `themeScheme`) and `applyTheme`, which changes every colour in one frame ([Motion](#motion)) |
| `app/prefDefs.js`, `app/prefs.js` | every preference's key, default, codec and scope (`PREFS`); the hooks that make them state (`useAppPrefs`) and sync the account-scoped ones (`useProfileSync`) |
| `shared/model/barLayout.js`, `app/topbarItems.js`, `app/pageHeaderItems.js`, `app/viewerToolItems.js`, `app/barItemMenu.jsx`, `app/BarMore.jsx`, `settings/BarConfigurator.jsx` | a bar's order and modes (`defineBar`: the preference's codec, the edits, where each item goes, the Settings zones and drops) and the three bars on it: the topbar's configurable buttons, each on the bar or a row of the account menu with its popover anchored where the button would be (`.offBar`), the page header's buttons, each beside the title or a row of the ⋯ at their end, and the viewer strip's tools, each on the strip or a row of its ⋯ menu; an item's own choices as menu rows (`barItemRows`), the ⋯ a bar with hidden items ends with (`BarMore`), and the Settings tiles that arrange them ([settings.md](settings.md#bars-order-and-modes)) |
| `shared/ui/useDragOrder.js` | the one drag-to-reorder, by a hold on a button or by a grip, with its keys, within one container or across zones ([above](#reorder-by-dragging-shareduiusedragorderjs)) |
| `settings/SettingsDialog.jsx` + the `settings/Settings*.jsx` panes | the Settings dialog (`SettingsKit.jsx` holds the rows and the small controls a row holds, incl. `PersonRow` (one person in a list of who has access or who is invited: the share popover, a workspace's members, Settings → Users' invitations), in the startup chunk; `DialogKit.jsx` the editor dialogs and the forms in them (`SubDialog`, `Step`, `Field`, `CopyField`, `DialogButtons`, the unsaved-edits guard, `PictureChoices`/`IconChoices`, `CharSlider`), which only lazy surfaces draw; `SettingsPaneKit.jsx` those only the panes use (`PaneHead`, `PaneOverview`, `Stat`/`StatText`, `Stepper`, …); the bigger widgets are modules of their own in the lazy Settings chunk: `ScrollBox.jsx` (and `FilterField`), `AccountPicker.jsx` (the search-box-over-account-rows people picker, the share popover's too), `Timeline.jsx`, `SearchSelect.jsx`, `LogBox.jsx`, `PaneIndex.jsx`, Workspaces' `WorkspaceList.jsx`, the Keyboard pane's `ShortcutBrowser.jsx` and Toolbars' `TileEditor.jsx`, with `BarConfigurator.jsx` and `TextHighlighters.jsx` on it, each with its stylesheet, their pure parts in `timelineGroups.js`, `listFilter.js`, `workspaceList.js` and `shortcutViews.js`; the Server pane's log, what it keeps and where its Log tile lands, in `serverLog.js`) |
| `settings/settingsReads.js` | what the panes read through one store while the dialog is open: `PANE_READS` (each pane's paths, in order), `useSettingsRead(path, {poll})` for a section, `useSettingsReads` for one whose paths it learns as it goes ([settings.md](settings.md) "What a pane reads") |
| `settings/sectionPrefs.js`, `settings/syncState.js` | which account preferences each settings section holds (`SECTION_PREFS`), and how their sync reads: a section's scope tag (`profileSyncState`, "account" at rest, `spinningTag` for a save held spinning) and the Settings sync row's hint (`cloudSyncHint`) ([settings.md](settings.md)) |
| `settings/settingsNav.js` | a pane's way to the rest of the Settings dialog: `useSettingsNav()` → `{go(paneId, label, intent), has(paneId), pane}` (open a pane, or stay, and focus a `data-setting`, through the dialog's draft guard) and `useJumpIntent(label, onIntent)` for the target that takes the intent (a log opened filtered) ([settings.md](settings.md) "The Settings dialog") |
| `settings/SettingsAppearance.jsx` (+ `appearance.css`), `settings/SettingsLibraryDisplay.jsx` | the Appearance pane (the theme gallery, four to a row, smaller on a narrow pane, with the Dark PDF pages row under it; the Colors card: the colour pickers, whose menus show each group's swatches, then the colour groups) and its Library section (a live `PageCard` over its switches) ([settings.md](settings.md)) |
| `settings/SettingsReading.jsx` (+ `reading.css`, `highlightMatching.js`), `settings/SettingsHandwriting.jsx` (+ `handwriting.css`) | the Reading & editing pane (Highlight matching's slider ending the Opening & replacing PDFs card) and the Handwriting pane (Your pens, a read-only picture of the strip's preset group) ([settings.md](settings.md)) |
| `settings/SettingsToolbars.jsx` | the Toolbars pane: Top bar, Viewer tools and Text highlighters ([settings.md](settings.md)) |
| `settings/SnapshotBrowser.jsx`, `settings/snapshotTimeline.js` | Settings → Backups › Saved snapshots: a `SearchSelect` of the workspaces and Back up now over a `Timeline` of the one chosen and its `TimelinePanel` detail (Download, Restore, Delete as the account may), the filters shown only where they filter; the server's snapshots and the stores' copies merged by name, the lines' titles, dots and dates in the pure `snapshotTimeline.js`, which Server › Data safety's server backups timeline reads too ([settings.md](settings.md)) |
| `settings/BackupTasks.jsx` | Settings → Backups › Automatic backups: a row per task in the section's card (its last run's state a dot in the glyph's place, what it does over its runs, the Enabled switch and an `ActionMenu`: Run now, Edit task, Duplicate task, and Delete task a `danger` row) and its editor `SubDialog` (a `WorkspacePicker`, Contents and the weekdays a `Segmented` and a `ToggleGroup`, frequency and retention `MenuSelect`s, the cron preview); Add task a `uiBtn sm` on the section's rule ([settings.md](settings.md)) |
| `settings/SettingsCloudSignIn.jsx` | Settings → Users › Sign-in's Gamma Cloud rows (the Sign in with Gamma Cloud switch, Who may join, the folded connection details: the account server and the server client; `CLOUD_POLICIES`) and Account & sync's Cloud account and Settings sync rows ([cloud_accounts.md](cloud_accounts.md)) |
| `settings/SettingsAccount.jsx` + `account.css` | Settings → Account & sync: the profile head, Storage (`StorageBreakdown`: the account's storage as one bar of a slice per workspace and its legend), Gamma Cloud, Publishing |
| `settings/SettingsUsers.jsx` + `users.css` | Settings → Users: the summary tiles, Accounts (default quota, the searchable, faceted list, the one account editor), Waiting to join; it holds SettingsCloudSignIn's, SettingsGuests' and SettingsReports' sections |
| `settings/SettingsAi.jsx`, `settings/ConnectionCard.jsx`, `settings/ProviderForm.jsx` (+ `modelsPane.css`), `settings/connectionStatus.js`, `settings/planWindows.js`, `settings/providerEditor.js`, `settings/aiServices.js` | Settings → AI → Models: Connections (the first run's `ServiceTiles`, then a `ConnectionCard` each: logo, name, billing tag, one `StateTag` status read by `connectionState`, the credential line, model chips folded past six, the plan's one line by `planSummary`, Test / Edit… / ⋯), What each task uses, and an admin's Shared with everyone; the connect dialog and its state ([settings.md](settings.md) "Models") |
| `settings/SettingsAiUsage.jsx`, `settings/UsageChart.jsx` (+ `usagePane.css`), `settings/usageChartData.js` | Settings → AI → Usage: the period, the tiles (three of them the chart's tabs), the chart whose bars the period picks (`chartSpan`), Plans, By task narrowing By model (`UsageTable`, eight rows and Show all), the Danger zone ([settings.md](settings.md) "Usage") |
| `transfers/ImportExport.jsx`, `transfers/BibliographyReview.jsx`, `transfers/transferFormats.js`, `transfers/transferDialog.js`, `shared/illustrations/` | the Import/Export dialogs (the Export dialog's Bibliography review in `BibliographyReview.jsx`), the formats (`transferFormats.js`), their format/source rules (`resolveExport` / `resolveImport` in `transferDialog.js`), the card rows (`CATEGORIES`: This paper, Papers, Notes, Handwriting apps, Library) and the decorative previews ([import_export.md](import_export.md)) |
| `transfers/ImportReviewDialog.jsx`, `transfers/ImportTree.jsx`, `transfers/importApi.js`, `transfers/importReview.js` | the import review: upload → review → import → summary in one `SubDialog` (filter `Segmented`, source and destination trees with checkboxes), the `/api/jobs/import-preview` and `/api/import/review` calls, and the pure selection/filter/tree helpers ([import_export.md](import_export.md)); `ImportTree` also draws the tracking dialog's tree, whose folders are read as they open (`onOpenFolder`) and whose boxes are its own (`boxOf`) |
| `shared/lib/xhrUpload.js` | the one multipart upload: progress, a processing callback, abort by function or `AbortSignal`, the workspace and tab-identity headers; behind `FileChip.postFile`, PDF uploads, backup restores and the import review |
| `shared/lib/keepalive.js` | the page's one ledger of `fetch` `keepalive` requests: each sender asks it for room in the browser's 64 KiB of keepalive bodies by priority (the queued page edits, then the small recoverable requests, then handwriting), and a request that does not fit goes as a plain fetch ([collab.md](collab.md) "Keepalive") |
| `pdf/noteAnchor.js` | where a highlight's note badge sits: the geometric last line of its rects, not the last stored rect |
| `shared/model/gammaLinks.js`, `GammaLinkCard` / `CitationPill` in `shared/ui/Widgets.jsx` | links into this library (page / block / citation / line) classified once and drawn the same in the chat and in notes: a page or block link as a card, a citation of a PDF passage or of a text file's lines as a compact pill with a hover preview ([pdf_citations.md](pdf_citations.md)) |
| `pdf/pdfCitation.js`, `pdf/PdfCitationOverlay.jsx` | a citation link → the quoted passage highlighted on the cited PDF page ([pdf_citations.md](pdf_citations.md)) |
| `shared/lib/copyImage.js` | a shown picture (an `<img>` or an inline `<svg>`) to the clipboard as an image: the async clipboard writes only `image/png` and, in current Chromium, `image/svg+xml`, so a PNG goes as it is, another bitmap is redrawn as a PNG pixel for pixel, and a vector picture goes as its SVG at the shown size on the shown background (`shownSvg`) plus a PNG of that at twice the size. The `ClipboardItem` takes promised blobs, so Safari keeps the click's gesture; `canCopyImage` is false outside a secure context, where no legacy copy carries an image |
| `shared/lib/canvasSize.js`, `pdf/scrollSnap.js` | the canvas backing-store cap and the one-finger scroll alignment along the pages' run ([pdf_loading.md](pdf_loading.md)) |
| `shared/lib/viewerZoom.js`, `shared/model/zoom.js` | the Ctrl+wheel and two-finger pinch/pan gestures both zooming viewers read, and the zoom limits every entry point clamps to (above) |
| `shared/lib/stableActions.js`, `shared/lib/keepIfSame.js` | what a memoized row or page relies on: one stable wrapper per handler name calling the latest handler (`useStableActions` for the page tools, `makeStableActions` for the outliner's `rowProps`), and a derived map or object kept by identity while it reads the same (`keepIfSame` with `sameMap` / `sameObject`) ([frontend-refactor.md](frontend-refactor.md)) |
| `chat/ChatDock.jsx` | the AI chat panel (incl. agent wiring); header = a `.ctlBtnRow` of `.ctlBtn` icon buttons (the PDF zoom column's buttons laid flat) with the ⚙ settings popover, which holds the Tools switch (a settings `Toggle`, never a header button of its own); the setup card's agent tiles each led by its agent's icon (16) |
| `chat/AgentPicker.jsx`, `chat/ModelChip.jsx`, `chat/agents.js`, `chat/useLocalAgents.js` | the chat header's agent picker, a ghost `MenuSelect` pill before the header's buttons while there are several agents, its icon alone in a narrow header (`dockHeader` under 27rem) (each with its hint while it cannot answer — "offline", "not ready" — then Manage agents…); the composer's model chip, "GPT-5.5 High", whose panel (a `MenuSelect` `listbox` with `popup` "dialog") is Codex's: the Fast button, the effort over the model's name and the reset, over the effort's `StopSlider`; the middle opens the models it switches between (Gamma AI's the one in use and the chat models, with All models… and Manage models…); the one agent list they, the comment field and Settings read (pure: Gamma AI, then this computer's agents the account turned on, or the agent of the computer that keeps the page's synced folder); and the per-window store of `GET /api/local-agents` ([ai.md](ai.md#the-picker)) |
| `chat/computer/ComputerStrip.jsx` | a computer agent's strip under the chat's header: a plain line (`stripLine`: the agent and where it works, kept while a turn runs, whose progress is the pill's; a spinner while it is checked, a shield while it waits for an answer, amber while it cannot run, is away or paused), Continue in a terminal and Show in Explorer ([local_agents.md](local_agents.md)) |
| `chat/computer/PlaceChip.jsx`, `chat/computer/usedDirs.js` | the folder chip at the start of a computer agent's composer bar: a borderless `MenuSelect` (`.chatPlaceChip`, styled with `.chatModelChip` and giving way first) opening up from its left edge (`start`), the folder glyph and the directory's name (`names`: shown as it is), its menu *Works in* (Its own directory, then the offered directories, the ones used last first), *Add folder…* after a rule in the desktop app, its rows `locked` once the conversation has a turn; and this browser's record of the directories conversations began in ([local_agents.md](local_agents.md)) |
| `settings/SettingsAgents.jsx`, `settings/localAgentRows.js` | Settings → AI → Local agents (pane id `agents`, `BotIcon`, the AI group's first, in the rail only where a section of it would show: `chat/agents.js` `showsLocalAgents`): this computer's agents with their `Toggle` and each one's rows nested under it (`.setSubRows`: what it may run, a `Segmented`, and its people, a row per person with a `categoryTag` chip per workspace whose × takes them off there), the Directories section with *Offer a directory…* on its rule, each directory named by its name with a ⋯ `ActionMenu` (Rename in place with `NameInput`'s `onDone`, Move…, Stop offering), outside the desktop app one notice saying what can change there and the rest said as `uiTag`s, not disabled controls; the other servers using these agents with *Add a server…* on their rule, each one's switch nested under its row; and the account's other computers as one compact list, a row per computer with its state as a `.metaCell` dot and its agents as tags (`localAgentRows.js`, pure: the rows' words; [settings.md](settings.md)) |
| `settings/SettingsIntegrations.jsx`, `settings/connections.js`, `settings/integrations.css` | Settings → AI → Integrations: the assistant picker as `GlyphChoices` tiles with the makers' logos (`ProviderLogo`), its steps' optional parts in `Fold`s (a ghost button with a turning `Chevron` over a `Collapse`, not `<details>`), the whole setup folded under Setup steps once something is connected; Connected apps, a row per connection under a caption per group (assistants, access tokens, computers) with one status line and, under it (`.setSubRows`), what it may do as `.intgChip`s (a level glyph and the workspace) named by one sentence for a screen reader; Choose workspaces and New token… as `SubDialog`s; a connection's changes as a `Timeline` with its `TimelineDetail` (`connections.js`, pure: the groups and every word of a row; [settings.md](settings.md)) |
| `chat/ChatTranscript.jsx` | the chat's one transcript, whichever agent the conversation is with: the rows of Gamma AI's messages and of a computer agent's mapped into their shape (`chat/computer/computerChat.js` `shownMessages`), the steps pill (`AgentSteps`), the cards a reply waits on, its changes, its error card and its foot; what a row offers comes from the handlers passed, never a second set of rows for another agent ([ai.md](ai.md#a-computers-agent-in-the-chat)); the rows memoized, and drawn only near the transcript's view ([ai.md](ai.md#a-long-conversation)) |
| `chat/ChatQueue.jsx` | the queue above the composer, a `--bg-field` card the composer's box overlaps, the composer's own colour: one `.chatQueueRow` a queued message, its grip (the queued glyph, the ⋮⋮ grip where a pointer is over the row; `useDragOrder` "handle"), its first picture, its text on one line (an `AutoGrowTextarea` in its place while edited), Steer or Send as a `uiBtn ghost sm`, Delete and ⋯ as `ctlBtn`s (the ⋯ a `useMenuTrigger` menu above), a spinner and "Steering…" while the reply takes it in; a "Steered" line in the user's bubble where the reply took one ([ai.md](ai.md#queue-and-steer)) |
| `chat/StepsPill.jsx` | a turn's steps pill, worded by its caller (ChatTranscript's `AgentSteps`, for Gamma AI's replies and a computer agent's turns alike): `MorphText` label, spinner and `.shimmerText` while live, a shield while it waits for the person, a clock and still words while a computer agent's turn is queued, a check and the failed / not allowed counts once done, the steps under a `Collapse`, the whole in the `chatStepsFold` fold ([Things that change in place](#things-that-change-in-place)) |
| `chat/ChatErrorCard.jsx`, `chat/ChatHistoryPop.jsx`, `chat/GrantChip.jsx` | the pieces the chat draws the same for every agent, Gamma AI and a computer's: the error card a failed reply or turn ends in (headline, a sentence, `uiBtn sm` actions such as **Retry**, a "Details" `<details>`; `compact` without the sentence); the History popover (search field, `.chatHistRow` rows with a `menuPress` row menu of the caller's items, each opened by a press, Enter or Space, the loading / empty / no-match hints; a row that cannot open now is `aria-disabled`, faint, and titled with the reason, which a press on it puts in the status pill; each row led by its agent's icon and named by it while the chat has several, a computer agent's after its title in `.chatHistBy`; a `section` of the caller's under a `popoverSection` caption in the same rows, the CLI's sessions, *Codex sessions in paper*, the caption ending in a compact `ctlBtn` refresh, a busy row's reason on a muted `.chatHistDetail` line, the row being opened a spinner in its age's place); and the composer's **Allowed in this chat** chip (`chatGrantChip chatGrantShield`: a shield alone, turning to × under the pointer or the focus; its title names the grants, a press takes them back). A new chat surface uses these, never its own copy |
| `pdf/PdfViewer.jsx` | the custom pdf.js viewer. A highlight's colour (`#rrggbbaa`, `shared/model/palette.js`) rides in `--hl` beside the dark-page variant the viewer derives for it (`darkPageColor`: the same hue, saturated, at a middle lightness, mostly transparent; `--hl-dark`, and `--hl-dark-line` for an area outline, which also draws a commented passage's underline on a light page), so on a dark page — Flip page colors or Gamma Dark — app.css draws that with normal blending in place of the screened pastel, whatever app the colour came from. The selection popup's swatches are the account's wash palette (`usePalette`, `shared/ui/paletteContext.js`), drawn in a one-shot style, then the account's text highlighters as square glyph buttons (`.markBtn`, `pdf/MarkTools.jsx`, [settings.md](settings.md#text-highlighters)), every mark's hit area at least 30 px through an `::after` past its edge; a passage marked by a line draws it by `data-hl-style` in `--hl-mark`, its colour's line tone (`lineColor`), and a flipped page's `--hl-dark-line`. A jump to a highlight (its note's dot, a deep link, a search hit) pulses it once in its own hue: App's `triggerFlash` → `flashHighlightId` → `.pdfHlFlash` on its rects, a still ring under reduced motion |
| `ink/ink.js`, `ink/finishStroke.js`, `ink/inkInput.js`, `ink/stabilizer.js`, `ink/shapes.js`, `ink/gestures.js`, `ink/fingerChords.js`, `ink/stripKeys.js`, `ink/pencilActions.js`, `ink/hostInk.js`, `ink/ruler.js`, `ink/shapeTool.js`, `ink/zoomWindow.js`, `ink/surfaceScale.js`, `ink/inkStore.js`, `ink/inkFlush.js`, `ink/inkJournal.js`, `ink/inkLive.js`, `ink/grain.js`, `ink/InkStylePicker.jsx`, `ink/ZoomWindow.jsx`, `ink/InkLayer.jsx` | handwriting ([handwriting.md](handwriting.md)): the stroke codec + geometry (pure), the finish pipeline and brush table (the only width laws), pointer sampling, Smoothing, the shape recogniser, scribble detection, finger chords, the strip's keys, the Pencil mapping, the iPad shell's side of a stroke, the ruler, the Shapes tool's drag, the zoom window's rules, a screen distance in a surface's points (Duplicate's offset), the files/drafts store, the flush plan, the drafts journal, the peers' wet strokes, the pencil grain, the Style picker, the zoom window's panel, and the page layer + selection menu (`.inkEditMenu`, placed by `useSelectionMenuAnchor`) + notes card + `ColorChoices`, the swatches and custom colour that a pen preset's row, a text box's style and the selection menu's Color and Fill rows share |
| `markup/MarkupToolbar.jsx`, `markup/MarkupLayers.jsx`, `markup/PageTools.jsx` | the tool strip (`.pdfInkBar`: `ctlBtn`s and `colorBtn` swatches; the Text tool's `TypeIcon`), the one mount of a page surface's layers (text boxes, then ink), and the tools context they read, with `armedClasses` for a surface's armed-tool classes ([handwriting.md](handwriting.md)) |
| `markup/TextBoxLayer.jsx`, `markup/useTextBoxes.js`, `markup/textBox.js`, `markup/markup.css` | text boxes ([text_boxes.md](text_boxes.md)): the boxes of a page (frame, width handle and band in screen pixels over a box sized in the page's points), the box menu (the handwriting menu's `inkEditMenu` rows: `TextSizeIcon`, `PaletteIcon`, `PaintBucketIcon`, then Duplicate, Show note, Delete), and `TextStyleChoices`, the size numbers, the pen palette through `ColorChoices`, and the four backgrounds ("none" a struck-out swatch, `.textNoBackground`) that the menu and the strip's Text row share; the notes row's `TypeIcon` marker (`.textBoxMarker`) |
| `search/SearchPanel.jsx`, `search/snippets.js`, `search/queryParse.js`, `search/searchFilters.js`, `library/librarySearch.js` | workspace search (Ctrl+F); `MarkedText`, the query's matches as `mark.searchMark` (quick open's rows and the `[[` picker's too), over the pure result text of `snippets.js`; the typed qualifiers' grammar (`queryParse.js`) and table (`searchFilters.js`), whose dropdown is the shared `.categorySuggestions` list (role listbox, quick open's option props) placed by CSS under the input, and whose "searched as text" line is `.searchHint.warn`; the title scorer it shares with chat, and the library matcher (title + folder/label chips) shared by the home filter box and quick open |
| `library/QuickOpen.jsx` | quick open (Ctrl+P): a `.reportOverlay` palette over the library ([home_library.md](home_library.md)) — no query: recents, open tabs, the rest; a query: pages, files (a member's: the server's rows, each a `FileOption` with the matched spans as `mark.searchMark`), folders and labels in sections (the listbox named "Pages, files, folders and labels"), then the search-everywhere and create-page actions, with Palette's `note` line while files are asked for, on a failure, or when nothing matched; rows are the chat mention picker's `chatMentionOption`; a query starting with `>` (Ctrl+Shift+P) is the command palette over App's `paletteCommands()` ([hotkeys.md](hotkeys.md)) |
| `library/PageOption.jsx` | a library page as a picker option, for quick open and the chat mention picker: kind glyph, marked title, authors and year, folder/label chips, then a check, "Current" or the time; also the Recent / Open tabs / Everything else headings (`recencySections`). A work folder's file is one row wherever a picker lists it (a recent, a tab, a title hit, a file the server found): `FileOption`, its file's name in bold over its place in `small.quickOpenPath` ("W / a / b", `explorer/workPaths.js` `filePlace`, the one spelling of a file's place, which the search panel's lead and the crumbs share), its library folders and labels (`filingChips` leaves a file's directory out), then the same end |
| `chat/ChatComposerInput.jsx`, `chat/ComposerPicker.jsx`, `chat/paperMentions.js` | the chat composer's field and its pickers' shared shell: the "@" mention picker (quick open's page list over the composer) and the "/" skill picker ([skills.md](skills.md#running-a-skill-from-)), mention text edits and `MAX_CHAT_REFERENCES` (six attached pages plus the current page), a sent message's mentions (`pageMentions`, drawn in its words as `.chatMsgPage`) and the pills of what it carried, each page once (`sentChips`, `.chatPdfChip`) |
| `chat/ApprovalShell.jsx` | the one shell of every card a call waits on while the user decides: Gamma AI's (`ApprovalCard`) and a computer agent's (`AskCard`, in `ApprovalCard.jsx`). The caption and head, the card's preview as children, the answers that allow as props (`[{decision, label, primary, danger, title, disabled}]`), then a spacer and the ghost **Don't allow**, which opens the line for what to do instead (focused unless `touchTyping()`; Enter declines, Escape or **Back** closes it). Once answered it says "Allowed. … goes on…" / "Not allowed. … goes on without it…", by the agent that asked (Gamma AI by name, never "the assistant"), and a refusal as an inline `role="alert"` line (`useApprovalAnswer` + `ApprovalAnswers`). Its `WordDiff` is the one word diff: a card's preview, a revert that stopped and a refused Reject by a suggestion's buttons draw it. A new card a call waits on is this shell, never a copy of its rows |
| `chat/ApprovalCard.jsx`, `chat/approvals.js` | the card a tool call waits on while the user decides ([ai.md](ai.md#asking-before-a-call-approvals)), on `ApprovalShell`: the fetch handoff card's look (accent border and tint), a caption naming the permission, the change as a word diff (`del` on `--danger-bg`, `ins` on an `--ok` tint), then the answers (`toolAnswers`): **Allow once** primary, **Allow in this chat** and **Always allow**, and **Don't allow** ghost. The buttons never take the focus themselves. A card for a call naming several pages has a counted headline ("Rename 37 pages"), one diff line per page in the same scrolling box, and `.chatApprovalNote` lines for a folder or labels made first, the pages left out and the pages already so. A deletion's card (a `delete_*` tool) has the same answers, its **Allow once** as `uiBtn sm primary danger`. The desktop bar's card of an agent's ask on this computer (`desktop/ui/bar.html`, its words from `desktop/lib/agentAsks.js`) repeats the shell in the shell's own stylesheet: a shield before the caption, **Allow once** primary, **Don't allow** ghost at the right end, the "Scroll to the end first" line while Allow waits, the same outcome lines. A permission's state (Allow / Ask / Off) is a `MenuSelect` whose icon is tinted by state (`.agentPermState` in settings.css) |
| `chat/AgentChanges.jsx`, `chat/aiRevert.js` | what an agent reply changed, under its steps pill ([ai_tools.md](ai_tools.md#reverting-a-note-change)): `.chatChanges` rows behind an accent rule, a note row, a deleted folder's or label's row, or pages renamed, moved, labelled, deleted or restored (one or many), ending in a frameless `ctlBtn` undo icon, before it a frameless `ctlBtn` check (Accept this suggestion) while a journaled change is a suggestion, tagged "Suggestion"; in the reply's first group's head **Accept all** (`uiBtn sm ghost`, the check), shown while some of its journaled changes are suggestions, then "Undo…" (`uiBtn sm ghost`, the undo icon); an undone row muted with its "Undone" tag and a redo icon in the undo's place; a call that changed several pages is one row whose muted "Show the pages" `<summary>` (a native `<details>`, `.chatChangeItems`) unfolds each page's one-page row in a box that scrolls past 16em; a row that stops shows its reason, the approval card's `WordDiff`, and **Undo anyway** (`uiBtn sm`; **Redo anyway**, or a move's or a deletion's own force) beside **Keep it** (ghost) — a stop that can't be forced (`gone`, the pages' `kept`) shows **Dismiss** alone; an undo or redo that left some pages as they are adds a `role="status"` note with **Dismiss** only. `ChangesCard` is the card alone (head, its tail, the rows), which the computer side lists a turn's changed files in: a `PathLink` a row, the first three then "and N more" as a `.chatChangeItems` `<details>` |
| `chat/noteReview.js`, `editor/mdDiff.js`, `editor/PictureDiff.jsx`, `editor/ReviewButtons.jsx`, `editor/ReviewMode.jsx`, `editor/pageReading.js`, `markup/ReviewLayer.jsx`, `ink/inkReview.js` | a change shown as a diff where it lands ([ai.md](ai.md#reviewing-changes)), a person's or an agent's: a suggestion made in Reviewing until it is decided, and the change a press on its row in the chat shows until it is hidden. In the note's own rendering, the word diff's marks (`del.mdDiff` struck in the full `--danger` on `--danger-bg`, its words in `--text-secondary`; `ins.mdDiff` on an `--ok` tint), a formula or picture that only went faded (`del.mdDiff` `img` / `.katex` at 0.55), a picture replaced by another one compare frame (`.pictureDiff`: a `Segmented` Swipe / Side by side at its top right; the swipe frame outlined in `--warn` at 60%, its Before / After tags in `--danger` / `--ok` on `--bg-elevated`, the divider a 2px `--accent` line with a round `--accent` handle; side by side, each under its `--danger` / `--ok` label), a code block or display formula marked whole by a 3px `--danger` / `--ok` bar at its side (`.mdDiffBlock`), a new note's text on the inserted tint (`.mdDiffNew`). The row's left edge carries a 3px mark (`.aiReview::before`, never the row's box-shadow, which `.ai-edit`'s fade keeps): `--accent` for an edit or a move, `--ok` for what was added, `--danger` for a deletion; a move or a placed block tints its body in the mark's colour at 8%. A deleted note is a ghost row at its old place (`.aiDeletedWrap`, its handles hidden), its text struck through in `--danger` at 0.55 opacity (`.aiDeletedText`) over a muted `--fs-xs` line of the notes that went with it (`.aiDeletedUnder`). The buttons (`ReviewButtons`, `.reviewBtns`) sit at the row's right edge before its comment control, one pill apart from the row's tools (a `--border` outline, `--radius-full`, on `--bg-elevated`, `--space-1` before the comment control) in its `--ctl-icon-btn-xs` height and always shown, each a round `ctlBtn` of `--ctl-close-sm`: ✓ Accept in `--ok` (`.reviewAccept`) and ✗ Reject red under the pointer (`.ctlBtn.danger`), or Hide alone (`EyeOffIcon`) for the shown change; their tooltips name the change, its authors and when. On a page set to Reading the pill is a quiet label with that sentence and no ✓ or ✗ (`.reviewBtns.reviewWho`), which in a note row shrinks to at most `min(16rem, 30%)` of the row and ellipsizes. While the account is Reviewing, the open note editor has an accent edge outside its text (`.blockEditorCm.tracked::before`), with no layout shift. A deleted note's ghost row ends in hidden stand-ins of the comment control and the × (`.rowToolStandIn`), so its pill stands where the other rows' do. A Reject or Accept that stopped says why in a small card under them (`.reviewRefusal`, `--bg-elevated`, `--shadow-2`, over what follows), with the `WordDiff`, the force button (`uiBtn sm`) and **Keep it** or **Dismiss** (ghost). On a PDF page or a page of paper (`.reviewLayer`, z-index 7, over the ink): the block as itself in a 1.5px `--ok` frame with a 6% tint (`.reviewObjectFrame`), the buttons' pill in a tag (`.reviewTag`, the pill with `--shadow-2`) ending at the frame's right edge, under it, else over it, kept inside the page; a dashed ghost where a moved or resized block was (`.reviewObjectFrame.was`), a deleted placed block as a dashed `--danger` frame (`.reviewObjectFrame.gone`, a deleted drawing's strokes faded in it, `.reviewGoneInk`), and an ink change's strokes tinted or faded in the ink plane (`.inkReviewFlood.added` / `.erased`). In the page header, the Editing / Reviewing / Reading switch (`.pageActionBtn.reviewModeBtn`, its mode's icon and name and a chevron, `.on` in `--accent` in Reviewing and Reading) opens a `ContextMenu` (`.reviewModeMenu`): the three choices as `menuitemradio` rows with a muted line under each name (`.reviewModeHint`; Reading's icon the eye), then, while the page has suggestions, a `MenuGroup` "{n} suggestions on this page" with Previous suggestion, Next suggestion, Accept all and Reject all (danger), the last two left out on a Reading page; a suggestion stepped to flashes as a landing does (`.blockRow.landed`) |
| `chat/RevertChanges.jsx` | the dialog that undoes several of a conversation's changes at once ([ai_tools.md](ai_tools.md#reverting-a-note-change)): a `.reportModal` titled "Undo the AI's changes" with a `.confirmHead` (undo icon), "Select all" and the page picker's checkbox rows (`.docPickerItem` in a `.reportPageList`), one per change under a muted row per message that asked (each a checkbox for its changes, mixed when some are ticked), the change's sentence as its row reads without links; a row that went back muted with its "Undone" tag; the row that stopped shows the reply row's question (`.chatRevertAsk`) with its force (**Undo anyway** for a note edit) and **Skip it**; the footer counts "N changes undone", then **Cancel** / **Done** and the primary **Undo N changes** (**Undo** while nothing is ticked) |
| `chat/ChatSelectionTip.jsx`, `chat/chatQuotes.js`, `chat/ChipPreview.jsx` | text selected in the chat's transcript ([ai.md](ai.md#selecting-the-transcript)): the selection popup (`TipFrame` in a portal, `.plainTip.chatSelTip`: every action a button, no ⋯ — Ask about this, Create note and Structured note as `TipTool`s, Copy the `TipCopy`), and a `ContextMenu` (`.chatSelMenu`) on a right-click on the selection — Ask about this, Copy, Create note ▸ As it is / Structured by AI, the last greyed with its reason where no AI service is connected; the quote's Markdown helpers; the passage preview a chip and a sent message's `.chatUserQuote` share |
| `chat/chatErrors.js`, `chat/agentSteps.js`, `chat/chipText.js` | pure helpers of the chat panel: the error card's copy per failure kind (also the login check's strip), the agent's steps pill and change list, a context chip's plain-text preview ([ai.md](ai.md); its words through `search/snippets.js` `plainSnippet`, the one markdown-to-words rule) |
| `editor/BlockTree.jsx`, `editor/refLabels.js`, `shared/model/blockModel.js` | outliner rendering (its rows are memoized), every row's `[[ref]]` and Gamma-link labels resolved once per tree change by the pure `refLabels.js`, and the pure tree ops (`shared/model/palette.js` is the colour palette both share with the viewer: a highlight's stored colour, its default, its line tone). Line breaks in a rendered note: one Enter is a hard line break (`remark-breaks`), one blank line the paragraph break, and every further blank line a visible empty line (`expandBlankLines` in `editor/mdMarks.js`, applied by `mdPreprocess` outside math and code) — what the editor shows is what the note renders |
| `transfers/FileChip.jsx` | the file chip an upload link renders as — a small card (kind icon in a tinted square, name, download arrow), inline so it sits in a sentence, identical for every type; a PDF or markdown chip whose page exists gets an accent "open page" button before the arrow; a `ContextMenu` on a right-click or a held finger (`menuPress`) with "Open page" / "Add to library" (fed by `FileChipContext` from App and one batched `POST /pages/by-docs` per render) and download; also the shared `postFile` / `uploadFilesAsLines` upload helpers |
| `editor/MdTools.jsx` | in-place tools on rendered notes: `MdImage` (a toolbar of `ctlBtn` icons, shown on hover and while the picture is selected — zoom lightbox, caption via alt text, download, delete, the object menu's "⋯" — plus a drag grip on each side of the centred picture writing the Obsidian `![alt|300]` size; Logseq's `{:width N}` after a picture reads too, and an edit rewrites it in the Obsidian form, `![alt\|300]` in a table's cell, whose row a bare pipe would split) and `MdTableWrap` ("+" strips shown on hover, while a cell is edited and while the table is selected, column/row handles placed by the hovered or touched cell (`pointerover`) opening menus — insert, align, delete — and click-a-cell in-place editing in the note's own editor (`TableCellField.jsx`: `BlockCmEditor` laid over the cell, its marks, math and chips drawn as typed, the selection toolbar and the formatting keys, an undo history of its own; the caret goes where the click was), as wide as its text from the cell's width to the note's edge, past which it wraps and grows down over the rows below, so a long address shows whole and the table keeps its shape; a file pasted into it is uploaded and goes in at the caret as its markdown (`uploadFilesAsLines`); Tab/Shift-Tab and the arrow keys (↑ / ↓ always, ← / → with the caret at that end of the text or all of it selected, as a cell a key reached opens) hop cells across the commit remount via a module-level session map, Enter commits, Esc cancels, a blur commits, and so does the table going away with a cell open (a press on the note's own text opens its editor over the table without the field ever blurring); tables are never edited as raw markdown — a press on a cell stops the block row's edit-on-mousedown, a click (a press that moved less than `DRAG_MIN`, `shared/ui/press.js`) opens the cell's field and a mouse drag selects the table's text, the cells kept selectable inside the draggable frame (`.mdObject-table` cells' `user-select: text`, which Chromium's own stylesheet turns off in a draggable element); while a cell is open a press on another moves the field there at once; selecting, moving and deleting a whole table is the object frame, `MdObject.jsx`), backed by pure source transforms (`scanImages`/`scanTables` locate the nth rendered construct; `applyImageEdit`/`applyTableEdit` rewrite it, tables re-serialized pretty-printed; `formatTables` also runs when a block's raw editor closes) and `htmlTableToMarkdown` for the spreadsheet-paste path |
| `editor/MdObject.jsx` | the object frame around every rendered image, table and diagram, Mermaid or SVG (`MdObject`, wrapped by `BlockMarkdown`; kinds `image`, `table`, `diagram`). A press on the object's body (`.mdImgFrame`, `.mdTableWrap`, `.diagramCard`) selects it (`mdObjectSelected` ring, and a selected picture or diagram shows its toolbar and grips; an editable picture zooms on double-click or double tap, a read-only one on click) and never reaches the block row; a press on the frame's margin does reach it, and click-to-source puts the caret at the object's near end. One menu for all kinds, on a right-click or a held finger (`menuPress`), or from the "⋯" (`ObjectMenuButton`) ending a picture's or a diagram's toolbar: Edit markdown source (click-to-source with the object's offset), Move to ▸ new block above / below / another page (the block move's page picker), Copy image (a loaded picture or a drawn diagram, the element `objectPicture` finds in the frame, handed to `copyImage`; greyed out with the reason outside a secure context), Copy as markdown, Delete (Delete/Backspace on a selected object does the same); the table's corner handle opens it through `useObjectMenu`. The frame is the HTML5 drag source, except during a press on a table's cells or in a field inside it (a cell's, a caption's), which selects that text instead (`textPress`): `dragStart` publishes `{blockId, kind, idx}` as `_dragState.fragment` plus the `application/x-gamma-object` data type, and App's `onBlockDragOver`/`onBlockDrop` route it. The row's outer 30 % (6–14px) means a new sibling block (the block drop indicator); the middle means inside the block at the gap nearest the pointer (`dropGapAtPoint`: `renderedGaps` plus a gap above the first and below the last construct, mapped to a source line start by the object scanners or `blockStartInSource` + `gapInSource`; drawn by `BlockDropIndicator` as `dropIndicatorInside`). `scanObjects` merges `scanImages` / `scanTables` / `scanDiagramFences` (one index for both diagram kinds) into one source-ordered list; quoted tables and prefixed or unfinished fences are not `editable` (menu without move/delete, no drag) |
| `editor/mdScan.js` | the pure scanners the rendered view (mdPreprocess, MdTools, the object frame) and the editor's widgets share, so all agree on which construct is the nth one: `scanMathSpans`, `protectedSpans` (math and the code `shared/lib/mdCode.js` reads — where markdown syntax is not read), `scanImages`, `scanTables`, `parseTable`, `serializeTable`, `tableMathPipes` (the rendered view's math on a table's row reading the cell's escaped pipe, `\|`, as `\vert`, as GFM reads it in code: `$\|x\|$` in a cell is |x|), and `blockSpans` (the fences and display math a line boundary must not split) |
| `editor/mdObjects.js` | the pure source-range algebra behind every object move (`tests/mdObjects.test.mjs`). `cutObject`: the object's markdown and the content without it; a whole-line object takes its lines and the blank lines around it close up to the wider gap, an image inside a text line leaves the text; `mapOffset` carries a drop offset across the cut and returns null inside the removed zone, so a drop onto itself is a no-op. `insertObject`: a paragraph of its own at a line start or the end, the next line's indentation kept. `moveObject` (same block) and `moveObjectInTree` (the one tree edit for the drop and the menu: `inside` splices source, `sibling` / `child` make a new block) — one `setBlocks`, so a cross-block move is one undo step and one op batch. Nothing new is stored; the object's markdown changes place |
| `editor/BlockCmEditor.jsx` | the CodeMirror 6 block editor (textarea-compatible facade; with `formatting`, the selection toolbar and the formatting keys of *The selection toolbar* above) with live in-place rendering of closed `$…$`/`$$…$$` spans, ``` ``` ``` fences (highlight.js cards), `[[ref]]`/`![[embed]]` chips, web link chips (`editorLinks.jsx` `LinkChipWidget`: the rendered view's chip, source only while the caret is inside or the link is being typed, [mentions.md](mentions.md#the-link-card)), `@` mention chips ([mentions.md](mentions.md)), `![alt](url)` images (the picture, sized like the rendered view, alt as caption; `scanImageSyntax` in `mdMarks.js` is the one image scanner, shared with `MdTools` and the rendered view's `sizedImagesHtml`) and GFM tables (`TableWidget`: the table as the rendered view draws it, read-only — its links chips, its pictures and math drawn — so opening the editor changes neither its width nor its height; the owner's `renderTable`, `BlockTree.renderNoteTable`, which every editor's owner passes, mounted into the widget's box as a portal that reads the app's contexts, its height followed by a `ResizeObserver`). Pictures and tables are objects, not text: they stay rendered while the caret rests at either end or steps through their lines, and only a selection reaching strictly inside shows the source. A click puts the caret after them, except a click on a table's cell in a note row, which is a click away onto that cell: the editor blurs and the rendered table in its place opens the cell's field (`onTableCell` → `MdTools.openTableCell`, the cell session `MdTableWrap` resumes as it mounts, the caret where the click was), where a drag selects the table's text (in the editor a drag on the table moves it: CodeMirror keeps no selection inside a widget); a right-click or a held finger (`menuPress`) drops it inside (the editor's "Edit markdown source"). The widget is a drag source through `onObjectDrag` (BlockRow's object action → `_dragState.fragment`), so a table can be dragged out of a block while it is being edited. A drop INTO an open editor is the editor's own: capture-phase `dragover`/`drop` on its host, recognized by the `application/x-gamma-object` data type, land at the line boundary nearest the pointer (the inside drop line, then `onMoveObject` `inside`); CodeMirror's default drop, which would paste the markdown at the caret as a copy, never runs. The object index comes from `mdScan.js`, so it matches the rendered view's frame. Markdown renders live too (headings, `**`/`*`/`` ` ``/`~~`/`==`, the words of a link to a file or a path, clickable `- [ ]` checkboxes, `- ` bullets, `1. ` numbers in tabular figures (Inter's own are proportional, so a `1.` item's text would start left of a `2.` item's), `---` rules, quote lines and full `> [!type]` callout boxes with their fold flag (a heading, list marker or rule after a line's quote marks renders as it does outside a quote), underline and colored runs — `<u>…</u>` and `<span style="color:…">` / `background:…` inline HTML, tags hidden, inline marks of `scanMarks` in `mdMarks.js` that nest with the rest) — the construct the caret touches stays raw source (line-level touch for heading/quote prefixes, marker-only touch for list markers so a todo's checkbox survives editing its text). Raw math gets VSCode-style bracket-pair colorization (depth-cycled `--bracket-*` colors, enclosing pair boxed). Opening a block's editor keeps its height (checked by notes.mjs): the rendered view's outer margins stop at the block's edges, a list, quote, callout or table hugs the text line above it as its source lines do, and the editor's widgets take the rendered metrics — the `$$` math and code cards their margins, a callout's first and last lines the box's 6px padding (the title 2px under it, 4px when foldable), the table widget the object frame's 3px halo, 6px under the line above and the 14px the rendered table keeps under it for its + row. Blank lines still differ (the rendered view folds one into a paragraph break), as does a heading directly under text. Decorations come from a `StateField`, not a ViewPlugin — plugin decorations may not replace line breaks (multi-line fences/`$$` would throw). Formatting hotkeys — Ctrl/Cmd+B/I/U/E, Ctrl+Shift+X/H toggle `**`/`*`/`<u>`/`` ` ``/`~~`/`==` Obsidian-style, Ctrl+K inserts `[sel](url)` (clipboard URL fills the slot); swallowed inside math/fences/inline code — are block commands of `editor/blockCommands.js`, planned by `markCommands.js` and dispatched to the editor; a system keyboard's or menu's `beforeinput` `formatBold` / `formatItalic` / `formatUnderline` / `formatStrikeThrough` runs the same commands. The system's typing aids (autocorrect, capitals, spelling, suggestions) are on in prose and off in a code fence or math, decided as the caret moves (`typingAids`, [ipad.md](ipad.md#the-editing-bar)) |
| `editor/EditBar.jsx` | the touch editing bar: the markup strip's surface (`.pdfInkBar`'s elevated box, border, radius and light-scheme shadow) with its `.pdfInkSep` separators, holding `ctlBtn`s with 16 px icons at the ink menu's finger size (36 px), then a Done ✓. It floats centred 6 px above the on-screen keyboard, never lower than the compact shell's bottom bar, else at the screen's edge, at `--z-editbar` while a note's editor is open on a touch screen. Every button but Undo / Redo (the page's block history) is a block command, disabled when its `when` fails. Presses never take focus ([ipad.md](ipad.md) "The editing bar") |
| `editor/useBlockSelection.js`, `editor/blockSelection.js`, `editor/noteText.js` | selecting text across notes and whole notes as in Notion (*Selecting notes* above): the drag that carries a note's text selection across notes, the box from blank space, Shift and Alt+Shift clicks and the selection's keys; the pure ranges, steps, roots and the outline a selection of notes copies as; a text selection's part in each note and the point a drag's pointer selects to (`tests/noteText.test.mjs`) |
| `editor/SelectionToolbar.jsx`, `editor/useSelectionToolbar.js` | the selection toolbar over selected text in an editor with `formatting` (*The selection toolbar* above): the formatting commands as `ctlBtn`s pressed or disabled by their `state`, with `.pdfInkSep` separators, and the color row; the hook decides when it shows (after the mouse button's release, hidden on Escape and on an on-screen keyboard) |
| `editor/clickToSource.js` | maps the rendered view back to the raw source by text (the layouts differ too much for coordinates): the clicked character a new editor opens on (`sourceOffsetAtPoint`), the gap line between two rendered blocks (`renderedBlocks`, `renderedGaps`, `blockStartInSource`, `gapInSource`), a Ctrl-selection's source range for the chat (`sourceRangeOfSelection`, a note's part of a selection across notes too), and a source offset placed on the rendered view (`renderedPointAt` via `locateInRendered`: other people's carets, `renderedCaretRect`, and the start of a text selection carried across notes); `locateInSource` / `locateInRendered` / `gapInSource` are pure and unit-tested |
| `editor/mdMarks.js` | the inline-mark table (regex + class per marker, inline code `mdCode.codeSpans`'s backtick runs, and a `close` where the closing delimiter differs: `<u>`…`</u>`, the colored run's `<span style>`…`</span>`) shared by the live renderer and the hotkeys, plus the pure `toggleMark`/`insertLink` transforms (wrap / unwrap / empty pair / per-line for multi-line selections) and `markedAt`, which reads the same target the toggle acts on. `scanMarks` allows proper nesting (`**a *b* c**`, `*a **b** c*`, a colored run in bold or bold in it; nothing inside inline code) and treats `***x***` as one bold+italic span with two `layers`, so Ctrl+B and Ctrl+I each peel off their own delimiters. `recolor` and `colorAt` are the color row's: a selection's runs restyled, split and merged, and the style they share |
| `editor/mdLines.js` | the pure structure of a note's lines (`tests/mdLines.test.mjs`): `parseLine` splits one into where it sits (quote marks, nested `> > `, and indentation) and what it is (a bullet, number, to-do, heading or a callout's `[!type]` title) and its text, and everything else works on that. `enterPlan` is the line-break Enter's Obsidian-style continuation (`> - [x] ` continues as `> - [ ] `; on an empty item the list ends, then a quote level); `newBlockPlan` is the new-note Enter in a plain note, which splits the block at the caret and goes on with its list, and `backspacePlan` takes a list marker in one press ([hotkeys.md](hotkeys.md)); `pastePlacements` moves pasted lines to the level of the line they land on (the clipboard bullet above); `retypeLine` is the "/" menu's line commands, which swap what a line is and keep where it sits (`/todo` on `> - item` is `> - [ ] item`; `/quote` adds a quote level; `/callout` turns the quote the line starts into a callout, else starts a box there, one level in); `toggleQuotePlan` is Toggle quote (Ctrl+Shift+.) over the selected lines. Every line of a quote carries its marks, a blank one a bare `>`, so it stays one box here, in Obsidian and on GitHub |
| `editor/pasteMath.js`, `editor/sourceCopy.js` | pasted `\( \)` and `\[ \]` math as the `$` and `$$` a note renders (`dollarMath`, `pasteMath`; `tests/pasteMath.test.mjs` and `tests/shared/pastemath.json`, the cases `backend/gamma/paste_math.py` passes too), and the note source Gamma last copied, which a paste leaves as it is, with the notes it was when they were copied whole ([latex_editing.md](latex_editing.md)) |
| `editor/blockClipboard.js`, `shared/model/blockCopy.js` | notes copied whole on the clipboard (*Copying and pasting notes* above): the two flavours, the untrusted read of Gamma's own, where a paste lands; the one rule of what a copy keeps, for Duplicate and paste (`copyFor`, `COPIED`) |
| `shared/lib/mdCode.js` | where Markdown source is code, the one reading a note's keys and paste, the editor's protected spans, inline-code mark and formulas and the chat's math share: `codeFences` (every fence as the renderer reads it, by a stack of the quotes, list items and footnotes around it, with `cont`, what a new line of its code starts with), `codeSpans` (CommonMark's backtick runs on a line, a two-backtick span with a backtick inside one span), `codeTest` (whether a position is code) and `mapProse` (a transform outside both); `paste_math._fences`, `_code_spans`, `_code_test` and `map_prose` are the backend's twins ([latex_editing.md](latex_editing.md)) |
| `editor/slashCommands.js`, `editor/SlashMenu.jsx`, `editor/useSlashMenu.js` (their text-only insertions in `editor/slashInserts.js`) | the "/" command catalog and its matching (pure, `tests/slashCommands.test.mjs`): headings, to-do, lists, quote, callout, divider, equations, `/page` (a new library page, linked) and `/note` (a sheet of paper), table, code, mermaid, image, date, link, embed, highlight, and the `hidden` text/background color commands from `mdMarks.TEXT_COLORS` that show only when the query matches. The bare "/" list is the catalog in order under the `SLASH_GROUPS` titles (Text, Math, Insert, Link, Style); a typed query is one ranked list, by tier: the command's own name, a name it begins, a word of its label it begins, a keyword it begins, then a VS Code-style fuzzy match of the name or label (anchored on the first letter, jumping to word starts: `/cb` → Code block), like the `\command` completion's ([latex_editing.md](latex_editing.md)). A command that `needs` an ability (`newPage`, `sheet`, `image`, `embed`) is left out where the editor lacks it (`filterSlashCommands`' `can`: a share's editor makes no library page, a comment's field writes text only). `SlashMenuPopup` draws a row as an icon tile (`MENU_ICONS` by the item's `icon` key; the colors keep a tinted "A" `glyph`), the label over a one-line description, and the `/name` to type at the right, the matched letters marked with search's `mark.searchMark` in the name or the label, wherever they matched; a key-hint footer (Tab or Enter inserts). The same popup is the "Paste as" chooser shown after a URL paste (gamma block link → mention/synced block/URL, other URLs → URL/titled link), without names. `useSlashMenu.js` owns the menu's trigger (typed only, never inside math or a code fence), its keys and the run of a command, for a note row and a comment's field; BlockTree owns the "Paste as" chooser |
| `editor/RefPicker.jsx`, `editor/refLists.js` | the `[[` link picker: a caret-anchored popup (the "/" menu's placement) with pages matched by title, then by their folder and label chips and a sub-page's path (`rankRefPages`, the library matcher) above note blocks from `/api/block-search`, each block one plain line under its page path (`refBlockText` / `refBlockPath`, search's `plainSnippet`); when that search stopped at the server's time budget (`partial`) the key-hint footer leads with a "stopped early" line; the typed text is marked with search's `MarkedText` and a page row says `pageKindLabel()` ("Page" / "PDF"), as Search, Quick Open and the library do. `pageByTitle` is the hand-typed rule: `[[title]]` closed by hand becomes `[[id]]` when exactly one page has that title, and `[[title|words]]` becomes `[[id|words]]` (the whole tried as a title first, since a title may hold a pipe), else it renders as a dashed `.unlinkedRef` chip, which shows the words when it has them; `refQueryAt`, `refInsertEdit` and `typedTitleLink` are the typed `[[query` (a pipe ends it: what follows is the link's words), a picked row's edit and the hand-typed rule's edit. `editor/useRefPicker.js` owns the trigger, the keys and the insertion, for a note row and a comment's field; its `useRefRows` (the rows a query names, the block search) and RefPicker's `RefRows` (their markup) are the link card's Link field's too |
| `editor/mentions.js`, `editor/MentionMenu.jsx`, `editor/useMentionMenu.js`, `app/useReminders.js`, `app/ReminderAlerts.jsx` | the `@` menu and mentions ([mentions.md](mentions.md)): the pure syntax, date words, rows and chip text (`mentions.js`); the menu's trigger, keys and insertion for a note row and a comment's field (`useMentionMenu.js`); the popup on the `[[` picker's surface and rows (`refPopup mentionMenu`; Date, People with a `PersonAvatar` each, Link to page with where the page is as the meta line (a sub-page's path, else its folder); a row's aside such as "(You)" muted in `.mentionAside`); the chip (`.mentionChip`, the ref chip's shape in the quiet fill, a reminder accent-coloured behind a masked alarm clock, red once due), drawn by the rendered view and the editor alike; the due reminders as `.reminderCard`s on the floating surface in the bottom right corner (Open a `uiBtn sm`, dismiss a `uiClose uiCloseSm`) |
| `comments/ThreadPopover.jsx`, `comments/Thread.jsx`, `comments/CommentMargin.jsx`, `comments/CommentComposer.jsx`, `comments/CommentsPanel.jsx`, `comments/comments.css` | comments ([comments.md](comments.md) "In the app"): the row's `ctlBtn` control after the body (the open count in the accent, else revealed with the row like the ×), the thread popover (a portalled `.popover` placed by `useFloatingPosition` from its anchor, `ActorAvatar` + name + time (which never wraps: the agent's computer and person ellipsize first) over each comment rendered by `BlockMarkdown`, a `MenuButton` per comment, Resolve / Reopen as a `ctlBtn` icon on the first comment's author line), the composer (the note editor, `BlockCmEditor` with the `blockEditorCm` look in the comment's type, which grows to 40vh and then scrolls, inside a bordered `.commentBox` on the field surface that takes the focus ring while focused within; the chat's round `chatCircleBtn` send inside the box at the right, at `--ctl-icon-btn-xs` with a 12px arrow, on the text's line while it is one line and at its last line once it wraps; the note's `[[`, `@`, "/" and LaTeX popups over the popover), the PDF note badge's `.hasThread` accent, the PDF margin's cards (a `.commentCard` on `--bg-card` with a `--border` hairline, `--radius-md` and `--shadow-1`, lifted to `--shadow-2` while active, holding the popover's thread view; a card stands beside a highlight or an ink group, `data-card-for` naming it), and the Comments dock window (an Open / Resolved `Segmented` in its header, Notify me as its action ([Dock windows](#dock-windows)), a row per thread). An agent's comment reads under the token's name (`comments.js` `authorLabel`), the connection it wrote through in the avatar's title; while a turn of the reader's conversation of the thread is to end, a `.commentTurn` row under the comments (a `role="status"` live region that wraps in a narrow card, the tag's words ellipsizing with the whole in its title) carries its `StateTag` (`comments.js` `turnChip` drawn by `Thread.jsx` `TurnTag`, the glyph by its kind: Codex is working… with a spinner, Waiting for Codex with the clock while it is queued, Codex is waiting for you with the shield and an *Answer in the chat* `uiBtn` with the chat's sparkles while it asks, Waiting for you on TIM-PC with the shield; "for bob" after it for a co-author's turn), and a `ctlBtn` Stop; a send that started no turn keeps the row until the next send (`refusalChip`: Not sent to Codex in `warn` with the alert glyph, why as its `StateDetail`, a *Send again* `uiBtn sm`); the note a turn's end wrote shows that turn's `StateTag` in place of its text (`turnEnd`: Codex could not finish in `failed` with the alert glyph and the error under it, a stop or no reply neutral with the stop square); the newest agent reply in a thread the reader sent it has *Open in chat* as a `ctlBtn` with the sparkles beside Resolve, and each agent comment's "⋯" has it as a row; a composer that may send to an agent has a `.commentComposerBar` under its box with the *Send to Codex* tick (a native checkbox: it is chosen with this one comment and goes with it, not an on/off setting that takes effect when flipped, which is a `switch`; ticked, the send button is named *Send to Codex* and the placeholder is *Ask Codex…* or *Reply to Codex…*) and, when several agents may answer, a `ghost` `MenuSelect` of them, each with the bot glyph and named with its computer and whose it is, its hint (`.commentAgentHint`, `.agentProblem` for an agent that cannot answer) beside them ([comments.md](comments.md) "Sent to an agent"); under the first comment a muted `.commentThreadState` line says when its passage moved or was not found in the new version, or that the handwriting was drawn on an earlier version ([annotations.md](annotations.md)) |
| `inbox/InboxButton.jsx`, `inbox/InboxPanel.jsx`, `inbox/inbox.css` | the Inbox ([comments.md](comments.md) "The Inbox"): the topbar bell, an `iconBtn` with an accent count badge (`.inboxBadge`, after `.navBackBadge`, "9+" past nine; inline as a More sheet row's `trailing`), and the header popover under it: a `popoverTitle` row with Mark all read as `uiBtn ghost sm`, an Unread / All / Archived `Segmented`, `popoverSection` day captions, and a row per item (`ActorAvatar`: an agent's item by its kind's avatar, the sentence in bold while unread with an accent dot, the snippet behind a left rule, muted meta, `ctlBtn` actions revealed on hover and focus) |
| `editor/BacklinksPanel.jsx` | "Linked from N pages" under a page's notes: App's `/blocks/{id}/backlinks` list grouped by page, each linking block a three-line rendered snippet; a click opens its page at the block (`openBlockLink`, a link jump); the section is off until the account turns it on (`backlinksVisible`, Settings → Reading & editing › Notes — off, no backlinks are fetched), and its fold is the browser pref `backlinksCollapsed` |
| `editor/SubPagesPanel.jsx` | "N pages inside" under a page's notes, above Linked from ([home_library.md](home_library.md#sub-pages)): the open page's sub-pages from `GET /pages/{id}/family`, a row each (a 14 px `FileGlyph` of the entry's `format`, the family answer's, so the PDF one for `pdf`, and the title, a button that opens the page, then the row's `MenuButton` "⋯" outside a share view, shown with the row as a `.rowMenuHost`'s, the page menu also on a right-click or a held finger through `menuPress`), and where the library may be changed a last "New page inside" row with a plus; there a row drags a page and wears `.dragOver` (the accent's background and a 1 px ring) while a page dragged over it would go inside. It borrows the backlinks panel's head, caret, rows and box (`.subPagesPanel` joins `.backlinksPanel`'s rule), folds in `Collapse`, and its fold is the browser pref `subPagesCollapsed`; a page with no sub-pages shows nothing |
| `editor/PageCrumbs.jsx` | the crumbs at the top of a sub-page's or a work folder file's header (`nav.pageCrumbs`, "Where this page is"): a file's folders from its work folder down to its directory, each a `crumbBtn crumbFolder` opening that folder in the library (no drop target), or a sub-page's pages above it, top first, each opening that page; each crumb followed by a `/` `crumbSep`, the title below; one muted `--fs-xs` line, long titles cut with an ellipsis (`library.css`), a page crumb in the accent while a page dragged over it would go inside its page (`.dragOver`, as the folder path's crumbs); nothing for a library page |
| `editor/PathLink.jsx` | a relative link in a note (`a.pathLink`): in a work folder's note (`PathLinkContext`, App's) a click opens the file the path names, or the status says "No tracked file at …"; elsewhere the plain link. `InternalLinkChip` is the notes' internal link, the `[[ref]]` chip's look (`.blockRefChip`) and click (Ctrl/⌘ left to the browser), drawn by the `[[ref]]` chip and the path link, which leads with its file's 14px kind icon ([File icons](#file-icons)) and is muted with `aria-busy` while the server is asked. Any other link in a note takes the accent (`:where(.blockRendered) a`), never the browser's blue |
| `editor/BlockProperties.jsx`, `editor/blockProps.js`, `editor/blockProperties.css` | the Properties popover ([above](#the-properties-popover)): the surface, loaded on first use (head, status chips, Details / JSON, the row menu, placement, the server read), and the pure model it draws (`tests/blockProps.test.mjs`): a block's kind by the server's `block_kind` order (`blockKind`, `effectiveKind`), its sections of rows, one `CATALOG` entry per key of the [block properties catalog](../research/block-properties.md#the-catalog) and the rest under Other keys, the status chips, the key and SQL paths; the menus' Properties rows and `block.properties` / `app.pageProperties` use `BracesIcon` |
| `editor/noteSanitize.js` | `rehypeNoteSanitize`, the sanitizer every rendered note goes through between `rehype-raw` and KaTeX ([One control set, everywhere](#one-control-set-everywhere)) |
| `editor/callouts.js` | remark plugin for `> [!note] Title` callouts (type aliases → note/tip/warning/danger/important/quote; each type's colour is a `--callout-*` token); Obsidian's `[!note]-` / `+` fold flag makes a native `<details>` with the title as `<summary>` (chevron in app.css) |
| `editor/codeHighlight.js` | the highlight.js (`lib/common`) wrapper and the code card's copy button, shared by editor + renderer; token colors are theme-aware `.hljs-*` rules in app.css. `editor/fences.js` reads `mdCode.codeFences` for the editor: `scanFences` (the source editor's cards, ``` fences at no depth) and `fenceInnerAt` (what Enter, Tab and the popups read as code, [hotkeys.md](hotkeys.md)) |
| `editor/LatexEditor.jsx` | LaTeX aids while editing: the live preview docked to the editor column with a caret marker, the `\command` popup, `renderKatex`/`useCaretAnchored` shared helpers; `editor/latexCompletion.js` is the pure catalog (prefix/abbreviation/fuzzy tiers, snippets, Tab-out navigation) it re-exports; `editor/latexInput.js` supplies scalable delimiter pairing. See [LaTeX editing](latex_editing.md) for shortcuts and browser checks |
| `library/trashList.js` | the Recently deleted list asked for ahead of its dialog, as the pointer or the focus reaches the trash button (`prefetchTrash`, `aheadTrash`, `dropTrash`; [home_library.md](home_library.md) "Recently deleted") |
| `library/RecentlyDeleted.jsx` | the Recently deleted dialog: a `SubDialog` of `aiProvRow` rows (title, who deleted it and when, days left, folder, and "with N pages inside" for a page deleted with its sub-pages) with Restore (a muted "Comes back when its file is tracked again." in its place for a work folder's file the server says a person may not restore) and a delete-for-good icon button behind App's confirm box, Empty in its `DialogButtons` ([home_library.md](home_library.md) "Recently deleted") |
| `explorer/workFolders.js`, `explorer/knownPages.js`, `explorer/useFolderTree.js`, `explorer/useSummaries.js`, `explorer/FolderTree.jsx`, `explorer/TrackDialog.jsx`, `explorer/trackSelection.js`, `explorer/DetachDialog.jsx`, `explorer/detach.js` | work folders ([work_folders.md](work_folders.md)): the rules a file and a work folder's folders follow (twin of `gamma/work_folders/filing.py`), the page rows the listing does not carry merged into App's (`mergeKnown`), the folder view's sort, open directories and reads and the summaries of files open in tabs or recents, the folder view ([Trees](#trees)), the tracking dialog ([Dialogs](#dialogs)) with its pure choice, and Stop syncing (the API's detach, [Dialogs](#dialogs)) with its words |
| `explorer/TreeRow.jsx`, `explorer/useTree.js`, `explorer/tree.css` | a tree's row and its keys and focus, the Files window's and the folder view's ([Trees](#trees)) |
| `shared/ui/FileIcon.jsx`, `shared/ui/fileIcons.js` | a synced folder's file and directory icons: the kinds their names give, each kind's mark and tint (drawn by `Icons.jsx` `FileGlyph` and `FolderKindIcon`, and into the design page's catalog by `tools/designSheets.mjs`); a synced folder's own root drawn as `SyncedFolderIcon` ([File icons](#file-icons)) |
| `explorer/FilesWindow.jsx`, `explorer/FileTree.jsx`, `explorer/fileTree.js`, `explorer/filesWindow.css` | the Files window ([work_folders.md](work_folders.md) "The Files window"), a lazy chunk: a `DockWindow` titled Files with *Collapse all* (`CollapseIcon`) in its header over `.filesPanel`, a `role="tree"` ([Trees](#trees)) of `TreeRow`s, 28 px tall (44 px under `.phoneUI`), a library folder's with its muted count, a synced folder's root with its glyph and its keeper's `StateTag`; `fileTree.js` the rows of both trees and their keys |
| `library/libraryUtils.js` | the library's folder and label helpers over the folder and label trees ([home_library.md](home_library.md) "Folders and labels"), where a page sits among pages (`pageAncestors`, `topPageOf`, `pagePathLabel`, `pageDescendants`, [home_library.md](home_library.md#sub-pages)), and the library's page rows (`pageBlocksOf`, each with its document, `_doc`) |
| `shared/ui/Widgets.jsx`, `shared/ui/Menus.jsx`, `shared/ui/Icons.jsx`, `workspace/OpenTabs.jsx` | shared components; `OpenTabs` is the topbar's tab strip and each group's (a kind icon per tab, pinned tabs first, full width with a pin in place of the close button, the active tab kept in view clear of the right-edge fade, tabs that come, go and move through `ListMotion`, and on overflow a "⌄ n" popover listing every tab with a filter); `useMenuTrigger` in Menus is the menus a toolbar's buttons open on the press ([Menus and submenus](#menus-and-submenus)) |
| `shared/styles/motion.css`, `shared/ui/motion.js` | how things move ([Motion](#motion)): the recipes, keyed by the surfaces' classes and the widgets' markup, on the motion tokens; and the pure side (`reducedMotion`, `textSplit`, `longestMs`, `arriving`, `listGlides`, `sameKeys`; `tests/motion.test.mjs`) |
| `shared/ui/Surfaces.jsx`, `shared/ui/leave.js` | the shells of the surfaces that come and go (`DialogOverlay`, `Popover`), and a closed surface's way out through a still copy (`useLeave`, `leave`, `stillCopy`, `standing`, `standBack`; `tests/leave.test.mjs`) |
| `shared/ui/MotionWidgets.jsx` | what changes in place: `IconSwap`, `MorphText`, `Collapse`, `Chevron`, `useSlidingPill`, `FADE_IN`, `Reveal` ([Things that change in place](#things-that-change-in-place)) |
| `shared/ui/ListMotion.jsx` | a list whose items glide to their new places, come in where they will rest and leave from where they stood ([Lists that change](#lists-that-change)) |
| `shared/ui/UsageRing.jsx` | the capacity ring: the chat's context counter (small, in the icon colour) and the account popover's `StorageRing` (a `RingMeter`, `settings/SettingsKit.jsx`: small in the user row, its numbers in the tooltip), amber from 80 % and red from 95 % |
| `shared/ui/wheelPan.js` | `useWheelPan`: a plain mouse wheel pans a sideways strip (the card strips, the tab strip) |
| `shared/ui/scrollEdges.js` | `useScrollEdges`: marks where a scroller has more to show (`data-more` "start" / "end"), for the fades and shades that say so: a `ScrollBox`'s edges, a `PaneIndex`'s chips, a `Segmented` too long for its line, which then scrolls sideways |
| `shared/ui/listKeys.js` | `stepList`: ↑/↓ between a search box and the results listed under it (Settings search, the move-to-page filter, the chat's page picker) |
| `shared/ui/DiagramFigure.jsx`, `shared/ui/ResizeGrip.jsx` | the diagram figure (a Mermaid diagram inline, or a sanitized SVG drawing shown as an image) with its toolbar of `ctlBtn`s, ended by a note's object "⋯" (`tools`) ([diagrams.md](diagrams.md)); the two-sided drag grips (`ResizeGrips`) + `useDragResize` hook that size centred note images and diagrams alike, a double-click or double tap on a grip restoring the natural size |
| `shared/ui/press.js`, `shared/lib/pointer.js`, `shared/lib/pickFiles.js` | one behaviour for mouse and finger (above): `menuPress` / `doublePress` / `pressAt` / `triggerPress` / `tipPress`, the three device questions, and the system file picker opened from code |
| `app/CommandMenuItem.jsx` | a catalog command as a menu row (the View menu's Undo, Redo, Go to page, Command palette; [Menus and submenus](#menus-and-submenus)) |
| `shared/ui/menuAim.js` | pointer-trajectory ("safe triangle") hover intent for hierarchical menus and hover cards — UI-agnostic, consumed by `shared/ui/Menus.jsx`, `LinkHover` and the (?)'s `HelpCard` |
| `shared/ui/LinkCard.jsx`, `shared/lib/webLinks.js`, `editor/linkEdit.js`, `editor/editorLinks.jsx`, `editor/linkCardHost.js` | the link card ([mentions.md](mentions.md#the-link-card)): `describeLink` (what a card shows for any link), `LinkCardSurface` (the card and its Text / Link form, placed by `placement.js`), `LinkHover` (a rendered link's: hover or focus previews, `menuPress` pins), `LinkCardContext` / `useLinkCardValue` (App's pages, labels and navigation, read through getters); `webLinks.js` a web address's chip label, icon and short line, and its page's title from `/api/link-preview`, asked once per address; `linkEdit.js` the pure part (the links of a note's text, the Markdown a change writes, a paste over words); `editorLinks.jsx` a note editor's links (the chip widget, a paste over words, the card under the caret's link and its form: `useEditorLinkCard`); `linkCardHost.js` how Ctrl+K reaches a note editor's card |
