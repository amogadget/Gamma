# Help: the panel, its topics and clips

**Status: built.** These parts exist:

- the Help panel, opened by F1, the account menu, a (?) or a Learn more;
- one topic per file in `frontend/src/help/topics/`, in seven groups;
- the (?) button with its hover card, and the inline Learn more;
- Show me, a topic's short spotlight on the real control;
- the clips: one SVG each, the clip grammar, the player, the parts library and
  the tools for drawing and checking one;
- the docs copies of the clips and the generated Help page for GitHub and
  gammapdf.com/docs/help/, and the user guide, which shows the clips in
  its sections.

Every part's clip is drawn, and every clip is played by a topic part, a
kept tour step or a welcome-deck slide (`help.test.mjs`).

The first tour, the setup guides, the tips and the engine that Show me runs
on are in [onboarding.md](onboarding.md). Why Help looks as it does, and
what other apps do, is in
[research/help-systems.md](../research/help-systems.md).

## Goals

1. One place for help. F1, the account menu's **Help**, every (?) and Learn
   more, a tip's **Learn more**, the welcome deck and the finish card all
   lead to the Help panel.
2. The animation carries the idea and the words stay short. A topic is one
   to three parts, each a clip with two to four steps lit in time with it.
3. Help points at the real UI. A topic's **Show me** rings the real control
   with the guide's spotlight.
4. One clip source. `frontend/src/help/clips/*.svg` feeds the app and,
   through a generator, the docs on GitHub and the website.
5. Nothing is forced: no carousel, no progress counter, no autoplay on an
   ordinary button. Help opens by itself only for [What's new](#whats-new),
   once per account and release that brought a feature. Reduced motion is
   honoured everywhere.

## Files

```
frontend/src/help/
  helpBus.js        the one store: open, topic, part, where Help renders; imports nothing
  useHelp.js        App's owner hook over the store (no state in App)
  HelpPanel.jsx     the panel (a lazy surface): its places, focus, Esc, the phone's history   help.css
  HelpHome.jsx      Help's home: the search, Start here, New, the groups, the foot
  HelpTopic.jsx     a topic: its needs, actions and parts
  WhatsNewView.jsx  New in {version} and the What's new view
  HelpShortcuts.jsx the keyboard topic's list and the search's shortcut rows
  panelKit.jsx      what the views share: rows, marks, panesFor, Show me, the seeded pages
  HelpButton.jsx    the (?) and the inline Learn more (startup)    helpButton.css
  HelpCard.jsx      the (?)'s hover card (import() on first hover) helpCard.css
  titles.js         id → title and summary (each topic spreads its own), for the (?) before Help loads
  topics.js         GROUPS, START_TOPIC, TOPICS in Help's order, topicById, topicsOf
  topics/<id>.js    one topic per file
  search.js         Help's search, pure, no imports
  whatsNew.js       New in {version} and What's new: the versions, the rule, pure
  useWhatsNew.js    App's hook that opens What's new by itself
  clips/<id>.svg    the clips; each file is its own registry row
  clipFormat.js     pure: parseClip, the markup a clip inlines, motion spans, the grammar's element rules
  clipIndex.js      an eager ?raw glob of clips/ parsed into CLIPS, and topicClip; lazy chunks only
  clipShows.js      what a clip shows of the app: anchors, events, dock zones
  clips.css         the clip grammar: the shapes and the motion
  clipPlayer.css    app-only: the box, the clock, the modes, the stage and its control
  Clip.jsx          the player
frontend/src/guide/copy.jsx       renderInline and renderBody, shared by the guide and Help
frontend/tools/helpClips.mjs      the docs copies and help.md (npm run help-clips, --check)
frontend/tools/clipFrames.mjs     a clip's frames and metrics; --img checks the docs copy
frontend/tools/clip-parts/        the parts library, make.mjs, sheet.mjs and pointer.mjs
frontend/tests/help.test.mjs, helpClips.test.mjs, helpSearch.test.mjs, whatsNew.test.mjs,
  helpButton.test.mjs, helpPlacements.test.mjs, guideShow.test.mjs, guideTips.test.mjs
frontend/tests/e2e/scenarios/help.mjs   the e2e group "help"
docs/user_guide/clips/<id>.svg    GENERATED, committed: the docs copies
docs/user_guide/help.md           GENERATED, committed: the Help page
```

The clip source stays in `frontend/`. Docker builds from `frontend/` alone,
and Vite cannot glob outside it. The website never reads `frontend/`. It
reads the committed outputs in `docs/`, and `helpClips.test.mjs` keeps them
fresh.

## The Help panel

### The store: helpBus.js

`helpBus` is Help's one store. It imports nothing, so a (?) anywhere opens
Help with no prop handed down to it: a Settings row in the startup chunk, a
dialog, the chat's settings popover. React reads it with
`useSyncExternalStore(helpBus.subscribe, helpBus.getSnapshot)`. App reads it
through `useHelp`; the Settings dialog, HelpPanel and each (?) read it
directly.

The state is a new object on every change. Its fields are listed at the
top of helpBus.js. `docked` is derived (`hostEl && !phone && !over`): Help
renders in Settings' column. `phone` comes from App's `isPhone` through
`useHelp`, never from a CSS query.

The calls:

- `open(topic?, part?, from?)`: `from` defaults to the focused element.
  Opening again from inside Help keeps the first `from`.
- `go(topic?, part?)`: another topic, or home, inside open Help.
- `showNews(seen)`: Help opens by itself on What's new (`topic` is
  `WHATS_NEW`, `"whats-new"`), the focus left where it is. Nothing when
  Help is already open.
- `close()`: the focus goes back to `from` when it was inside Help.
- `key()`: F1's three ways (below).
- `showing(topic)`: whether Help shows that topic; a (?) shows itself
  pressed then.
- `setHost(el)`: the column's callback ref. When Settings closes, Help
  floats again and stays open.
- `setPhone(bool)`, `setPanel(el)` (the panel's root, for `key()`'s focus
  test), `contains(el)`.
- `setSettings({pane, panes, go})` and `goSettings(name, label)`: the
  Settings dialog's side, below.

### App's hook: useHelp.js

`const help = useHelp({ isPhone })` is one call in App, before `useGuide`.
It returns `{ isOpen, open }`, and App re-renders only as Help opens and
closes. App uses it for:

- `guideAvailable: !settingsOpen && !help.isOpen`, so no tip is offered over
  Help;
- the guide's `services.openHelp(topic, part)`;
- `useLatch(help.isOpen)`, which mounts the lazy panel once;
- the account menu's **Help** row.

`useWhatsNew({ guide, version, seen, setSeen, suggest, ready, allowed })`,
one call after `useGuide`, opens What's new by itself ([What's
new](#whats-new)).

App holds no state of its own for Help. HelpPanel is
`lazySurface(() => import("../help/HelpPanel.jsx"))`, preloaded with the
account menu (`preloadAccountMenu`).

### Three places

HelpPanel renders through a portal in one of three places. The root is
`.helpPanel` plus the place's class, with `role="dialog"`,
`aria-modal="false"`, `id="help-panel"`, labelled by its header's "Help".
A change of place remounts the panel (`key={mode}`).

- **Floating** (`.helpPanel.floating`): on `document.body`, fixed on the
  window's right edge under the top bar. The top bar's bottom is measured
  into `--help-top` before paint. It is 380 px × the interface scale, on
  `--bg-elevated` with `--shadow-2` and `--radius-lg`. Its layer is just
  under the top bar's popovers (`calc(var(--z-popover) - 1)`): the account
  menu, the inbox and the other popovers that drop from the top bar open
  over Help's corner, so a menu opened while Help is up takes its presses.
  Help opened from an editor dialog over Settings (`.subDialog`: Import,
  Choose files, Link a Zotero library) floats at `--z-help` instead,
  between `--z-subdialog` and `--z-confirm` ([ui-design.md](ui-design.md)
  Layers); HelpPanel marks that panel `data-over` (helpBus `over`). There is
  no scrim, so the app stays usable beside it. It arrives with `help-in` (`--move-lg`
  from the right, `--dur-long`, `--ease-out`) and leaves through
  `useLeave` with `help-out` (`--dur-base`). Each place's leave rule names
  its place (`.helpPanel.floating[data-leaving="help"]`), so it outranks
  that place's way in, which the leaving copy keeps with its classes.
- **Docked** (`.helpPanel.docked`): while Settings is open, inside the
  Settings dialog's `.settingsHelp` column (360 px × the interface scale,
  `border-left`), beside `.settingsMain`. The pane beside it takes its
  narrow layout from its own width. The column is always rendered while
  Settings is open (`hidden` until Help docks there). So the aria-modal
  dialog holds Help, and its Tab trap reaches it. Closed, Help goes at once
  with the column (`useLeave` keeps no copy in a hidden place).
