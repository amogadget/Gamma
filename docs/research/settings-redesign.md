# The Settings redesign of November 2026

What a pane-by-pane audit of the Settings dialog found once every row had
been inventoried, the rules that came out of it, the widgets built for
them, and what was weighed and left. It follows
[settings-layout.md](settings-layout.md), which regrouped the panes; this
change went inside them. The dialog as built:
[dev/settings.md](../dev/settings.md) "The Settings dialog" and "Settings
primitives", the widgets in [dev/ui-design.md](../dev/ui-design.md).

## What was looked at

Every pane's source, its docs paragraph and the browser steps that pin
it, read by area (account and library, appearance and toolbars, reading
and handwriting, the AI panes, backups, administration, the shell and the
kit), each row inventoried with the preference or endpoint behind it and
the conditions it shows under. Then every pane was captured on a seeded
server (an admin, five workspaces, a connection, a backup task, forty
snapshots over two months, a log with warnings and an error, a member
without a connection) at 1440 px in a light and a dark theme and at
390 px, before and after, and two design reviews read the captures pane by
pane. The before-and-after pairs are not kept; the steps that check the
panes are in `frontend/tests/e2e/scenarios/settings.mjs`.

## What read badly

- **Lists that grow without bound.** A workspace's snapshots, one tall row
  with three buttons each, every workspace's history stacked under the
  last; the server's own snapshots the same way; up to 50 workspaces, 500
  glossary terms, 50 styles, 50 skills, every account and guest, every
  paper in Maintenance, 93 shortcuts in one flat list, a connection's last
  100 changes: none bounded, none searchable past a text filter here and
  there, no selector for a workspace among many.
- **Spatial settings described in words.** The two bars were a list of
  rows, each with two segmented controls (up to five pills), about thirty
  pills for seven buttons, with "Top bar" offered as a choice inside the
  section titled Top bar and nothing saying it only applied while pages
  are side by side, or where a hidden button goes.
- **Summaries that led nowhere.** The Server's "1 · 0 warnings · errors"
  tile counted what the log at the bottom of a thirteen-section pane
  listed; Maintenance's tiles, Usage's tiles and the notices pointing at
  Server or Users opened their pane at the top.