- **Phone** (`.helpPanel.phone`): App's compact layout, a full panel at
  `--z-help`. Help's home and a topic are history entries
  (`{gammaHelp: topic | ""}`), so Android's back and a browser's go
  topic → home → closed. Help closed another way takes its entries back off
  with `history.go(-depth)`.

Every place keeps these rules:

- The root is a `data-popover` (`"help"`), so every outside-press rule
  leaves a press inside Help alone. The popover or menu a (?) was pressed
  in stays open, and so does Settings.
- **Esc** inside Help clears the search first, then closes Help. It is
  stopped there, so neither Settings' Escape nor App's window listener sees
  it. A running setup guide's capture listener still takes Escape first.
- The focus goes in when Help opens: to the search when F1 opened its home,
  else to the topic's title. It follows a topic change made inside Help.
  Back restores the home's scroll. A change of place (Settings opening or
  closing) leaves the focus where Settings put it; the remounted panel
  takes it only when the old one had it and it fell to the page. Clearing
  the search (Back, or Esc from a result) puts the focus in the field.

### F1 and the command

`app.help` "Help" (navigation group, `HelpCircleIcon`) has the keys `F1`
and `Mod-Shift-/` (⌘⇧? on a Mac, Ctrl+Shift+/ elsewhere). It runs in a
dialog too (`inDialog`) and not in the share view. Its run is
`helpBus.key()`:

- Help closed: it opens on its home with the search focused.
- Help open, the focus elsewhere: the focus moves into Help.
- The focus inside Help: Help closes.