- **Controls said twice.** Chat's default reasoning effort and Fast set
  the very preferences the composer's model chip sets, with the levels
  the picked model actually takes; Handwriting's eraser rows repeated the
  strip's eraser options; Language & translation's Translation button
  repeated Toolbars › Viewer tools; Models' Chat models row repeated the
  stars in every model menu; Search opens as set a default the search
  panel reset on every open, and its home-page choice had no effect; a
  shared AI connection was editable in Server and shown again in Models;
  storage showed four times from three sources that disagreed (`/api/quota`
  answers for the open workspace's billing).
- **Chrome as noise.** An "account" tag with a sync glyph on nearly every
  section rule, the same at rest everywhere; sections titled like their
  pane (Chat › Chat, Citations › Citations); one-row sections; hints that
  repeated their label; three looks for an empty state and two for a card.
- **Words.** One object with four names (connection, provider, key,
  service), "Connections" in Models and in Integrations for opposite
  things, git words for a first-time user, PPT citation for what the app
  elsewhere calls Slide citation.

## What changed

Five rules, now in ui-design.md and the settings primitives:

- **A summary leads to its detail.** A tile is a button (`Stat`/`StatText`
  `onClick`, or `pressed` for a filter) and every jump goes through
  `useSettingsNav().go(pane, label, intent)`; the target reads its intent
  with `useJumpIntent` (the Server log opens filtered to errors). The
  warnings and errors behind the log tile are kept in rings of their own
  (`gamma/logbuf.py`), so the jump lands on lines that exist.
- **Lists that can grow are bounded**: `ScrollBox` with a filter and a
  count past eight rows, `SearchSelect` for one of many, `Timeline` for
  anything dated.
- **Show, don't describe**: the bars are edited on a live miniature
  (`BarConfigurator`).
- **Said once**: the duplicates above were removed (their preferences
  stay where the place that sets them keeps them, held by a section's
  tag), and cross-pane pairs moved to one home: shared AI connections to
  Models › Shared with everyone, shared workspaces to Workspaces, the
  Zotero account to Workspaces › Zotero, the search every account shares
  to Server › Online services, Enter makes to Reading › Notes, the read
  window to Chat, storage to Account › Storage alone.
- **Quiet chrome**: sections are grouped cards with the label above, and
  a section's tag is one small muted word and glyph: "account" or
  "browser" says where its preferences live, and saving, not saved or not
  synced what is happening to them. (The redesign first showed the
  account tag only when it had something to say; after the merge every
  section of preferences says where they live, below.)

The widgets: the snapshot browser (a workspace selector with counts and
state, a git-style timeline with a dot per snapshot by kind, a detail
panel with every action, local snapshots and store copies merged by
name, the Cloud copies section folded into it and into the destinations'
rows); the bar configurator (a miniature of the top bar in one-pane,
side-by-side and phone previews, a tray for what is hidden, a card for
the selected button, dragging between bar, panes and tray, keyboard moves
and a live region), the same for the viewer strip and the page header;
the shortcut browser (find by pressing keys, changed and clashing views,
folding groups); task rows instead of the backup table; the Server
overview's six tiles; the section index (`PaneIndex`), first Server's
alone and after the merge drawn by every pane head over three sections
or more; Usage's metric
tiles as the chart's tabs and one period for everything; a profile page
for Account with one storage view split by workspace; a searchable,
faceted account list with one editor.

## The layout grid (the second round)

The redesign left every pane with its own geometry. Measured in the
browser over all 20 panes at 1440 px (104 setting rows):
- section labels started at x 4 from the card, aligned with nothing below them;
- row icons sat at 15 and row text at 54;
- nested rows sat at 93, with one widget at 270;
- rows came in seven heights (43 to 82, most 53);
- a label stood 7 or 4 above its card, and the next section 19, 16 or 7 below it;
- row labels were 13/400 and hints 11 px.

The settings stylesheets held 388 raw px layout values, many off the
spacing scale (10, 11, 14, 18, 22, 39).

The standard that replaced it is in
[dev/ui-design.md](../dev/ui-design.md) "Grid and alignment" and "Type":
- **Unit and tokens.** A 4 px unit, and layout tokens that scale with the
  text size (`--layout-inset` 16, `-text` 48, `-text-media` 60, `-row`
  52, `-form-label` 160, …).
- **Lines from a card's border box.** S0 and E0, the card's edge, take
  what stands in the pane's flow: section titles and their actions, free
  text and the index's first chip. S1 at the inset takes icons and text
  in a card. S2 takes row text and hairlines, and each nested level is
  one step further in. S2m takes a media row's words. E1 takes controls.
  (The second round put section labels and free text on S1; after the
  merge they moved to S0, below.)
- **One rhythm.** Label line 32, then 4, then the card, then 24 to the
  next label.
- **Type roles.** Each kind of text (pane title, row label, hint, tile
  value, data line, tag and so on) has a size, weight and colour.

Three checks hold it:
- the design-token ratchet's `space` kind: no raw spacing in a Settings
  stylesheet, and other files may only lose theirs;
- a browser probe (`tests/e2e/gridProbe.mjs`) that the settings scenario
  runs over every pane at 1440 px, at 160 %, in Chinese and at 390 px;
- uiConventions' `inherit-size`, which catches a control whose
  `font-size: inherit` is zoomed twice.

The probe found 1,721 violations on the committed redesign and finds
none now.

The same measurement afterwards:
- labels, icons and controls are all on 16;
- row text is on 48, or 60 in a card of connections or people;
- nested rows are on 80;
- 95 of 104 rows are 52 high, and the rest grow with a second line;
- every label stands 4 above its card;
- row labels are 14/500, hints 12 px, and pane titles 20 instead of 17.

Fresh reviewers then read the panes against the before captures, and
their findings changed the kit rather than single panes:
- **One leading kind per card.** A card of connections or people takes
  the media lead for all its rows (`Section density="media"`), so a
  card's text never jogs between 48 and 60.
- **Tone colours.** A status dot keeps its tone's colour while its words
  take the darker tone text.
- **One dialog geometry for every modal:** 24 padding, 12 gaps, a 15/20
  title.
- **Tiles share a subgrid,** so a wrapped label moves its whole row's
  values together.
- **Ghost controls** reach E1 by their glyph.
- **Search results** are cards of rows like every pane.
- **Startup CSS.** The dialog's own rules moved to a lazy stylesheet,
  which took startup CSS from 468 to about 2,600 Brotli bytes under its
  ceiling.

## After the merge

The owner's follow-ups on 2026-11-28:
- **Rows darken under the pointer again.** A card's row takes the shared
  hover fill edge to edge, the card's corners on its first and last row;
  Appearance's and Toolbars' rows keep none, as before the redesign.
- **Section titles on the card's edge.** A pane's section title starts on
  S0 and is 14 px (`--fs-md` / 600), its tag and actions ending on E0;
  free text in the pane and the index's first chip moved to S0 with it.
  A flat section's label (a dialog's, a popover's) keeps 12 px. The probe
  checks the new lines.
- **Every preference section shows where it lives.** An account section
  says "account" at rest (a person, or a cloud once synced with Gamma
  Cloud), as a browser section says "browser".
- **The section index on every long pane.** `PaneHead` draws it for every
  pane with three sections or more, read from the pane's own section
  headers; a section's `chip` gives its count. Server's Overview tiles
  took a heading, the index's first chip, and Toolbars no longer lists
  its sections by hand.

A review of those changes carried them further: Keyboard's groups became
the kit's section header (title on S0, the fold button filling the
line), and Keyboard keeps no index, since its own bar already sticks;
`PaneOverview` gives Server's and Users' tiles one Overview section;
and one sticky rule, `setStickyTop`, holds both the index bar and
Keyboard's bar, the index publishing `--set-stuck` for what sticks under
it.

## Weighed and left

- **Moving the metadata and slide-citation prompts to Citations.** They
  belong to that task, but the four prompts share one draft and one
  Save; each prompt now says when it applies instead.
- **A Manage page for every synced kind, and Link a Zotero library as a
  three-step flow.** Clones and links keep their sync settings in the
  header pill's gear; one shared row (`SyncLinkRow`) says their state once.
- **An info button for long explanations on touch screens.** Hints were
  cut to a line and the rest kept in `title`; an ⓘ on most rows was more
  noise than the touch case justified.
- **A style browser** merging the style menu, preview, list and the Add
  style dialog; **gesture demos** in Handwriting; **Network proxy as a
  Server section**: each larger than this change.
- **Server-side paging of the admin's account list.** The list pages in
  the browser past a hundred rows; `GET /api/admin/users` still measures
  every account's disk.

## Still open

- A self-service password change (no endpoint lets an account change its
  own password), the name of who resolved a report (the listing has an id
  only), and a marker that tells a DeepSeek device sign-in from a token
  made by hand: each needs the server.
- The account popover's storage ring still reads `/api/quota`; only the
  Settings rail and Account › Storage read the account's own number.
- The shared context menu (`shared/ui/Menus.jsx`) never takes the focus
  and is drawn outside the Settings dialog's Tab cycle, so a ⋯ menu opened
  from a Settings row is not reachable by keyboard. This predates the
  redesign; the text highlighters' actions now also have buttons in their
  editor, the other ⋯ menus do not.
- Restoring a cloud copy as a new workspace still takes a "Before restore"
  snapshot of the empty workspace it made.
- The startup JS stands close to its ceiling. Merged with dev's review
  mode it went over by about 1 KB; the widgets only the panes use moved
  from `SettingsKit.jsx` to `SettingsPaneKit.jsx` and `AccountPicker` to
  a module of its own, both lazy, which left it about 1 KB under. What
  stays in the kit is used by surfaces outside Settings; a widget only the
  panes need goes in `SettingsPaneKit.jsx`.
- Left by the grid round:
  - **Dialogs.** A Section in a SubDialog keeps the flat look, and flat
    rows keep their 8 px padding off the dialog's content lines (Report a
    problem, Users' Edit dialog). One pass over the dialogs would give
    them the card look.
  - **The `space` ratchet** lets any `calc()` of tokens pass, so off-unit
    steps (10, 14, 22) inside controls and the rail's padding go unchecked.
  - **Solarized Light's ink** (base00) is under 4.5:1. Its hint, darkened
    to reach the floor, now reads slightly darker than its secondary text
    (5.00 against 4.74:1). Darkening the theme's primary and secondary is
    a theme decision.
  - **The rail's rows and the control heights** are not on the grid yet.