`dispatch` prevents the default, so the browser's own F1 help never opens.
The account menu (and the phone's More sheet) has one **Help** row with its
key. The user guide's cheat sheet lists F1 / Ctrl+Shift+/.

### Props

`<HelpPanel guide isPhone keybindings openSettings openSeeded reportProblem
showTips setShowTips version/>`:

| Prop | Used for |
|---|---|
| `guide` | App's `useGuide`: `start(tour)`, `show` (Show me), `tourDone("first-run")`, `meets(requires)` (whether Show me is offered, `guest`, `enterNewBlock` for the built-in keys), `holds(fact)` (the `needs` marks). |
| `isPhone` | The phone panel. Opening Settings from it closes Help, which would cover the dialog. |
| `keybindings` | The account's: the keyboard topic, the search's shortcuts and `{key:…}` in steps. |
| `openSettings(name)` | Opens Settings on a pane or a settingsNavigation.js name; Help then docks in its column. |
| `openSeeded(kind)` | The seeded `"welcome"` page or `"sketchbook"`; false when the user deleted it, and Help says so. |
| `reportProblem()` | The foot's Report a problem… (Help closes first). |
| `showTips`, `setShowTips` | The foot's **Show tips** switch (`suggestTours`). No switch without the setter. |
| `version` | The running Gamma's (`authUser.build.version`), for New in {version} and What's new. |

### Settings beside Help

While open, the Settings dialog calls `helpBus.setSettings({ pane, panes,
go })`: the pane shown, the pane ids its rail offers and its
`go(name, label)`. It calls `setSettings(null)` as it closes. The bus
renders only when the pane or the panes change. Help uses this to:

- move the open dialog rather than reopen it (`goSettings(name, label)`),
  at the row a Settings search result names;
- open Settings through App's `openSettings(name)` when it is closed, and
  replay the row through `goSettings` once the dialog reports itself up;
- offer **Open Settings › {pane}** only for a pane this account may open,
  and not for the pane already beside Help. With Settings closed, Help
  guesses the panes (`panesFor`): no admin panes, Local agents only in the
  desktop app, no Integrations or Account for a guest.

### Home

Top to bottom:

1. The search (FilterField "Search help", placeholder "Search help,
   shortcuts, settings"), focused when F1 opened Help.
2. **Start here**, while `guide.tourDone("first-run")` is false: one row
   "Your first paper" · "A 2-minute tour on a real paper" (it opens the
   `getting-started` topic), and "Practise on Welcome page · Sketchbook"
   (`openSeeded`). Once the first tour is done, "Your first paper" moves to
   the foot.
3. **New in {version}**: `newTopics(TOPICS, version)` in whatsNew.js, the
   topics and parts whose `since` is the running version or the one before
   it, newest first, at most three. Without a version, the two newest
   `since` values anything names. Each is a card with its clip in `loop`
   mode (a part's own, else the topic's lead clip); only the card most in
   view plays. Under them, **See what's new** opens [What's new](#whats-new).
4. The seven groups, each an h3 section label over 48 px rows: an icon
   disc, the title and a one-line summary with an ellipsis.
5. The foot: Keyboard shortcuts · User guide ↗ · Report a problem…, then
   the Show tips switch with its hint.

`TOPIC_ICONS` in panelKit.jsx gives each topic its mark; `GROUP_ICONS`
gives each group one. `help.test.mjs` keeps both in step with the topics
and groups. The discs, step numbers and note line share `--help-fill`
(`--bg-hover` 60 % over `--bg-elevated`), because `--bg-block` is the
panel's own white in the light themes.

### What's new

Help opens by itself on **What's new** the first time an account runs a
newer Gamma that brought a feature. Help topics describe features, never
fixes, so the topics say what is worth announcing: a release that only
fixes things gives no `since`, and nothing opens for it.

**The rule** (`whatsNewDecision(topics, seen, current)` in whatsNew.js,
`tests/whatsNew.test.mjs`). `seen` is the newest version the account has
run, `current` the running one (`authUser.build.version`). Versions are
`major.minor.patch`; a branch's Docker build `0.4.15-dev.3` comes after
v0.4.15 and before the next release.

| Case | Shown | Recorded |
|---|---|---|
| No version (a checkout run by hand) | nothing | nothing |
| Nothing seen yet (an account with no `helpSeenVersion` yet) | nothing: no backlog | `current` |
| `seen` is `current`, or newer (a downgrade) | nothing | nothing (`seen` kept) |
| A newer version | each topic, or part of another topic, whose `since` is after `seen` and no later than `current`, in Help's order | `current` |

A topic that came in whole is one entry; its parts are not listed beside
it. Skipping versions shows everything since the one seen.

**The preference.** `helpSeenVersion` (prefDefs.js, an account
preference, `""` by default, no Settings row; Support's section tag in
sectionPrefs.js holds it). It travels in the account's profile, so the
account sees What's new once, whichever of its browsers or servers it
loads first. Like `tourProgress`, it is no setting the user changed (App's
`prefsChanged` leaves both out).

**When** (`useWhatsNew`, App's one call after `useGuide`). Once per load,
600 ms after the guide has settled (its state offers have had their
moment, `guide.settled`), and only once the synced profile has loaded.
Never in the share view, for a guest or on a demo server. What's new is
the load's one automatic surface: `guide.claimLoad()` takes it only when
nothing was offered this load and no tour, tip, Settings or Help is up,
and then no tip follows in that load. The version is recorded as Help
opens (closing it never brings it back), and also when there was nothing
to show, with Show tips (`suggestTours`) off and while the welcome deck is
up (a new library gets the deck instead). When something else had the
load, nothing is recorded and the next load asks again. The topics load
with `import("./topics.js")`, Help's lazy chunk.

**The view** (`WhatsNew` in WhatsNewView.jsx, `.helpWhatsNew`). It goes
through `topic` like a topic does (`WHATS_NEW`), so Back, Esc, F1, the
phone's history and Settings' column treat it as one. Its h2 is "What's
new in Gamma {version}", the running version (without one, the newest
shown). One card per entry, as on the home (`NewCards`: its clip in loop,
one playing at a time; the topic's or the part's title; the topic's
summary); pressing a card opens the topic at that part. The foot has
**All of Help** (Help's home) and **Done** (closes Help). Opened by
itself, it lists what came since `news`; from the home's **See what's
new**, or the search's "What's new" row (`NEWS_ROW`: "new", "release",
"update", "version", "changes"), it lists the home's New entries, all of
them.

### A topic

- **Head.** The topic's disc and its h2 (`tabindex=-1`). When the h2
  scrolls under the panel's head, the head's "Help" morphs into the topic's
  title (MorphText). The dialog's name stays "Help".
- **Summary**, then **needs**: one line per entry, marked by
  `guide.holds(fact)` (triggers.js `needHolds`; `"!fact"` reads the fact's
  absence). ✓ when it holds, — when not, with its fix (`{url}` "Get it ↗"
  or `{settings}` "Open Settings › {pane}"); screen readers hear "Ready:"
  or "Not yet:". A plain dot, with neither word, when the need names no
  fact or the fact is undefined here, one this client cannot know: the
  Connector in the desktop app, whose browser is the system's
  (`connectorHere`), or the AI service before `/api/ai/models` answers
  (`aiConfigured`).
- **Actions.** At most one primary and one secondary.
  - Primary: **Take the tour** (`tour: "first-run"`), else **Set it up**
    (`zotero-link`, `assistants`), else **Show me** (`show.steps`, with
    `show.requires` met).
  - Secondary: **Try it in the Sketchbook** or **Try it on the Welcome
    page** (`tryIt`), else **Open Settings › {pane}** (`settings`).
  - A note line (`role="status"`, `.helpNote`) says when a tour or Show me
    cannot start.
- **Parts.** Each part is a `section.helpPart.clipClock[data-part]`: the
  clip on the tinted stage (`<Clip mode="part" clock="parent">`), its
  control in the corner, the part's h3, and its steps as an `<ol>`.
- **Foot.** User guide ↗ (`https://gammapdf.com/docs/#<guide>`) and the
  related topics.

Only the part most in view plays (`useMostInView`: the stage with the
largest visible share of at least 50 %, the first of equals). A part rests
on its still until it is first the one most in view. Then it plays three
loops and rests, with Replay. A part asked for (`helpBus.open(topic, part)`)
is scrolled to the top of the body.

The clip control (clipPlayer.css `.clipCtl`, `--ctl-icon-btn-xs`) is always
visible: Play animation before the first play, Pause animation while
playing, Play animation when paused, Replay once ended or under reduced
motion. Under reduced motion a pressed Replay runs one loop (it never
pauses), and a pressed step one loop from its beat.

**Steps lit in time**, in CSS alone. Clip sets `--m-len` on the part's
`.clipClock`, and `m-loop` runs `--m-t` there. Each `li.helpStep[data-beat]`
carries `--m-at` (its beat's seconds) and `--m-next` (the next later beat,
else the clip's length). help.css computes `--m-now = --m-t × --m-len`, then
how far the step is reached and lit over 0.16 s of clip time. The lit step
takes `--accent-bg` and its number disc the accent; reached steps are
primary text, later ones secondary. No step's words are ever hidden. At
rest (the still, a finished part, reduced motion) every step reads plain
primary and none is lit. A step without a `beat`, or a part whose clip is
not drawn, is plain. Pressing a step seeks its clip to its beat and plays.

A topic is drawn from whatever fields it has. No `needs`, no `show`, no
action, a clip not drawn, steps without beats or no `related` all show less,
never an error.

### The keyboard topic

The `keyboard` topic has `shortcuts: true` and no parts. Help lists every
command of `app/commands.js` that has a key under the account's bindings
(`effectiveKeys`), grouped as Settings → Keyboard groups them, then
"Built-in keys" (`fixedKeys`: the notes' own keys). Each row is a label and
its chords as KeyCaps. A shortcut picked in the search opens this topic
with that row centred and marked (`data-landed`, held as long as a Settings
landing, settingsNav.js `LANDED_HOLD_MS`, then fading over `--dur-landed`).

### Search

`searchHelp(query, { topics, tips, shortcuts, settings, translate })` in
search.js returns `{ topics, tips, shortcuts, settings, total }`. Every
word of the query must be found, folded (lower case, accents dropped), in
the interface's language and in English side by side (`translate` is `t`).

| Section | What it matches | At most |
|---|---|---|
| Topics | In tiers, each in Help's order: the title (a title starting with the first word first, so "folder" finds Folders and labels before Synced folders), the keywords, the summary, then the parts' titles and steps (markup dropped, `{key:x}` read as x). | 12 |
| Tips | `tipsOf(TOURS)`: every hint with a `topic`, by its one sentence. The row opens its topic; its ghost **Show me** rings the tip's anchor. | 4 |
| Shortcuts | By label, group or the keys typed (`Mod` reads as ctrl, cmd and ⌘); label matches first. | 6 |
| Settings | settingsSearch.js `searchSettings` over the panes this account may open. The catalog is `import()`ed with the first word typed, never on Help's home. | 6 |

↑ and ↓ step through the results from the field (`stepList`), Enter opens
the first, and `composing(e)` is respected. A visually hidden `role="status"`
reads "{n} results" 500 ms after the typing rests. With nothing found:
"Nothing matches “{query}”" over "Try another word, or read the user guide
↗". Esc clears the query first; Back clears it too.

### Layout and motion

The home and a topic enter with the shared `listingIn`. Rows and step
buttons reach `--space-3` past the column, so their hover fill frames the
disc. A clip is at least 300 px wide in the narrowest place, Settings'
column (`--help-x: --space-5` there).

Its markup, for the e2e and the design pass:

- `.helpHead`: `.helpBack`, `.helpHeadTitle`, the `uiClose` "Close Help";
- the home: `.helpHome` › `.helpSearch`, `.helpResults` (with `.helpCount`)
  or `.helpEmpty`, `.helpGroup.helpStart`, one `.helpGroup[data-group]` per
  group with `.helpGroupLabel` over `.helpRow[data-topic]`, then `.helpFoot`;
- a topic: `.helpTopic[data-topic]` › `.helpTopicTitle`, `.helpSummary`,
  `.helpActions`, `.helpNote`, the `.helpPart`s (`.helpStage`,
  `.helpPartTitle`, `ol.helpSteps` › `li.helpStep[data-beat]`) or
  `ul.helpShortcuts`, then `.helpFoot`.

## Topics

A topic is one file, `frontend/src/help/topics/<id>.js`, whose default
export is plain data. `topics.js` imports every file and lists them in
Help's order. Only lazy code imports `topics.js` (tested): HelpPanel's
views, HelpCard, and useWhatsNew through `import()`.

```js
// help/topics/synced-folders.js
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";
export default {
  id: "synced-folders", group: "files",
  ...TITLES["synced-folders"],
  keywords: T("vault, Obsidian, Markdown, disk, directory, push, pull"),
  since: "0.4.10",
  needs: [{ text: T("The Gamma desktop app"), fact: "desktop", fix: { url: "https://gammapdf.com/#download" } }],
  parts: [
    { clip: "synced-folder", title: T("Keep a folder in step"),
      steps: [{ beat: 0, text: T("Right-click a folder, then **Sync with this computer…**") },
              { beat: 3, text: T("Edit a note in either place; the other follows") }] },
  ],
  show: { requires: { desktop: true }, missing: T("Open the library, then press Show me again."),
          steps: [{ anchor: "files.grip", title: T("Your synced folders are here"), open: "app.toggleFiles" }] },
  settings: "local-agents",
  guide: "synced-folders-and-files",
  related: ["local-agents", "workspaces"],
};
```

### Fields

| Field | Meaning |
|---|---|
| `id` | Kebab case, the file's name. |
| `group` | A `GROUPS` id. `null` only for the Start here topic. |
| `title`, `summary` | `...TITLES[id]`: written once, in `titles.js` (`T()`), which a (?) reads before Help loads. The summary is one line. |
| `keywords` | Optional, `T()`: comma-separated words the search also matches ("tag", "collection"). |
| `since` | Optional: the version the topic came in, as `"0.4.16"`. Help's home lists it under New for the two newest versions, and [What's new](#whats-new) announces it. A part may have its own `since`. |
| `needs` | Optional: `[{ text, fact?, fix? }]`. `fact` is a guide fact (`"!fact"` for its absence); `fix` is `{url}` or `{settings}`, with an optional `text`. |
| `parts` | One to three `{ clip, title, steps, since? }`. Each step is `{ beat?, text }`; `beat` is an index into the clip's `data-beats`. |
| `show` | Optional: `{ requires?, missing, steps }`, Show me (below). |
| `tour` | Optional: `first-run`, `zotero-link` or `assistants`. |
| `settings` | Optional: a settingsNavigation.js `SECTIONS` key. |
| `tryIt` | Optional: `"welcome"` or `"sketchbook"`. |
| `guide` | A heading id of `docs/user_guide/user_guide.md`, as GitHub slugs it. |
| `related` | Optional: other topic ids, shown as chips in the foot. |
| `shortcuts` | Only the `keyboard` topic: Help lists the shortcuts in place of parts. |

Step text goes through `guide/copy.jsx` `renderInline`: `**bold**`,
`*italic*`, `` `code` `` and `{key:<command id or chord>}`, which shows the
account's chord.

### Groups

In Help's order: `read` Read & annotate · `notes` Notes & writing · `ai` AI &
agents · `files` Files & sync · `library` Library & windows · `together`
Share & collaborate · `account` Account & server. `START_TOPIC`
(`getting-started`) is in no group; Help shows it as Start here.

## The (?) button and Learn more

### The (?)

`<HelpButton topic part?/>` (HelpButton.jsx, startup) is a 24 px hit box
(`--ctl-icon-btn-xs`) around an 18 px disc with a "?" in the UI font, 600,
`--fs-2xs`. It is not `HelpCircleIcon`, which already means "Ask" and
"unchecked".

Its states (helpButton.css):

- at rest: `--bg-block` with an inset `--border` hairline, so it reads
  as a control on a pane, and a `--text-secondary` "?";
- under the pointer, and while its card is up (`data-card`): `--bg-hover`
  and `--text-primary`;
- pressed: `--bg-active`;
- while Help shows its topic (`.on`): `--accent-bg` and `--accent-text`;
- keyboard focus: a 2 px `--focus-ring` round the disc, not the hit box.

Colours change over `--dur-fast`. Nothing wiggles or pulses.

ARIA: `aria-label` "Help: {title}" (from titles.js), `aria-describedby` an
always-rendered visually hidden summary, `aria-expanded` (its topic shown),
`aria-controls="help-panel"`, and `data-help={topic}`. A click, Enter,
Space or tap stops there and opens Help on the topic and part, `from` the
button.

HelpButton.jsx imports only React, i18n, `titles.js`, `helpBus.js` and its
stylesheet (`helpButton.test.mjs`). The card comes by `import()`.

### Learn more

`<HelpLink help>` (a topic id or `{ topic, part }`) is the inline **Learn more** (`.helpLink`,
`--accent-text`). It opens Help at once and has no hover card. A Settings
pane's head uses it for the pane's own topic.

### The hover card: HelpCard.jsx

Resting on a (?) shows a small card of its topic: the part's clip (else the
topic's first drawn clip) on the tinted stage across its top, the title,
the summary and a quiet "Opens in Help". It has no buttons; a press on the
card does what the (?) does. A topic with no clip drawn shows the words
alone. The card is `aria-hidden`, since the (?)'s name and description
already carry its words.

When it opens:

- The first `pointerenter` or keyboard focus on any (?) loads HelpCard.jsx
  by `import()`. That also prefetches the clips, since their index comes
  with the card.
- It opens after 450 ms of rest on the button (`OPEN_MS`). Keyboard focus
  waits as long, and only `:focus-visible` counts, never the focus Help
  hands back as it closes. A Tab onward, or a pointer that leaves first,
  cancels it.
- While another card is open, or within 600 ms of one closing (`WARM_MS`),
  a (?) opens its card at once. One card is open at a time.
- No card while Help shows the (?)'s topic, and none after a press until
  the pointer has left the button.
- Only a pointer that hovers asks. CSS answers: helpButton.css sets
  `--help-card: hover` under `@media (hover: hover)`, `none` otherwise, and
  the (?) reads it. There is no JS pointer-kind check. A finger's tap opens
  Help with no card.

Where it goes and how it moves:

- Under the button by their left edges, else over it when there is no
  room, kept inside the window (`placeFloating(surfaceSize(el),
  menuAnchor(rect))` in `useFloatingPosition`).
- It arrives through the `Popover` shell (`.popover.helpCard`,
  `surface-in`, `--dur-slow`, `--ease-out`), growing from the button's
  nearest corner (`growFrom`). It leaves with `surface-out` (`--dur-base`,
  `useLeave`).
- Its clip (`<Clip mode="loop" playing={landed}>`) waits on its empty
  frame until the arrival has finished, so one thing moves at a time.
  Under reduced motion the card comes and goes at once and the clip is
  still.
- 320 px × the interface scale, clamped to the window, at `--z-ctxmenu`,
  over Settings and Help. The clip stays at least 300 px wide.

What closes it:

- The pointer leaving both the button and the card, after 250 ms of grace
  (`GRACE_MS`). On the way from the button to the card, the safe path
  (`useMenuAim`, [ui-design.md](ui-design.md)) holds the close.
- A card the focus opened goes with the focus, unless the pointer is on it.
- Esc, stopped there: Settings or a popover behind it stays.
- A scroll, the window losing focus, a press on the (?), or Help opening on
  its topic.

The card is a `[data-popover]` (`"help-card"`) and stops its presses, so a
press on it closes no popover or menu around its (?).

### The kits' help prop

The Settings kits and the dock window take a `help` prop: a topic id, or
`{ topic, part }` (`helpOf` in HelpButton.jsx, rendered by its `HelpFor`;
`HelpLink` takes the same `help`).

| Where | What it draws |
|---|---|
| `Section help` | The (?) as a sibling right after the h3, never inside it. The header gets `hasHelp`. Only a named section shows it. |
| `PaneHead help` | Learn more at the end of the description line (`.settingsPaneHint`). |
| `SubDialog help` | The (?) in the title row, before the ×. |
| `DockWindow` / `DockHeader help` | The (?) before the header's buttons. |

Elsewhere, put `<HelpButton topic="…"/>` where it belongs, as the library's
view toggle, the chat settings popover and the sync pill popover do. Never in a
`role="menu"` surface (the vault chip's popover): a (?) is no `menuitem`, so
a screen reader in menu mode cannot reach it ([ui-design.md](ui-design.md)).

### Placements and the scarcity rule

A (?) or a Learn more is scarce. A Settings pane's head carries its own
topic as **Learn more**. The pane has at most one (?) besides, on a section
whose topic is not the pane's. Places outside Settings get a (?)
only where a feature needs explaining in place: a dialog, a popover, a
window's header.

To find every placement, search the source for `help=` and `<HelpButton`.
`helpPlacements.test.mjs` holds them to the rule. Not placed on purpose:
Keyboard and Toolbars (the pane is its own explanation), the page header's
label field (too busy; search finds its topic), Publishing and a
publication's sync pill (no topic explains publishing yet), and rows whose
words already say enough.

### Settings → Help & diagnostics

Support has a **Help** row ("Short animated guides to everything in Gamma",
*Open*: `helpBus.open()`, so Help opens in Settings' column), **Show tips**
(`suggestTours`) and **Show tips again** [Reset]. Settings search lists
all three. See [settings.md](settings.md) "Help & diagnostics".

## Show me

### A transient run

A topic's `show` (`{ requires?, missing, steps: [1–3] }`) rings the real
control with the guide's own spotlight, card and scene. It runs as a
*transient* tour:

- `guide.show(topicId, steps, requires?)` builds it with `showTour`
  (guide/triggers.js): `{ id: topicId, transient: true, steps }`, each
  step's id `${topicId}/${i}`. The overlay's root carries
  `data-guide-show="<topic>"`. `show` returns whether it started.
- A show step keeps only `SHOW_FIELDS`: `anchor`, `phoneAnchor`, `title`,
  `body`, `bodyTouch`, `scene`, `placement`, `requires`, `optional`, `open`.
  Anything else (`do`, `advanceOn`, `creates`, `media`) is dropped, so a
  show never acts for the user, waits on them or ticks anything.
- It keeps nothing: no progress in this browser or in the account's
  `tourProgress`, no setup ticks, no finish card. It is no `TOURS` entry,
  so `guide.canStart(id)` never names it, and it is never offered. Esc, ×, Done and Back to Help all end it
  without a write.
- A tour that was running when a show starts counts as left (`dismissed`),
  as Esc would leave it.

### Starting it

- `show` first runs `canStartTour` on that tour, the same test as a
  tour's start: `requires` and each step's `requires` hold, and the first
  step that will show has its anchor on screen, or its anchor's registry
  `open` path, or an `open` command, or sits in a Settings pane, or has no
  anchor. When it returns false, Help shows `show.missing` in its note
  line (panelKit.jsx `showOr`, for a topic's Show me and a tip's).
- **Settings** closes first (`services.closeSettings`), unless the first
  step's anchor is in a Settings pane; then the step opens that pane.
- **Help** closes (`helpBus.close()`). Its leaving copy (`[data-leaving]`)
  never holds a step: GuideOverlay's `covered()` skips leaving copies.
- **open.** A step's `open: "<command id>"` runs that app command
  (`services.runCommand(id)`) as the step comes up, only while its anchor
  is not on screen, so a toggle such as `app.toggleFiles` never shuts what
  is open. An `optional` step with `open` waits 1.5 s before it is passed
  over.

### Its cards

No "Step n of m", no segments, no Dismiss. The head names the topic (from
titles.js), and the × is "Close (Esc)". Next and Back work as in a tour.
The last card has a ghost **Back to Help** (`guide.backToHelp()`: the run
ends and Help opens on its topic; Settings is not reopened) and **Done**.

### Tips and Show tips

Tips, their **Learn more** and the **Show tips** preference are the
guide's ([onboarding.md](onboarding.md#tips)). Help's side:

- `guide.learnMore()` settles the tip up now as `done`, as Got it does,
  and opens Help on its `topic`.
- **Show tips again** [Reset] calls `guide.resetTips()`. It forgets the
  progress of every tip: its `gamma-guide:<scope>:<id>` key in this browser
  and its entry in the account's `tourProgress`
  (`createGuideProgress(...).clear(tours, scope)`). Tours keep theirs. A
  limit: another browser of the account that saw a tip keeps its own
  record, and its next load's `seed` copies it back into the account's
  copy, so the tip is silent again everywhere.

### The guide's Help API

| `useGuide` returns | Used for |
|---|---|
| `show(topic, steps, requires?)` | Show me; false when it cannot start here |
| `transient` | A show is running; the overlay drops its counter. |
| `backToHelp()` | A show's last card: end it, Help opens on its topic. |
| `learnMore()` | The tip up now: settle it, Help opens on its `topic`. |
| `resetTips()` | Show tips again. |
| `canStart(id)` | The tour can start here (the account menu's first-tour row). |
| `tourDone(id)` | A tour's stored progress is `done` (Start here moves to the foot after `first-run`). |
| `meets(requires)` | The facts hold (`factsMatch`): whether Show me is offered, Help's `guest` and `enterNewBlock`. |
| `holds(fact)` | A `needs` line's fact holds, fails, or is unknown here (`needHolds`: true, false, undefined). |

The pure parts are in guide/triggers.js: `runSteps`, `firstShownStep`,
`canStartTour`, `SHOW_FIELDS`, `showTour`, `needHolds` and
`createGuideProgress().clear`.

The guide's side also has `services.openHelp(topic, part)`. The first
tour's finish card opens Help on `ai-chat` when AI is configured (else
Settings → Models), and "Open Help" opens Help's home. The welcome deck's
last slide has **Browse Help**.

## Clips

A clip is a short looping drawing of one idea: a gesture on a control and
what the app does in answer, or a concept with no single place on screen.
Help's topics, the hover card, the kept tours' cards and the welcome deck
show clips. The same files feed the docs through generated copies.

### Clip files

The modules are in [Files](#files). `CLIPS[id]` is `{svg, parts, width,
height, ratio, len, beats, alt, labels}` (`parseClip`); `parts` is the
markup cut at its labels, which `clipMarkup(clip, translate)` puts back in
the viewer's words. clipFormat.js also holds `rootAttributes`,
`MOTION_SPANS`, `motionSpan`, `elementsOf`, `timedElements` and
`elementFaults` (the element rules below), which the tools and tests read;
clipIndex.js alone has the glob, so no node code imports it.

### File format

```svg
<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" focusable="false"
     data-len="6.4" data-beats="0.4 1.8 3.2 4.6" aria-label="A folder in Gamma and a folder on disk kept in step">
  <!-- What it shows, for developers: the beats and the facts it draws. -->
  …shapes…
  <text class="m-label" x="40" y="62">Sync</text>  <text class="m-code" x="40" y="80">Paper.md</text>
</svg>
```

The root has no width or height.

| Attribute | Meaning |
|---|---|
| `viewBox` | Sets the ratio, width over height, between 1.4 and 2.2. |
| `data-len` | The loop's length in seconds, 3 to 12. |
| `data-beats` | Ascending seconds, each in [0.25, len − 0.8]. A topic step names a beat by its index. Optional until a topic needs it. |
| `aria-label` | The short user-facing alt: an English msgid of at most 90 characters. |

Elements and attributes:

- Allowed: `svg g path rect circle ellipse line polyline polygon text`.
- Not allowed: `<style>`, `<title>`, ids, raw colours, paint attributes,
  event attributes or SMIL.
- Attributes: geometry plus `class`, `style`, `d`, `pathLength` and
  `transform`. Classes come only from clips.css.
- The file opens with a comment that says what the clip shows. No comment
  may hold two hyphens in a row: that breaks the XML and the `<img>`.

Inline style holds only the motion numbers, as plain numbers: `--m-at`
(seconds), `--m-dx`/`--m-dy` (m-move), `--m-z`/`--m-ox`/`--m-oy` (m-focus)
and `--m-dur` (m-type). Every motion element carries its own `--m-at`,
because custom properties inherit. Motion data on an element with no motion
class is an error.

Other rules:

- One motion class per element. To combine motions, nest groups.
- `m-draw` needs `pathLength="1"`. `m-quick` goes only beside `m-draw`.
  `m-ripple` needs `m-press`.
- `m-pointer` is a `<path>` whose `d` is scene.js's `POINTER_PATH`, scaled
  by a parent `<g transform>`.
- These motions own the element's `transform`, so the element takes no
  `transform` attribute: m-appear, m-move, m-press, m-fold, m-pop, m-pulse,
  m-grow-x, m-grow-y, m-focus. Place it with a parent `<g transform>`.

### The clip grammar

**The clock.** Two registered properties, both with initial value 1:
`--m-t` runs from 0 to 1 over the loop, and `--m-o` is the clip's opacity.
One animation, `m-loop`, on one clock element drives both. `--m-t` goes
0 → 1, linear. `--m-o` is 0 at 0 %, 1 at 3 % and 97 %, and 0 at 100 %, so a
restart is a short dip to the empty frame, never a reverse playback. The
clock element is the `.clip` box, or a `.clipClock` ancestor such as a
topic's part, so the part's steps read the same clock. `--m-len` (the
clip's `data-len`) is set on the clock element. The svg takes
`opacity: var(--m-o)`.

**Progress in seconds.** Each element computes
`--m-p: clamp(0, (var(--m-t) * var(--m-len) - var(--m-at)) / var(--m-span), 1)`,
and `--m-e` is its smoothstep. At rest (`--m-t: 1`, no animation) every
element is finished, so the still picture is the whole picture. This covers
reduced motion, the rest after the last loop and engines without
`@property`.

**Timing rules** (tested):

- every `--m-at` is at least 0.25 s, after the fade-in;
- every element's `at + span` is at most `len − 0.8`, which leaves at
  least a 0.8 s hold on the finished picture.

**Motion classes and spans** (seconds; `MOTION_SPANS` in clipIndex.js, held
to clips.css by the test):

| Class | What it does | Span |
|---|---|---|
| m-appear | fades in and settles 4 units up | 0.45 |
| m-light | fades in where it stands | 0.45 |
| m-leave | fades out | 0.4 |
| m-dim | fades to 0.35: the rest goes to the back | 0.45 |
| m-blink | lights and goes out again | 0.9 |
| m-draw | a stroke draws along its path (`pathLength="1"`) | 1.0, or 0.5 with m-quick |
| m-type | reveals from the left at an even pace (`clip-path: inset()`), for a label or an m-text | `--m-dur`, default 1 |
| m-move | arrives from `--m-dx`, `--m-dy` (smoothstep) | clamp(0.38, 0.3 + hypot(dx, dy) × 0.0028, 0.9) |
| m-press | a ripple's ring grows and fades | 0.52 |
| m-fold | folds into its top edge | 0.48 |
| m-pop | scales from 0.6 with ease-out-back, overshooting to about 1.04 | 0.45 |
| m-pulse | one swell, 1 → 1.08 → 1 | 0.6 |
| m-grow-x, m-grow-y | scales from 0 at its left or top edge (fill-box) | 0.6 |
| m-focus | a camera `<g>`: scales 1 → `--m-z` about (`--m-ox`, `--m-oy`) in view-box units. To zoom back, nest it in a parent m-focus with `--m-z: 1/z` and the same origin. | 0.7 |

**Shapes:**

- surfaces and bars: m-card, m-well, m-line, m-line-dim, m-text, m-rule;
- chips and icons: m-chip, m-chip-on, m-glyph, m-glyph-on;
- accent and marks: m-link (the accent means one thing), m-ink, m-mark (a
  selection);
- highlights: m-wash-yellow, -green, -blue, -purple, as a fill, or as a wide
  stroke together with m-mark;
- overlays: m-scrim, and m-shadow (a soft offset shape under a floating
  card, because SVG has no box-shadow);
- keys and people: m-key, m-avatar-1, -2, -3;
- status: m-ok, m-warn, m-err (tone strokes);
- words: m-label, m-label-on, m-label-dim (12 units; weights 500, 500,
  400), m-title (14 units, 600), m-code (11 units, mono);
- gestures: m-pointer, m-halo (the pointer resting on a control), m-ripple,
  m-ghost, m-slot, m-zone.

m-line is `--text-muted` and m-line-dim is `--text-muted` at 0.7. Both are
at least 2:1 on m-card in every theme. m-well is the card mixed with 10 %
`--text-primary`, so it stays distinct in the dark themes.

**Tokens** (`shared/styles/tokens.css`, copied by `npm run copy-tokens`):

| Token | Light scheme | Dark scheme |
|---|---|---|
| `--wash-yellow`, `--wash-green`, `--wash-blue`, `--wash-purple` | palette.js `WASH_COLORS` at `WASH_ALPHA` | the app's flipped-page wash of each (`darkPageColor`, tested) |
| `--presence-1..3` | app.css `--peer-0`, `-1`, `-3` | 15 % lighter |

**Words.** A `<text>` takes exactly one text class. The text of m-label,
m-label-on, m-label-dim and m-title is translated: `tools/i18n.mjs` scans it
with the root's `aria-label`, and Clip.jsx passes it through `t()` on every
render. m-code text (a file name, a command, a tool) is never translated.
A clip has at most 6 labels, each at most 28 characters. Never fit a shape
to a label's English width: leave at least 30 % free width after it, since
Chinese and fallback fonts differ.

**Legibility.** Every surface that shows a labelled clip renders it at
least 300 px wide. Bars are at least 4 units tall, essential controls at
least 12 units, or shown large through m-focus. The pointer never rests on
the outcome at the end.

### The player: Clip.jsx

```jsx
<Clip id mode="card|part|loop|still" clock="self|parent" playing onEnd ref className />
```

| Mode | Plays | Used for |
|---|---|---|
| `card` | 1.96 iterations, then rests | tour cards |
| `part` | 2.96 iterations, then rests | a topic's part in Help, with Replay |
| `loop` | infinite | the deck, the hover card, New |
| `still` | the finished picture | a demo step's card while the demo acts |

`card` and `part` stop before the fade-out, so the rest never blinks. The
timing rule makes the picture at 96 % the finished one.

- **Clock.** With `clock="parent"`, Clip finds the nearest `.clipClock`
  around its box and sets `--m-len`, `data-mode`, `data-ready`,
  `data-paused` and `data-once` there. The `.clip .m-*` classes do not
  apply outside the box, so steps compute from `--m-t` and `--m-len`
  themselves.
- **Readiness.** `data-ready` is set in a layout effect, so the svg is in
  the DOM before the clock starts.
- **Pausing.** A playing clip pauses (`animation-play-state`) when
  `playing` is false, when less than half of it is in view
  (IntersectionObserver), or when the document is hidden.
- **ref.** `seek(seconds)` sets the loop's `currentTime`, restarting the
  clip first (`data-ready` toggled across a style flush) when its loops
  have ended. Replay is `seek(0)`.
- **onEnd** is called when a finite mode's loops are done.
- **Reduced motion.** Always still, at once. A seek runs one loop (0.96
  iterations) from its point through a scoped exception (`data-once`).
- **Accessibility and layout.** The box is `role="img"` with
  `aria-label={t(alt)}`; the inner svg has no label and its comments are
  stripped. The box reserves `aspect-ratio` from the viewBox and reads the
  index synchronously, so a remount never shows an empty box. Labels and
  alt are translated on every render, never cached, because the Chinese
  catalog loads lazily. `data-media={id}` stays on the box for the e2e.

A missing id renders nothing and logs a warning.

### What a clip shows

A clip that depicts a real control has a row in `clipShows.js`: the anchors
of the controls it draws, the events of the outcome it shows and the dock
zones it lands in. A clip draws behaviour, not pixels, so restyling a
control leaves it right. Changing what the gesture does fails the tests,
which name the clip to redraw ([onboarding.md](onboarding.md#drawings-and-clips)).

### Clip parts

`frontend/tools/clip-parts/` holds one small SVG per building block, on the
4-unit grid and drawn only with the clip grammar's classes. Draw a new clip from
them.

- Each part opens with a comment giving its size, how to place it and the
  component it draws.
- Copy a part's inner shapes into a clip, inside a parent
  `<g transform="translate(x y)">`. A part's own coordinates start at 0 0.
- Parts carry no motion except what belongs to the part, such as the
  pointer's press. Add motion in the clip.

The parts: `window` (a dock window), `tab-strip`, `pdf-viewer`, `pdf-page`,
`notes-panel`, `highlight-row`, `colour-popup`, `menu`, `dialog`, `button`,
`chip`, `tick-box`, `key`, `avatars`, `chat-panel`, `comment-card`,
`file-tree`, `terminal`, `settings-row`, `sync-badge` and `pointer`. Each
file's opening comment holds its rules: where its labels sit, which wash a
highlight row repeats, how a menu row draws its real icon.

`sync-badge` draws the top bar's sync button as the app has it
(`collaboration/MirrorPopover.jsx` `.iconBtn.mirrorPill`, anchor
`sync.pill`): no word, the arrows scaled 0.9 in a 24 × 24 chip (rx 6) and
the state dot at its lower right, an m-ok disc on an m-card ring. "Up to
date · 14:02" is only its tooltip and popover. A clip lights the arrows
while a sync runs, where the app turns them. Beside it, the badge a link
between two places carries (`synced-folder`).

The parts are generated: `tools/clip-parts/make.mjs` holds each part's
markup and its opening comment, and writes every `.svg` into its own
folder (LF, the same on every run). Edit a part there, never in its
`.svg`, then run, from `frontend/`:

```
node tools/clip-parts/make.mjs
node tools/clip-parts/sheet.mjs --lint
```

Two more tools sit beside them:

- `node tools/clip-parts/sheet.mjs [--out DIR] [--themes …] [--lint]`
  lints every part against the clip grammar (clipFormat.js `elementFaults`)
  and draws them on one sheet per
  theme.
- `node tools/clip-parts/pointer.mjs <x,y> <at:x,y> …` writes the pointer's
  nested `m-move` groups, the last leg outermost, around the pointer at its
  last point. It prints when each leg ends, so presses can be timed to the
  arrivals. A leg that starts before the one before it ends is an error.

### Drawing conventions

The exemplar clips set the standard: `highlight-note` (a gesture and a
wash), `split-panes` (a reflow and the live pane) and `synced-folder` (two
places, labels and file names in m-code).

**Frame and sizes**

- The viewBox is `0 0 320 200`, with a 12-unit outer margin: surfaces run
  from 12 to 308 and from 12 to 188.
- Everything sits on the 4-unit grid; half units only for glyph strokes.
- Window corners are rx 6. Pages, bars and chips are rx 2, or half the
  height for a bar.
- Text bars are at least 4 tall: m-line-dim for body text, m-line for
  titles and quotes. A page title is 6 tall.
- Everything reads at 288 px. A smaller control is shown large with
  m-focus.

**Words**

- At most 6 labels, only where a word carries the meaning: a window's
  title, a tab's name, the menu row that is pressed, which way something
  went (Push, Pull). Other rows are bars.
- A label sits at its control's x + 8 (x + 16 in a window header, after the
  grip) and on the control's baseline: y + 14 in a 20-tall control, y + 13
  in an 18-tall row.
- Name a tab with a noun that is not also a UI verb's msgid ("Review" is a
  verb in the Chinese catalog).

**The pointer**

- Draw it last, scaled 0.8 in a `g transform`. It enters from a margin at
  0.3 s.
- A press is an `m-ripple m-press` circle (r 7) at the tip, at least 0.2 s
  after the leg ends, so the pointer is seen to land.
- Press beside the word, not on it, so the word stays legible.
- A hover is the row's `m-well m-light`, about 0.2 s before the press.
- The pointer waits for a change to settle before it moves on.
- At the end it steps aside into empty space, away from the outcome, the
  link and any label, fully in frame. `covers` in metrics.json is 0.

**The accent means one thing per clip:** the selection and then the link in
highlight-note, the live pane's ring in split-panes, the sync in
synced-folder. A control that is off is neutral: an m-well tray with an
m-card knob. The press ripple and the halo are the pointer's own and do not
count. Highlights always use the wash classes, never the accent.

**A link between two places** is an `m-link m-draw m-quick` path from cause
to effect. What it ends at lands first, then the link draws onto it, so no
frame shows a link ending in empty space. Route it through empty space,
never across text bars. Pulse the whole new thing once it has landed, not a
small dot.

**A highlight**: the selection (m-mark) fades, then the wash sweeps along
the passage with m-grow-x. Never swap them with m-light: in Gamma Dark the
selection and the yellow wash are nearly the same colour. Draw a small wash
mark twice, so it holds on the light themes.

**A reflow**: never cross-fade whole layouts. What stays moves to its new
place (m-move). What is new opens from the edge it grows out of (m-grow-x,
m-grow-y), then its content appears. What moves away clears the space first,
0.3 s or more before the new pane grows. Ring the pane the app makes live
(`workspace/tabLayout.js`).

**Two places side by side**: each place is a window of its own, at least 40
apart, named as it names itself (an app window with an m-label title, a
directory with m-code). Say the direction once, with a word and an arrow by
the link, then show it: a small m-chip-on packet moves along the link, and
the matching row on the far side blinks. The source row stays lit until the
far row lights, so the two pair up.

**Menus and popups** open with m-pop in a translated `g`, over an m-shadow 2
to 3 units down. A context menu opens with its top-left at the click; the
selection's popup 8 left of and 12 under the release point. Draw the real
rows, in order, with their own icons. They close with m-leave 0.1 to 0.15 s
after the press, before the result starts.

**Timing rhythm**

- Each step is about 1 s: arrive, at least 0.2 s of dwell, press, 0.05 to
  0.1 s, the answer.
- Rest 0.2 to 0.3 s between steps, so at 288 px they do not run together.
- An answer chains in steps of 0.15 to 0.25 s.
- No still stretch before the end is longer than 1.2 s.
- `data-len` is the last end plus 0.8 to 1.3 s of hold.
- A beat goes on a step's press or start, on a settled frame, never
  mid-fade: the sheets and a step's seek land on it.

### Making a clip

The pipeline, per clip:

1. **Brief and board.** The idea in one sentence, the facts (the component
   and its file), 3 to 6 beats in seconds, the pointer's path, the final
   frame and the length. Read the components you draw.
2. **Draw** from the parts.
3. **Lint**: `HELP_CLIP=<id> node --test tests/helpClips.test.mjs`. It is
   clean apart from "stale" until `npm run help-clips` runs.
4. **Frames**: `node tools/clipFrames.mjs <id> --themes
   gamma-light,gamma-dark,solarized --widths 288,320,400`. Look at every
   sheet, then at `metrics.json`.
5. **Self-review** against the rubric below.
6. **Independent review.** A reviewer who sees only the sheets, the rubric
   and the exemplars' sheets writes what the clip shows before reading the
   brief.
7. At most two fix rounds, then simplify the clip or cut it.
8. **The docs copy**: `node tools/clipFrames.mjs <id> --img --port 91xx`.
9. **Words**: the Chinese for the alt and the labels, in the catalog
   ([i18n.md](i18n.md)).
10. Run `npm run help-clips` and commit the copy with the clip.

The rubric, pass or fail each:

| | Rule |
|---|---|
| R1 | A blind reading matches the idea. |
| R2 | Bars ≥ 4 units, labels ≥ 12 units, essential controls ≥ 12 units or focused; readable at 288 and 400 px. |
| R3 | Its still is distinct from its group's other clips. |
| R4 | 3–6 beats, gaps of 0.2–1.2 s, a final hold of at least 0.8 s. |
| R5 | The final pointer covers no outcome and is never cut by the frame. |
| R6 | At most 6 labels of at most 28 characters, at least 30 % free width after each. |
| R7 | Contrast in three themes; the accent means one thing; highlights use the wash classes. |
| R8 | The still is the finished picture. |
| R9 | It matches the exemplars' parts, grid, pointer scale and type. |
| R10 | It is true to the real UI and its facts. |
| R11 | Its docs copy plays as an `<img>` in Chromium, Firefox and WebKit. |

### The tools

**clipFrames.mjs** renders a clip as the app does (tokens.css, clips.css
and clipPlayer.css; `data-theme` and `data-scheme`; the bundled Inter) with
the clock stopped, in Chromium through Playwright. No server, no app.

```
node tools/clipFrames.mjs <id> [--out DIR] [--themes gamma-light,gamma-dark,solarized] [--widths 288,320,400] [--scale 2] [--lang zh]
```

Output lands in `DIR/<id>/`. Without `--out`, DIR is `$CLIP_FRAMES_DIR`,
else `gamma-clip-frames` in the system's temp folder.

- `sheet-<theme>.png` is a contact sheet: a row per width, a column per
  beat (without `data-beats`, a frame every 0.8 s), plus the end.
- `--lang zh` swaps the labels for the catalog's Chinese, to see them fit.
- `metrics.json` is measured at 320 px in the first theme:

| Metric | What it holds | Want |
|---|---|---|
| `beats` | Changed pixels from each frame to the next. | |
| `idle` | The longest still stretch (0.05 s steps) and the hold at the end. | hold ≥ 0.8, still before it ≤ 1.2 |
| `pointer` | The final pointer's box, whether it is in frame, the box of the element that changed last, and `covers`, the share of the pointer over it. | `covers` 0, in frame |
| `labels` | Each label's box and its free width after it inside the shape around it, as a share of its width. | ≥ 0.3 |
| `finished` | The share of pixels that differ between the empty and the finished frame. | > 0 |

To see an in-between moment, set `data-beats` to those times for one render
into another `--out`, then put it back.

**--img** checks the docs copy:

```
node tools/clipFrames.mjs <id> --img [--port 9100-9199]
```

It builds the copy in memory (helpClips.mjs `docsCopy`, from the clip as it
is now) and loads it in Chromium, Firefox and WebKit, served on 127.0.0.1
with GitHub's raw CSP (`default-src 'none'; style-src 'unsafe-inline';
sandbox`). For each engine it reports:

- `animates`: a copy without its reduced-motion rule changes between 0.6 s
  and 2.6 s;
- `restsWhenReduced`: asked for reduced motion, the copy rests on its still.
  Chromium and Firefox are launched asking for it, the copy in an `<img>`.
  WebKit's image documents take no such switch, so its copy is opened as
  its own document under the page's emulation (`reducedAs: "document"`);
- `pageReducedMotion` and `asIsChanged`: what the page reads and how much
  the copy changes as it is. Chromium's and Firefox's image documents read
  the OS's setting, so `asIsChanged` 0 with `pageReducedMotion` false means
  the OS asks for reduced motion (Windows "Animation effects" off). That is
  correct behaviour, not a fault.

It exits 1 if a copy does not animate.

## Docs copies and the Help page

### Docs copies

`tools/helpClips.mjs` writes each `docs/user_guide/clips/<id>.svg`. The
copies are generated, committed, LF (`.gitattributes`) and deterministic.
Never edit one by hand. A copy holds:

- **The root**: the viewBox, a width and height at twice its units (an
  intrinsic size, so the page does not shift), `role="img"`, and a
  `<title>` with the English alt.
- **A header comment**: "Generated from frontend/src/help/clips/<id>.svg by
  npm run help-clips. Edit the source."
- **One `<style><![CDATA[…]]>`**. CDATA keeps `@property`'s `"<number>"`
  from breaking the XML. It holds the Gamma Light tokens that clips.css
  reads, resolved to literal colours on `svg` (`themes.mjs` resolveTheme);
  Gamma Dark's under `@media (prefers-color-scheme: dark)`; every
  `color-mix()` of a rule resolved per theme, so none is left; `animation:
  none` under `prefers-reduced-motion`; and clips.css with the `.clip `
  scope taken off.
- **The clock**: `m-loop` on the svg root, 2.96 iterations, then the
  finished picture at rest. An image on GitHub or the site has no pause
  control, so the copy stops on its own, but a clip of 4 to 12 s still
  moves for about 12 to 36 s. That does not meet WCAG 2.2.2, which allows
  unpausable motion of 5 s at most; under reduced motion the copy is still.
- **The body**: a background `rect.m-box` (`--bg-page`, `--border-subtle`),
  then the clip's shapes in `<g class="m-fade">`, which takes `--m-o`, so
  the background does not blink. Labels stay in English.

### The Help page

The same tool writes [docs/user_guide/help.md](../user_guide/help.md): the
Help topics as one English page for GitHub and gammapdf.com/docs/help/. It
is generated, committed, LF and deterministic.

- **Layout.** A header comment naming the source, `# Help`, an intro (F1,
  Ctrl+Shift+/, ⌘⇧? on a Mac, the account menu's Help; a link to the user
  guide), then `## Start here` with the `START_TOPIC` topic, then one
  `## <label>` per group with its topics in `TOPICS` order. A group with no
  topics is left out.
- **A topic.** `### <title>`; an `<img alt src="clips/<id>.svg"
  width="480" height="…">` of the first of its parts' clips that has a
  source file; the summary; each part's steps as a numbered list, headed by
  the part's title in bold when there is more than one part; and
  `More: [<heading>](user_guide.md#<guide>)`, the heading's text read from
  user_guide.md. A topic with no parts is its title, summary and More line.
- **Copy.** `**bold**`, `*italic*` and `` `code` `` pass through as
  Markdown. `{key:…}` becomes `<kbd>Ctrl+Shift+K</kbd>`, the chord as
  Windows and Linux write it, on any machine. A name that is no command or
  chord throws.

### Commands and freshness

- `npm run help-clips` in `frontend/` writes every copy and help.md, and
  removes copies with no source.
- `node tools/helpClips.mjs --check` reports what is stale and exits 1.
- `node tools/helpClips.mjs --only help.md [--check]` writes or checks
  help.md alone.
- `outputs({ only })` (async: the topics are imported lazily, so a clip's
  copy never loads them) returns `{path: content}` for everything the
  generator owns; `stale()` and `--check` cover it all.

`helpClips.test.mjs` fails on a stale copy or help.md with "stale: run npm
run help-clips in frontend/". So any change to a clip, clips.css,
tokens.css, a topic's words, parts or `guide`, or a user-guide heading
needs a regeneration in the same change.

### On the site

`sites/build.mjs` ([sites/README.md](../../sites/README.md)):

- `DOCS` lists help.md at `docs/help/`, section *User guide*, right after
  the user guide, with `wrap: 'topics'`. `styles.css` floats each topic's
  clip (`.topics h3 + img`, 320 px) beside its words when the column is at
  least 640 px wide, and stacks it above them on a phone.
- Every file of `docs/user_guide/clips/` is copied to
  `/media/clips/<id>.svg`, the one URL for a hand-written page and a
  document.
- A document's pictures get `loading="lazy" decoding="async"`, never
  `data-clip` (site.js's still-to-animation swap).
- `/help` redirects to `/docs/help/` (`_redirects`). site.yml's check
  requires `docs/help/index.html` and `media/clips/highlight-note.svg`.

### In the user guide

[user_guide.md](../user_guide/user_guide.md) shows the clips in its
sections, each as
`<img alt="…" src="clips/<id>.svg" width="640">`, the docs copy beside it,
its alt the clip's `aria-label`. Every clip is placed once, above the
paragraph or list item that explains what it shows, since the Help page
shows only each topic's lead clip. `helpClips.test.mjs` fails on a clip the
guide does not place, places twice, or gives another alt, so a new clip, or
a clip whose `aria-label` changes, needs the guide changed with it.

## Validation

| Test | What it checks |
|---|---|
| `tests/help.test.mjs` | The topics' shape, groups, clips, beats, Show me steps, needs and the user-guide, tour and Settings sections they name; the (?) and the panel kept out of the first screen; the store; the marks; the steps' lighting. |
| `tests/helpClips.test.mjs` | Every clip keeps to the clip grammar and its timing; the docs copies, help.md and the user guide's places are fresh; the `shows` rows and the wash tokens. `HELP_CLIP=<id>` checks one clip. |
| `tests/helpSearch.test.mjs` | The search's tiers, languages, sections and limits. |
| `tests/whatsNew.test.mjs` | The versions' order, `whatsNewOf`, the decision and New in {version}. |
| `tests/helpButton.test.mjs` | The (?)'s imports and its lazy card, the hover gate in CSS, the card's clip width. |
| `tests/helpPlacements.test.mjs` | Every `help=`, `topic=` and `helpBus.open("…")` names a topic and a part it has; the scarcity rule in Settings. |
| `tests/guideShow.test.mjs` | Show me as a transient run, in jsdom, and Show tips again. |
| `tests/guideTips.test.mjs` | Every tip is one sentence on a catalogued moment, with a topic; the tips at the old tours' moments keep their ids and versions. |
| `tests/guide.test.mjs` | Every scene is a known kind on registered anchors; every step's and slide's clip is drawn and shows what its step points at. |

The e2e group `help` (`tests/e2e/scenarios/help.mjs`; `tests/e2e/select.mjs`
says which changes run it). What only the browser shows:

- F1 opens Help on its home with the search focused; F1 with the focus
  outside moves it in; F1 inside closes; Esc clears a query, then closes;
  Ctrl+Shift+/ opens.
- Over Settings: Help in Settings' column with the focus; presses in it
  keep Settings; Esc closes Help alone; a Settings search row lands on its
  row with Help docked beside it.
- A topic's part plays while in view, pauses, seeks on a pressed step and
  lights its steps in order, rests on its still with Replay; reduced motion
  keeps it still and Play runs one loop.
- Show me rings the real control and closes Settings and Help.
- The (?)'s hover card: its rest, place, grace, Esc, keyboard focus, and a
  press that opens Help with no card.
- Phone (390 × 844, touch): a full panel, Back goes topic → home → closed.
- What's new opens by itself once per account and version, records it, and
  never over the welcome deck or with Show tips off; no tip comes while
  Help is open.

Not covered there: Show me's `open` command path (guideShow.test.mjs covers
it in jsdom) and Settings' Show tips again.

## Rules

- **A new topic:** write `topics/<id>.js`, add it to `topics.js` in its
  group's place, write its title and summary in `titles.js`, its mark in
  `TOPIC_ICONS`, and its strings' Chinese in the catalog. Name a user-guide
  heading (the link goes to `https://gammapdf.com/docs/#<guide>`), writing
  the section if there is none. Run `npm run help-clips` for help.md.
- **Parts:** one to three, each one clip and two to four steps. A step
  names the beat where its gesture starts; Help lights it from there until
  the next step's, and pressing it seeks there. A part's clip is drawn
  before the part lands.
- **since** goes on a topic, or on a part, for a feature new in the release
  it ships in, never on an old one or a fix: it is what What's new
  announces, and nothing else is needed to announce it.
- **Show me** has one to three steps, on registered anchors; a step's
  `open` is an `app/appCommands.js` command. **needs** says what the topic
  depends on; when `show.requires` names something the user lacks, Show me
  is hidden and the needs line explains.
- **A new clip:** follow [Making a clip](#making-a-clip). Add a
  `clipShows.js` row when it depicts a real control. A clip is for a topic
  part, a tour step or a deck slide; delete one nothing plays.
- **A new (?):** first ask whether the pane's Learn more already covers it.
  Use the kit's `help` prop where there is one, else `<HelpButton>`. At
  most one (?) per Settings pane besides its Learn more.
- **More than a sentence:** a Help topic, not a new tour. A moment worth a
  word is a tip with a `topic` ([onboarding.md](onboarding.md#rules)).
- **A control a topic points at:** give it `data-guide`, register the
  anchor, and use it in the topic's `show`. Never point at a class.
- **Words:** every string through `T()` or `t()`. A step is what the user
  does, in about six words. Never narrate what the clip shows.
- Keep this doc, [onboarding.md](onboarding.md) and
  [settings.md](settings.md) (Show tips) in step.
