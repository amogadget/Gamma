# Onboarding: the first tour, setup guides and tips

**Status: built.** These parts exist:

- the guide engine;
- three tours: **Your first paper** with its five-slide welcome deck, and
  the **Zotero link** and **Connect an assistant** setup guides;
- the tips, one-card hints offered at a moment, each with its Help topic;
- the welcome page with its sample PDF;
- the Sketchbook notebook.

Everything else Gamma teaches is a topic of the Help panel, with animated
clips. A topic's **Show me** runs the engine as a short spotlight on the real
control. Help, its topics, its clips and Show me are described in
[help.md](help.md). This document covers the engine they share, and the
tours and tips built on it.

What exists:

- `frontend/src/guide/`:
  - the anchor registry, the event bus and the trigger rules in `triggers.js`;
  - `useGuide`, `GuideOverlay` and its positioner `place.js`;
  - the scene player `scene.js`, and `recent.js`, which keeps the newest
    highlight for `pick: "recent"`;
  - the tours in `tours/`: `firstRun.js`, `zoteroLink.js`, `assistants.js`,
    plus the tips in `hints.js`.
- The clips the tour cards and the deck play are in `frontend/src/help/clips/`
  ([help.md](help.md#clips) "Clips").
- The node tests `tests/guide.test.mjs` (the engine and the tours) and
  `tests/guideTips.test.mjs` (the tips).
- The e2e scenarios `guide.mjs` (the first paper) and `triggeredGuide.mjs`
  (offers, tips and the setup guides).

## Goals

1. A new account reaches the "aha" in under two minutes without reading docs:
   a highlight that became a note block under an open paper.
2. The guide points at the real UI, not at screenshots. What it teaches is
   done in place, and the guide notices when it was done.
3. Moving, renaming or removing a control never silently breaks the guide.
   The failure is a named test failure, never a card pointing at nothing.
4. Adding or changing a step means editing data in one file, not React code.
5. Nothing is forced:
   - every surface can be dismissed;
   - every tour starts again from Help;
   - at most one tip comes per page load, and Show tips turns them off;
   - the share view never shows any of it.

## Four layers

Onboarding is four surfaces over one shared engine. Each one can be edited or
switched off without the others.

| Layer | What it is | Driven by | Where the content lives |
|---|---|---|---|
| **Welcome page and Sketchbook** | A real page in the new workspace ("Welcome to Gamma") with its own sample PDF attached, so every step has something to act on. Beside it is the Sketchbook, a notebook to try the pen on. | Seeding | `backend/gamma/onboarding/welcome.md` (imported through the `.md` parser at seed time); `backend/gamma/sketchbook.py` (drawn as code) |
| **Tours** | Sequential coach marks: a spotlight on one control plus a card. A step advances when the user does the thing, or on Next. | The guide engine | `frontend/src/guide/tours/firstRun.js`, `zoteroLink.js`, `assistants.js` |
| **Tips** | One card right after a moment worth a word, beside the control, with nothing dimmed, then **Learn more** to its Help topic. | Triggers (state or event) | `frontend/src/guide/tours/hints.js` |
| **Show me** | A Help topic's one to three cards on the real control, started from Help. | Help | `frontend/src/help/topics/<id>.js` `show` ([help.md](help.md)) |

The order matters for reconfiguring:

- Content (the welcome page, a tip's sentence, a topic) changes most often
  and costs nothing to change.
- Tours change when the UI changes, and tests protect them.
- The engine changes rarely.

## The first tour

**Your first paper** (`tours/firstRun.js`) has five steps:

1. Gamma adds a paper itself (the add-a-paper demo).
2. Gamma drags across a sentence, and the user may highlight one of their
   own.
3. The same for a box around the equation.
4. A demo types a note and adds the `llm` label.
5. A spotlight on the Home button. On a phone this is the bottom bar's
   Library tab, which carries `header.home` there.

Each highlight step keeps Next after its demo, and the user's own highlight of
that kind ticks it. Going back to the library emits `home.opened`, shows Done
and completes the tour; Finish can also close it. Either way the tour ends on
its finish card (below).

### Starting it

The tour starts from these places:

- Help's **Start here** row, while the tour is not done;
- the Getting started topic's **Take the tour**;
- the empty library's **Take the 2-minute tour** (`home.empty`);
- the welcome deck's first slide.

A run never shows an intro step: from anywhere, the tour opens on its add
demo ("Step 1 of 5").

### When it is offered

The tour is offered by itself as its welcome deck in two cases:

- on the library of a demo server, once the guest lands;
- on a library with nothing in it yet but the seeded Welcome page and the
  Sketchbook (`emptyLibrary`: the listing has loaded and every root page has
  `properties.seeded`).

This is a state trigger:
`trigger: {requires: {view: "home", editable: true}, anyOf: [{demo: true}, {emptyLibrary: true}]}`.
It is not offered once the tour has any progress.

### The welcome deck

The deck is the tour's arrival offer:

- `welcome: true` on the tour;
- its first step is `intro: true`;
- GuideOverlay's `WelcomeDeck` renders it.

It is a centred sheet over the finish card's light scrim, up to 1040 × 640 px,
that shows what Gamma does one slide at a time (`slides`).

**Layout.**
- The left three fifths are a stage tinted with the accent. The slide's clip
  loops there while the slide is up (`<Clip mode="loop">`).
- The right holds the Gamma mark and "Welcome to Gamma" with ×, then the
  slide's topic, title and line, then ‹ n / N ›.
- ‹ ›, the arrow keys and a sideways swipe across the stage turn the slides.
- Each new slide's clip starts from its empty frame. Reduced motion shows the
  stills.
- On a phone the sheet fills the screen: the title row, the stage, the words
  (which scroll) and the pager (which stays).

**The five slides:**

| Slide | Clip |
|---|---|
| Add a paper | `paper-fetch` (+ pressed and a link typed) |
| Highlights become notes | `highlight-note` |
| Ask the paper | `chat-figure` |
| Write on the page | `ink-pen` |
| Agents and synced folders | `agent-chat`: in the desktop app, Codex or Claude Code working on a synced folder's files from the chat |

The deck preloads nothing: the clip index is eager. Zotero, Notability, the
MCP server, notes and sharing are Help topics and are not on the deck.

**The way in.**
- The first slide carries **Take the 2-minute tour** (`minutes`).
- The last slide holds the deck's way in (`next`), **Open the Welcome page**.
  It opens the seeded Welcome page and its sample PDF:
  - App's `openWelcome` service does the opening;
  - the `welcomePage` fact says the library still has the page, which
    `welcomePageOf` in `library/libraryUtils.js` finds;
  - opening it answers the offer ("done") and hands the page load back to the
    tips.
- Beside it, **Browse Help** (`help`) opens Help on its home.
- Without a Welcome page, the way in is the tour.
- The last slide's footnote says "Everything else is in Help, in the account
  menu".

**Closing it.** ×, Esc and the scrim dismiss the deck.

**Demo servers.** A demo server gets its own title ("Welcome to the Gamma
demo"). The tour has two `intro` variants, picked by `requires: {demo}`.

### The finish card

The finish card (`finishCard` on the tour, `guide/finish.js`) comes up when
the last step completes. It is centred over a light scrim, with a beacon on
the account button. Under "That's your first paper" it lists what the run
made, each line only when it happened:

- the paper: the run's first `page.opened`, whose payload carries its `title`;
- the number of highlights (`highlight.created`);
- the note and the `llm` label, when their demo ran to the end.

Two tiles follow:

- **Ask the paper** opens Help on the `ai-chat` topic when an AI provider is
  connected. Otherwise it opens Settings → AI → Models (App's `openSettings`
  service).
- **Open Help** opens Help's home (App's `openHelp` service).

Then come the footnote "Everything else is in Help, in the account menu" and
**Done**.

"done" is recorded when the card opens, and closing it keeps it (Done, ×, Esc,
the scrim, a tile). Only a tour with a `finishCard` ends this way. The setup
guides close after their last step.

### Progress and seeding

- Progress is a localStorage key per account
  (`gamma-guide:<account>:<tourId>`) plus the account's synced copy, so a tour
  done in one browser is not offered in another (see "Storage").
- On a demo server (`facts.demo`, from `GET /api/server-config`'s `demo`) the
  same keys live in sessionStorage (`guideStorage(demo)` in `triggers.js`), so
  every visit starts fresh ([guests.md](guests.md) "Demo mode").
- Every new account starts with the Welcome page and its sample PDF (see "The
  welcome page and its sample PDF") and the Sketchbook (see "The Sketchbook").

### Cards

Every card has a title of about six words and at most one short body sentence.
`bodyTouch` words the body for a touch screen ("Long-press a word…"). The demo
or the clip shows the rest ("Showing, not telling", below).

**The card's head** says what kind of step it is:
- **▶ Watch**: a demo;
- **Your turn**: a step that waits, because later steps need its result;
- **✓ Done**: the acknowledgement;
- nothing: a light step.

"Step n of m" sits on the right, and a segmented bar shows the progress.

**The footer** always starts with **Dismiss**, which leaves the tour, as × and
Esc do. Then:
- A light step has Back and Next whether or not the user tries what it shows.
- A demo has **Skip this demo**. On a demo that then hands over, Skip stops
  the demo and leaves the user on the step to try it.
- A waiting step has Back and a quiet **Skip step**, so the task, not
  skipping it, is the loudest thing on the card.

The first tour frames the real attention equation, and types a note through
CodeMirror without replacing existing writing. It adds the `llm` label through
the normal label field and ends at Home. A successful user action briefly
shows Done before the tour advances.

## Setup guides

Some features are set up in Settings and finished somewhere else: a Zotero
key approved at zotero.org, or an assistant's command run in a terminal. A
setup guide (`setup: true` on the tour) is the tour for those. It works like
any other tour, with three differences, all in `useGuide` and `triggers.js`.

**Its steps tick from their events wherever the user is.**
- Each step with an `advanceOn` is ticked when that event fires, whether or
  not the guide is running (`setupTicks`), as VS Code's walkthroughs tick
  theirs.
- The steps are in order, so a step before one that its event ticked is done
  too (`setupDone`): a library that was linked was connected first.
- A step that only explains is ticked once read, by Next.
- Ticks are kept in this browser per account and tour version, beside the
  progress, not in the account's copy (`createGuideTicks`,
  `gamma-guide-ticks:<account>:<tour>`).

**It picks up where it was.**
- A run opens on its first step not done, and Next passes over the steps done
  meanwhile (`setupIndex`).
- A run with every step done opens on its last step, so the list still shows.
- A run the last load left running comes back as a card in the corner, for
  example after the tab closed or the app reloaded into the linked Zotero
  workspace. The card reads **Setup guide · 2 of 4 done**, names the next step
  and has **Continue** and **Not now**.
- That card is this load's one offer. It comes whether or not tips are on,
  because the user started the guide.

**Its card lists its steps** in place of the segmented bar.
- Each step has a ring, ticked when done, and the current one sits on the
  accent wash.
- A row goes to its step, so a done step can be read again.

**Waiting.** Every step of a setup guide with an `advanceOn` waits for it
(**Your turn**, Skip step), because that is what the guide is for. The card
moves to the corner, ringing nothing, in two cases:
- the step's control goes once it is found;
- a dialog or menu opens over it (the API key dialog over the Zotero link
  dialog's Connect row).

It waits there for what the user does to finish, instead of being passed over
or ringing what cannot be seen. It goes back beside the control when the
control is in sight again.

**Steps in Settings.** A step's anchor in Settings names its pane in the
registry (`settings: "workspaces"`). The engine then:
1. opens Settings there (App's `openSettings` service);
2. follows the anchor's `open` path (the Zotero link dialog behind its
   button);
3. closes Settings again (`closeSettings`) for a later step outside it.

The guide's layer (`--z-tip`) is above Settings (`--z-modal`) and its
sub-dialogs.

| Setup guide | Started from | Steps |
|---|---|---|
| Zotero link | the Zotero topic's **Set it up** in Help, `guide.start`, or offered after a Zotero library import (`import.finished {source: "zotero"}`: a copy, where a link keeps the two in step), its offer in the corner (`offerAnchor: null`, because the first step is in a closed Settings pane) | 1. **Link a Zotero library…** in Settings → Workspaces; the dialog opening ticks it (`dialog.opened {name: "zotero-link"}`). 2. Connect the account in the dialog (`optional`: the dialog asks only when none is connected, and says when one is, `zotero.connected`). 3. **Link**, with the clip `zotero-link` (the workspace filling while the sync pill counts); `zotero.linked` is emitted before the app opens the linked workspace with a reload. 4. The sync pill (`optional`), from the corner card after the reload. |
| Connect an assistant | the Assistants topic's **Set it up** in Help, or `guide.start` | 1. Settings → Integrations › Connect an assistant, with the clip `assistant-connect` (the command typed, the workspace allowed, a question answered). `mcp.connected` ticks it: the pane reads its list again when the window gets the focus back, and a connection that was not there before is the event. 2. A centred card on asking with @Gamma. 3. Connections. |

The deleted setup guides, Notability and the LaTeX push (`tex-follow`), are
the Import and export and Synced folders topics now. Notability keeps a tip
on its import (below).

## Tips

A tip (`hint: true`; the UI's word is **Tip**, 提示) is a one-step triggered
guide whose card is the whole thing:
- an amber **Tip** chip over one plain sentence that says why it helps;
- **Learn more**, which settles the tip and opens Help on its `topic`;
- **Got it**.

It is offered right **after** the thing it explains happened, never on mere
contact with a control (focusing the chat composer offers nothing). It does
not dim the app or move focus. A beak on the card's edge points at the
control, and a beacon marks it: an accent ring and halo that pulse twice,
then stay, with clicks passing through. A tip is never started by hand.

**Where they live.**
- `tours/hints.js` holds every tip. The first eleven are offered at the
  moments the old tours were, and each keeps that tour's id at its version,
  so whoever was offered the tour is not offered its tip. Then
  `synced-folder`, and the rest.
- `tours/index.js` lists the first tour, the setup guides, then the tips.
  That order is the priority: of two guides one moment could offer, the one
  listed first wins the load's one offer.

**Copy.**
- One sentence in a newcomer's words, at most about 110 characters (120 in
  hints.js).
- It never narrates what the user just did.
- `{key:…}` shows a key as caps.
- A tip has no title, no offer, no clip and no scene: it interrupts, so it
  stays small.

**The topic.** `topic` names a `help/topics/` id where one fits. The `folders`
hint opens `folders-labels`; a tip with no fitting topic (install, server bar,
Settings, pictures) has no Learn more.

**The tips at the old tours' moments**, and `synced-folder`:

| Tip (version) | Offered when | Points at | Learn more |
|---|---|---|---|
| highlights (1) | the third highlight of a load (`highlight.created`, `count: 3`), on a PDF one may edit | the highlight made last (`pick: "recent"`): its note, and the way back | highlights |
| highlighters (1) | the sixth text highlight of a load to someone who never turned a highlighter on (`doneOn: highlighter.armed`) | the strip's highlighter: every selection marked at once, Esc turns it off | highlights |
| highlight-review (1) | the open PDF has highlights left to check after a replacement (`highlightsToReview`, state); a review card opening retires it | the Document button: Review, in that menu | highlights |
| citations (1) | an AI reply finishes with a citation (`chat.cited`) | the citation: it opens the passage, marked in the PDF | ai-chat |
| sharing (2) | a page or folder gets its first share link (`share.created`) | the link in the Share popover: copy it, choose who may open or edit it, and Stop sharing | sharing |
| tables (2) | a table is made (`/table`, or a pasted spreadsheet or html table) and first renders (`table.created`); a table that is only shown offers nothing | the table just made (`pick: "recent"`): cells, +, the corner | notes |
| notes (1) | the eighth note of a load (`block.created`, `count: 8`), with a mouse, not in the notebook view | the last note's ⋮⋮ | notes |
| recording (1) | a recording is saved (`recording.stopped`); Play answers it (`recording.played`) | the recording's card: Play, and Transcribe in its menu | recording |
| tasks (1) | the account starts a job on the server (`job.started`), desktop layout only | the tray: the job outlives the tab | tasks |
| workspaces (1) | the account belongs to a shared workspace (state); opening the account menu answers it | the account button | workspaces |
| notability (1) | an import that brought Notability notes finishes (`import.finished {source: "notability"}`), desktop layout, not a guest | no anchor: a corner card (the handwriting stays live, and Export → Notability sends a page back) | import-export |
| synced-folder (1) | Choose files saves a new synced folder's first choice (`track.saved {fresh: true}`); its first round follows | the folder's listing on its page (`explorer.tree`) | synced-folders |

A tip for "the desktop app found Codex or Claude Code while Local agents is
off" waits for a fact App does not have yet.

**The other tips**:**The hints** (`hints.js`):

| Hint | Offered when | Points at | Learn more |
|---|---|---|---|
| math keys | the live formula preview comes up (`math.previewed`); version 2 since Tab, not Enter, accepts a suggestion | the preview: Tab accepts or jumps on, `\` looks up a symbol | notes |
| new-note key | Enter breaks a line in a note with text in it (`note.lineBreak`) on an account whose Enter makes a new line (`enterNewBlock: false`; Settings → Reading & editing › Notes, where a note is the default), unless a note was made already (`doneOn: block.created`) | the editor: Shift+Enter starts a note, Tab nests it | notes |
| / menu | the / menu comes up (`slash.opened`): opening it is the intent | the menu: `/eq`, `/red` | notes |
| Paste as | the chooser comes up after a paste (`paste.offered`) | the chooser: a block link can be a live Synced block | page-links |
| mentions | the @ menu comes up (`mention.opened`) | the menu: a page, a person, `@fri 3pm` for a reminder (dates are English words; the Chinese copy says so) | page-links |
| objects | a picture, table or diagram in the notes is selected (`object.selected`); not on a touch screen, where its menu is a long press | the selected object: right-click for source, move, delete | notes |
| block references | the `[[` search shows results (`ref.search`) | the search: a mention, or `![[…]]` to embed | page-links |
| Ctrl+P | the fourth return to the library in one load (`home.opened`, `count: 4`), unless the palette was used (`doneOn: palette.opened`); never on the phone layout (`requires: {phone: false}`) | Home | none |
| command palette | the third Ctrl+P of a load (`palette.opened`, `count: 3`), unless the command palette was found (`doneOn: commands.opened`); desktop | the palette's box: `>` or Ctrl+Shift+P runs any command | keyboard |
| tabs | the fourth page of a load to get a tab (`tab.opened`, `count: 4`); desktop; a tab's menu answers it (`answeredBy: tab.menu`); version 2 since it names Split right | the tab strip | windows-tabs |
| Files window | the Files window comes up (`window.shown {id: "files"}`); desktop | the Files title: folders and synced folders in one tree, Ctrl+P finds a file by name | synced-folders |
| AI change | the first suggestion drawn with its buttons where it landed (`note.aiChange`; version 4) | the suggestion's ✓ and ✗ | editing-modes |
| picture | a picture is put on a PDF page or a sheet and selected (`picture.placed`) | the picture's bar | none |
| Send to | writing begins in a comment field that can ask an agent (`comment.agentOffered`); retired once a comment has asked one (`doneOn: comment.created {agent: true}`) | that field's Send to tick | agent-comments |
| window closed | a window closed with its × (`window.closed`); desktop; retired if the user brings one back first (`doneOn: window.shown`); opening View answers it | the View button | windows-tabs |
| server bar | a native app's own bar was hidden by the shell (`shellBar.hidden`, from `app/useShellBar.js`: its chevron, ⌘⇧B on the iPad, Ctrl+Shift+B on Android; never the View row, and never the shell's first answer); retired when the bar comes back (`doneOn: shellBar.shown`); either menu answers it | the View button, or More upright (`phoneAnchor: "header.account"`) | none |
| New chat | the first New chat that kept a conversation (`chat.archived {discard: false}`); opening History answers it | History | ai-chat |
| PDF switch | the first message sent with the whole PDF (`chat.sent {pdf: true}`) | the composer's PDF switch | ai-chat |
| assistant changes | the first reply that changed the library or notes (`chat.changed`) | the reply's change list, each change with its undo | library-agent |
| ink selection | handwriting is selected (`ink.selected`) | the selection box: drag, resize, rotate, Shift snaps to 15° | handwriting |
| paper details | an open paper's details are unverified, with ⓘ on screen (`unverifiedMeta`, state); opening ⓘ answers it | ⓘ: the red ! means unchecked | reading |
| .bib link | the Export dialog shows a folder's bibliography (`bibtex.shown {folder: true}`) | Keep this .bib up to date | import-export |
| Settings | a page load after the first tour was finished (`firstRunDone`); desktop; opening the account menu answers it | the account button: Ctrl+, opens Settings | none |
| Back | the first link jump (`nav.pushed`), unless Back was already used (`doneOn: nav.back`) | the Back button | reading |
| conflict | a clone conflict's versions show (`conflict.shown`) | the versions: nothing was lost | workspaces |
| folders | the library has 10+ pages and no folder or label (`unfiledLibrary`, state) | the listing bar | folders-labels |
| install | iPhone or iPad Safari, not yet the home-screen app (`installable`, state) | no anchor: a bottom-left card | none |
| approvals | the assistant asks before a change (`approval.shown`); version 3 | the card: allow once or for the chat; Don't allow can say what to do instead | library-agent |
| export | the View menu opens (`popover.opened {name: "menu"}`) on a page with 5+ highlights (`annotatedPage`) | Export… | import-export |
| clone sync | the workspace has an offline copy, a publication or a Zotero link (`clonedWorkspace`, state) | the sync pill | workspaces |
| Gamma Connector | the first paper fetched from an address (`paper.fetched`) in a browser with no Connector (`connectorHere: false`, asked through the extension's `bridge.js`; unknown in the desktop app and the iPad and Android web views, so nothing is suggested there) | Add | add-papers |
| Gamma Cloud | a setting that travels with the account was changed (`prefsChanged`) on a server offering cloud sign-in to an account that has not linked one (`cloudLinkable`) | the account button | cloud-sync |

### Rules for every offer

These rules live in `useGuide.js` and `triggers.js`. They cover the tips, the
deck and the Zotero link's offer alike.

**Trigger shape.** `trigger: { event, match?, count?, doneOn?, answeredBy?, requires?, anyOf? }`.
- Without `event` it is a state trigger. It is offered once the guide's
  `requires` (and the trigger's) hold, checked when the facts change, never
  in the first 3 s after load.
- The guide-level `requires` also gates manual starts. The trigger's
  `requires` gates only the offer, which is how the first tour is offered on
  the library while staying startable everywhere.
- `anyOf` is a list of fact sets, at least one of which must also hold (a
  demo server, or an empty library).
- A required value that is an array means one of its values, and so does a
  value in a `match`. For example, the menu holding the View rows is
  `popover.opened {name: ["menu", "user"]}`: the View menu, or More's on a
  phone.

**Retired, or answered by a move.**
- `doneOn` (`{event, match?}`) is an event showing the user already knows
  the feature. It retires the offer without showing anything, and closes a
  card already shown.
- `trigger.answeredBy` (`{event, match?}`) is the move a shown card asks
  for: opening the menu it points at (View for a closed window, History, ⓘ,
  the account menu, a tab's menu, Play). That event closes the card as done,
  before it can cover what the move opens. Unlike `doneOn`, it settles
  nothing while the card has not come.

**After the render.**
- An event is judged after the render it came with, so the facts include
  what the same action changed (`share.created` sees the new link).
- Only events some trigger listens for are queued, and the queue loses none.
  Events emitted by different effects of one commit (a page's `page.opened`,
  then its tab's `tab.opened`) are all judged, in order.

**One per page load.** At most one automatic offer comes per load, and never
in these cases:
- while a tour or a Show me runs;
- while Settings or Help is open (`guideAvailable`);
- in the share view.

An event that comes while the guide is busy is not queued. Help's What's
new, opening by itself on a newer version, takes the load's one offer too
(`guide.claimLoad()`, [help.md](help.md#whats-new)), so no tip follows it.

**Once per version.**
- Showing an offer records it (`offered`).
- Not now, Esc, ×, Show me, Got it and Learn more each settle it.
- Bump `version` only when someone who has seen it should be offered it
  again.

**Show tips.**
- The switch is Settings → Help & diagnostics → Support → **Show tips** (the
  `suggestTours` account preference, default on). Turned off, nothing is
  offered by itself; Help and its tours still work.
- **Show tips again** clears the tips' progress.
- Nothing is offered before the account's synced profile has loaded, so a
  browser whose cached value is stale cannot slip one in.

**Where the offer points.**
- A tip points at its step's anchor and `placement`. A tour's offer points at
  `offerAnchor` (default: the first step's anchor) and `offerPlacement`.
- Offers are never revealed: if the anchor leaves (the popover closed, the
  formula ended), the offer goes and counts as dismissed.
- An anchorless tip is a card in the bottom-left corner, clear of the chat
  composer.
- On the phone layout every card is a sheet above the bottom tab bar.

## Show me

A Help topic's `show` runs through this engine as a *transient* run, with
the same scenes as a tour step; [help.md](help.md#show-me) "Show me" has
its fields, how a run starts from Help, its cards and its checks.

## Showing, not telling

Four rules hold for every card. Each card is cheap to try, and the screen
does the explaining.

1. **Light by default.** A step that invites a try keeps Next.
   - If the user does the thing, its `advanceOn` event ticks it (✓ Done) and
     the tour moves on. If not, Next moves on all the same.
   - Only a step whose result later steps need waits for the user. That card
     says **Your turn**, has no Next, and offers a quiet **Skip step**.
2. **Point at the real UI, and show the move on the card.**
   - The spotlight rings the real control.
   - On an important control the card plays a clip of the gesture and what
     the app does in answer, in miniature.
   - Elsewhere, a `scene` plays the gesture over the real control (a Show me
     step, mostly).
   - A step has one or the other, never both.
3. **One sentence per card.**
   - A title of about six words, imperative when it is an action.
   - A body only when the title cannot carry it, and then one short sentence.
   - The card never narrates what the scene or the demo already shows.
4. **One motion system.** One vocabulary of scene primitives, one timing scale
   (`MOTION` in `guide/scene.js`), one layer order, theme tokens only.

### Scenes

A step's `scene: [...]` is a list of primitives that `guide/scene.js` plays in
order. It then holds the last frame, fades and plays again.

A scene changes nothing: no click, key or drag reaches the app, and its shapes
take no pointer events. Each primitive names a registered anchor and reads
that anchor's box when it plays, so a scene follows the layout. `at` is a
point in the anchor's box as fractions of it, `[0.5, 0.5]` by default.

| Primitive | What it shows |
|---|---|
| `{point: anchor, at?}` | The pointer glides there and a soft halo marks the spot. |
| `{click: anchor, at?, count?, button?, key?}` | A press and its ripple. `count: 2` is a double-click. `button: "right"` is a right-click, with a mouse badge beside the pointer. `key` (`Alt`, `Mod` or `Shift`) is a click with that key held, its cap beside the pointer as the area-drag demo shows it (`Mod` reads Ctrl, or ⌘ on a Mac). |
| `{drag: anchor, at?, to: {zone, window}}` | The pointer presses, carries an outline of the anchor and lets go where `window` (`chat` or `notes`) would dock on side `zone` (`left`, `right` or `bottom`). The dock's own drop preview appears there at the size that window would get (App's `dockZone` service, the geometry the real drag previews). |
| `{drag: anchor, at?, to: {offset: [dx, dy], size?: [w, h]}}` | The same carry by so many pixels, with a drop preview of `size` where it lands (by default 220 px wide and the anchor's height): a note carried down a row and to the right, where it nests. |
| `{type: anchor}` | The pointer steps aside, and a caret runs a line of text into the field. |
| `{wait: ms}` | A pause. |

**When a scene plays.**
- It plays only while its step is the user's to look at: not during a demo
  or the Done moment, and never on an offer or a tip.
- When the user presses anywhere, or their pointer comes onto a spot the
  scene uses, the scene clears away, since they are trying it.
- It starts again from the top once their pointer has been elsewhere for
  1.5 s.
- Under reduced motion it plays once at no speed and keeps its last frame,
  still.
- On a touch screen the pointer is a fingertip, and a right-click plays as a
  long press.

The test checks every scene of a tour step or a topic's Show me step: each
primitive is a known kind naming a registered anchor, a dock zone names a side
and a window, an offset drag takes two numbers, and a held key is `Alt`, `Mod`
or `Shift`. It also checks the checker against a sample of every kind and a
set of slips.

### Surfaces

An anchor inside a popover or a panel names it as its `surface` in the
registry (`add.popover`, `share.popover`, `account.menu`, `tasks.panel`):

- the spotlight's hole is then the whole surface, so the rows around the
  anchor stay readable and clickable, and the ring marks the anchor itself;
- the card keeps clear of the surface (`placeCard`'s box to avoid);
- a surface opens by the same `open` path as the anchors in it, which the
  test checks.

### Motion and layers

**Timing.** `MOTION` in `guide/scene.js` is the guide's one scale.
- A glide takes 520 ms (the demo pointer's CSS transition is the same), a
  press 90 ms and a ripple 520 ms.
- The finished frame holds 1.6 s, then a short rest comes before the next
  loop.
- Fades use 160 ms, the app's `--dur-base`.

**Layers.** Everything the guide draws lives in one root at `--z-tip`, in
document order, with no z-indexes of its own:
1. a centred step's dimmed sheet, or a step's ring;
2. the demo's click shield;
3. an offer's beacon;
4. the scene;
5. the demo pointer;
6. the card.

So a scene's shapes always pass under the pointer, and the pointer under the
card. `--z-tip` is above everything, Settings and Help included; Help closes
before a Show me starts.

**One pointer.** Scenes and demos draw the same white system pointer
(`.guidePointer`, `POINTER_PATH`), and the clips draw that same path. While a
demo or a scene types, the pointer fades out, so the text is the thing to
watch.

**Nothing around the ring is dimmed.** A step at a control marks it with the
ring and leaves the app around it as it is. What the app shows in answer (a
dock's drop preview, the colour palette after a selection) is never under a
sheet, and the user may click anywhere.

**Colours.** Scene shapes are accent outlines and washes from the theme's
tokens, and the drop preview is the dock's own (`.dockPreview`'s look). A
scene never passes for a control of the app.

## Demo steps

A step with `do: [...]` acts on the UI itself instead of asking the user to.

**The add demo.** The first tour's add step does this:
1. clicks Add;
2. types the address of the demo paper and presses Enter;
3. waits for the page to open, and moves on.

The user's first task is then a highlight on a real paper rather than a menu.

- The demo paper is the arXiv link of *Attention Is All You Need* (the tour's
  `demoUrl` var), the paper the later steps are written for: its abstract
  sentence and its attention formula.
- If the link names a paper with a PDF already in the library, Add opens that
  saved copy without resolving or downloading the source again. A library
  that already has this paper gets no second copy, and the step needs no
  network.
- Otherwise the step fetches the paper. A fetch that cannot finish (no
  network) ends like any demo whose event times out: the card says "couldn't
  finish" and offers Skip.
- Reopening the current paper also emits `page.opened`, so replaying the tour
  completes.

**The highlight demo.** Before the user's highlight step,
`{previewHighlight: true}` demonstrates a drag across visible, rendered PDF
text and points to the real colour palette.
- It clears its temporary selection on completion or dismissal, and never
  saves a highlight or note.
- It waits for text to render, skips after 15 seconds on a scan without
  selectable text, and respects reduced motion.
- The text-layer and colour anchors may repeat: the preview chooses a visible
  passage and the first colour.
- For the demo paper it prefers the abstract sentence beginning "We propose a
  new simple network architecture". It matches across text spans and line
  breaks and scrolls the passage into view. It keeps looking for 2 s after
  the first text renders (its page may still be rendering), then settles for
  any visible passage, as on other papers.
- The user's own highlight is still what completes the step.

**The area demo.** `{previewArea: true}` uses the PDF's real area-drag handler
to draw a rectangle around the attention formula, which App's `findEquation`
service finds.
- It holds the account's area key with its badge beside the animated cursor
  (App's `areaKey` service: Ctrl, or ⌘ on a Mac, unless rebound;
  [hotkeys.md](hotkeys.md#held-keys)).
- It cancels the drag before release, so it creates no snapshot or
  annotation.
- The user then draws their own rectangle and chooses a colour.

The `highlight.created` event carries `kind: "text" | "area"`, so each
practice step completes only for its own type.

**Actions.**

| Action | What it does |
|---|---|
| `{click: anchor}` | Moves the spotlight and the drawn pointer to the element, pauses a beat, then clicks. |
| `{type: anchor, text, speed?}` | The same, then types through the native value setter plus an `input` event, so React-controlled inputs see it. The pointer waits at the field's left edge, just below it (above it at the bottom of the window), faded out. |
| `{press: "Enter", on?: anchor}` | Dispatches the key as a `KeyboardEvent`; the engine's own hotkeys ignore untrusted events. A press `on` a field shows the key as a cap beside the pointer for 600 ms. |
| `{waitFor: {event, match?}, timeout?, status?}` | Waits for the event. A `status` shows on the card with a spinner while it waits ("Fetching the paper…"); after 20 s the card adds "This can take a minute on a slow connection." |
| `{wait: ms}` | A pause. |
| `{previewHighlight: true}`, `{previewArea: true}` | The two highlight demos above. |
| `{note: text}` | Types into the note block that App's `prepareNote` opens, through CodeMirror. It resumes an unfinished example and never replaces the user's own writing. The block is the one the demo typed into before on this page in this session (App keeps its id; nothing is written to the document to mark it), else the last highlight with no note, else a new last block. |

Events that fire during the step are buffered, so a `waitFor` after a fast
action still catches its result.

**Typed text.** Typed text (`type`, `note`) is `T()`-marked in the tour and
translated when typed. `{name}` in it is filled from the tour's `vars` (the
first tour's `demoUrl`). The localStorage key `gamma-guide-vars` overrides
them, which is how the browser suite points the demo at an uploaded PDF of its
own.

**While a demo runs.** From the demo's first pause through its last action:
- a shield swallows clicks;
- the card shows ▶ Watch and a thin line of the actions done so far;
- Back and Next are hidden, and arrow and Enter navigation is paused;
- the close button and Esc still leave the tour.

**Skipping and failing.**
- **Skip this demo** stops the actions (their cleanups run) and moves on.
  A step marked `skippable: false` has no Skip: that is the add-a-paper demo,
  which every later step depends on.
- On a step that hands over to the user, Skip stops the demo and stays for the
  try (`skipDemo` in `useGuide.js`).
- After the actions, a step without `advanceOn` advances by itself, and one
  with it hands over to the user. A demo and its try are one step (the first
  tour's highlights).
- A failed action leaves the card up with "couldn't finish" and Skip (an
  anchor that never appeared, an event that timed out). The tour is never
  stuck.

**Placement.** `placement` on a step names the card's preferred side, so it
does not cover what the demo is about to open: the Add step sits to the left
of the button because its popover opens below. While a demo works inside the
step's own anchor (the note demo in the Notes window), the card keeps clear of
that whole anchor, so it covers nothing the demo uses next.

The survey behind these choices is [docs/research/onboarding.md](../research/onboarding.md).

## Drawings and clips

A step or a deck slide may carry a clip above its copy: `media: "<id>"`, a
file `frontend/src/help/clips/<id>.svg`. A tour names a clip by id and never
by path, as it names an anchor.

The clip format, its grammar (shapes, motion, the clock in seconds, labels),
the player's modes and the tools for drawing one are in [help.md](help.md#clips)
"Clips".

Here:

- **Modes.** A tour card plays its clip in `card` mode: twice, then the
  finished picture. A demo step holds the still while the demo acts, so one
  thing moves at a time. The deck uses `loop`.
- **Missing clips.** `guide.test.mjs` fails on a step's `media` or a deck
  slide's with no file.
- **What a clip shows** ([help.md](help.md#what-a-clip-shows)): a step that
  shows a clip with a `shows` row must point at one of the clip's anchors
  and advance on one of its events (`guide.test.mjs`). A failure names the
  clip to redraw.
- **Where clips go.** A clip goes on a tour step or a deck slide only. An
  offer and a tip stay a card of words: they interrupt, so they stay small.

## Anchors: the contract between UI and guide

The one rule that makes the guide survive UI changes: **the guide never
selects by class name, text or DOM position.** It selects by anchor id.

**The attribute.** An anchor is a `data-guide="<id>"` attribute on the element
the guide should point at. Ids are dotted and named by meaning, not by look:
`header.add`, `add.urlInput`, `pdf.textLayer`, `dock.notes`, `notes.table`,
`chat.composer`, `share.link`.

**The registry.** `frontend/src/guide/anchors.js` lists every id with:
- a one-line description;
- the view it lives in: `home`, `page`, `pdf` or `any`. Any other view
  (`chat`, `table`, `presence`, `merge`…) names the situation that brings the
  anchor up;
- for an anchor inside a menu or popover, the `open` path the engine clicks
  first;
- for an anchor in the Settings dialog, its pane (`settings`), which the
  engine opens first;
- `pick`, when the anchor repeats:
  - `"last"` for the newest (the latest chat reply's citation);
  - `"recent"` for the one inside the element the app marks
    `data-guide-recent` (the table the user just made, or the highlight made
    last). `guide/recent.js` keeps the newest highlight from the guide's own
    `highlight.created`, so the PDF page and the note row showing it mark it
    without App telling them;
  - otherwise the first.

An anchor inside inert content (a folded dock window's body) or in a view of
another page (`[data-read-view]`) is never picked.

**What the tests enforce.** `npm test` fails on each of these:
- an attribute in JSX that is not registered;
- a registered id that no element carries;
- a tour or a Show me step referencing an unregistered id.

The scan also reads a conditional `data-guide={cond ? "id" : undefined}`.
A Help topic's `guide:` names a user-guide heading, not an anchor, so the
scan skips `help/topics/`.

**Hidden bar items.** The topbar's buttons and the viewer strip's tools a
person can hide (Settings → Toolbars › Top bar and › Viewer tools,
[settings.md](settings.md#bars-order-and-modes)) are all on their bars while a
guide is up, so a step's `header.*` or `viewer.*` anchor is there. A step
names no position on a bar: the order is the user's.

**Moving and deleting.** Anchors move with the JSX they decorate. When a
control is deleted, delete its registry row, and the tests then name every
step that referenced it. The registry may keep a control nothing points at
yet, as long as an element carries it; Help's Show me steps and tips use many.

**What App passes in.** Anchors are the only thing the guide needs from
App.jsx. No guide code imports App state. App passes what the engine needs
through one `useGuide()` call:

- the **facts** steps and triggers are matched against:
  - the view: `view`, `hasPdf`, `onPage`, `editable`, `phone`, `touch` (a
    touch screen: `touchScreen()`), `notebookView`;
  - availability: `guideAvailable` (no offer over Settings or Help), `guest`,
    `desktop`, `demo`;
  - AI: `aiConfigured` (unknown until `/api/ai/models` answers);
  - the library: `emptyLibrary`, `welcomePage`, `unfiledLibrary`,
    `annotatedPage`, `highlightsToReview`, `unverifiedMeta`;
  - workspaces and sync: `sharedWorkspace`, `clonedWorkspace`;
  - settings and accounts: `enterNewBlock`, `firstRunDone`, `installable`,
    `connectorHere`, `cloudLinkable`, `prefsChanged`.
- the **services** that demos, scenes, runs and their ends call: `openSettings`,
  `closeSettings`, `openHelp`, `openWelcome`, `findEquation`, `prepareNote`,
  `dockZone`, `areaKey` and a Show me step's `open` command;
- `tidy`.

## Tour scripts

A tour is data: one file in `frontend/src/guide/tours/`, registered in
`tours/index.js`. Every string is marked `T()` and translated when shown or
typed ([i18n.md](i18n.md)). `tours/zoteroLink.js`, shortened:

```js
export default {
  id: "zotero-link",
  version: 1,
  setup: true,
  title: T("Zotero link"),
  requires: { guest: false },
  trigger: { event: "import.finished", match: { source: "zotero" } },
  offerAnchor: null,
  offer: { title: T("You imported a Zotero library"), line: T("A Zotero link keeps the two in step instead, both ways.") },
  steps: [
    { id: "zotero-open", anchor: "settings.zoteroLink", placement: "bottom",
      title: T("**Link a Zotero library…**"), body: T("In Settings → Workspaces."),
      advanceOn: { event: "dialog.opened", match: { name: "zotero-link" } } },
    // … connect (optional), Link (media: "zotero-link"), the sync pill (optional)
  ],
};
```

A tip is the same shape with `hint: true`, one step, no `title` or `offer`,
and a `topic`:

```js
export const tables = {
  id: "tables", version: 2, hint: true, topic: "notes",
  requires: { onPage: true, editable: true },
  trigger: { event: "table.created" },
  steps: [{ id: "tables", anchor: "notes.table",
    title: T("Click a cell to type in it; **+** adds a row or column, and the corner selects the whole table.") }],
};
```

### Guide fields

| Field | Meaning |
|---|---|
| `id`, `version` | `version` is an integer. Bump it only when someone who finished the guide should be offered it again; a tip that reuses a tour's id keeps that tour's version. |
| `title` | The tour's name, for Help and the offer. A tip has none. |
| `requires` | Facts that must hold to start or offer it. A value that is an array means one of its values. |
| `trigger`, `offer: {title, line}`, `offerAnchor`, `offerPlacement` | When and how it is offered by itself ("Rules for every offer", above). |
| `hint: true`, `topic` | A tip, and the Help topic its Learn more opens. |
| `setup: true` | A setup guide ("Setup guides"). |
| `welcome: true` with `minutes` | The first `intro` step is the welcome deck, the tour's offer; a run never shows it. |
| `finishCard` | The card the tour ends on (`guide/finish.js`). |
| `vars` | Values for `{name}` in typed text: an object, or a function of the facts. |

### Step fields

| Field | Meaning |
|---|---|
| `id` | The step's id. |
| `anchor` | The control. `null` is a centred card; an anchorless tip sits in the bottom-left corner. |
| `phoneAnchor` | The phone layout's own control for the same thing, as `bodyTouch` words the copy for touch. The server bar's row is in the View menu, whose button a phone (an iPad held upright among them) has not got, so that card points at More there. |
| `title`, `body`, `bodyTouch` | `title` is about six words. `body` is at most one short sentence, only when the title cannot carry it; `bodyTouch` words it for a touch screen. Both take `**bold**`, `*italic*`, `` `code` `` and `{key:…}`. |
| `media` | A clip id (`help/clips/`), drawn above the copy. Not with a `scene`. |
| `scene` | A looping demonstration on the real UI that changes nothing ("Scenes"). |
| `placement` | The card's preferred side (`top`, `bottom`, `left`, `right`), or `inside` to tuck it into the anchor's bottom-right corner (the whole PDF viewer). |
| `requires` | Facts for this step. A step whose facts do not hold is left out of the run when it starts, so two steps can be variants of one another (the first tour's two welcome decks). |
| `advanceOn: {event, match?}` | The user's action that ticks the step (✓ Done, then on). |
| `optional` | Passed over silently when its anchor is not on screen: when the step starts, or when the anchor leaves while it shows. |
| `next` | The primary button's label (Done, Finish). |
| `do: [...]`, `delay`, `skippable: false` | A demo ("Demo steps"). `delay` is the pause before the first action, 900 ms by default. |
| `intro`, `slides`, `next`, `help`, `footnote` | The welcome deck. Each slide is `{media, topic, title, line}`. |

`open` paths live in the registry, not on steps.

### Engine abilities for every step

**Cleanups.** A demo action gets its step's `onCleanup(fn)`: whatever it
leaves (a selection, a drag held down) is taken back when the step ends,
however it ends.

**Revealing by `open` path.** A step whose anchor is registered with
`open: [...]` is revealed by clicking through that path, skipping the parts
already open. Every other step gets App's `tidy` instead, which closes the
topbar popovers.

**The card is inert to the page.**
- It never takes focus: mousedown is prevented, so an editor keeps its caret.
- It never counts as a click outside what it points into: a popover, a menu,
  a comment being written, a review card. The app's outside-press checks
  listen on the document in the capture phase, so the card's pointer and
  mouse down stop at the window's capture phase, ahead of them all
  (`stopCardPress` in GuideOverlay).
- The welcome deck keeps its own press for its swipe.

**Pass-overs never skip two steps.** The engine's own moves (an optional
step's pass-over, the Done acknowledgment) advance only from the step that
scheduled them.

**Optional steps.** An optional first step with nothing to point at does not
stop a tour from starting: the step after it decides.

**A tour with nothing to show** is not offered and does not start: every step
left after `requires` is `optional`, and none of their anchors is on screen
(`firstShownStep` in `triggers.js`).

**Leaving on the last card.** When a run's prerequisites stop holding, the run
ends. If it was on its last step and that step waits for no action, the tour
is recorded as done, since every card was shown.

**Showing hover-only controls.** `data-guide-active` is set on whatever the
guide points at, so a control that only shows on hover also shows then (the
table's + strips, a note's ⋮⋮).

**Section anchors.** `Section guide="…"` in the settings kit groups a
section's header and rows under one anchor.

**Keys in copy** (`guide/keys.js`).
- Titles and bodies render `**bold**`, `*italic*`, `` `code` `` and key tokens.
- `{key:app.quickOpen}` names a command of the catalog
  ([hotkeys.md](hotkeys.md)). It shows the chord that command answers to for
  this account as the settings kit's key caps (`shared/ui/KeyCaps.jsx`); the
  chord may be rebound in Settings → Keyboard, and shows ⌘ only on a Mac.
- An unbound command shows its palette name in quotes.
- `{key:Tab}` names a fixed key.
- Never type a chord into copy.
- App passes the `keybindings` preference to the overlay. The token stays
  literal in the i18n key ([i18n.md](i18n.md)), and a test checks that every
  token names a command or a key.

## The event catalog

The app emits a small number of named events. Tours advance on them, and tours
and tips are offered from them. `frontend/src/guide/events.js` exports
`guideEvents.emit(name, payload)` and the catalog. Each event is emitted at
the one point where the thing happens.

| Event | Emitted by |
|---|---|
| `popover.opened` `{name}` | App, when a topbar popover opens |
| `window.collapsed` `{id, collapsed}`, `window.moved` `{id, side}` | App: a window folded (its title double-clicked or double-tapped) or opened (a press on its folded header), and a window dropped into a dock slot |
| `window.closed` `{id}`, `window.shown` `{id}` | App: a window (`chat`, `notes`, `comments`, `files`, `pdf`) closed with its × on the desktop, and a closed one brought back by the View menu's rows or the palette's Show or hide commands |
| `shellBar.hidden`, `shellBar.shown` | `app/useShellBar.js`: a native app's own server bar hidden by the shell itself (its chevron or its key, not the View menu's row, which the page posts), and the bar back, from either |
| `page.opened` `{id, title}`, `home.opened` | App's page open and `goHome` |
| `tab.opened`, `tab.menu` | App's tab-strip sync, when the open page gets a tab of its own; a tab's right-click menu opening |
| `nav.pushed`, `nav.back` | App's `pushNav` (a link jump recorded where you were) and `goBackNav` (the Back button or Alt+←) |
| `palette.opened` | App, when the Ctrl+P palette opens |
| `commands.opened` | QuickOpen, when the palette is the command palette (Ctrl+Shift+P, or `>` typed) |
| `highlight.created` `{id, kind}` | App's highlight creation path |
| `highlighter.armed` | `pdf/useTextHighlighter.js`: a text highlighter turned on (a strip button, its key, a command) |
| `review.opened` | `pdf/HighlightReview.jsx`'s card, as it comes up for a highlight (hover, a tap, the Document menu's Review) |
| `picture.placed` | `markup/usePictures.js`'s `create`, for a picture placed and selected |
| `note.aiChange` | BlockTree's row, or a deleted note's ghost row (`DeletedRow`), when it draws a suggestion (a person's or an agent's) with ✓ Accept and ✗ Reject; never for one drawn without them, on a page set to Reading |
| `chat.sent` `{pdf}`, `chat.cited`, `chat.changed` | ChatDock's send (`pdf`: the whole file goes with it), and the end of a reply holding a citation (`gammaLinksIn`) or changes (`isChange`) |
| `chat.archived` `{discard}` | ChatDock's New chat, once a conversation with messages was kept in History (or, with Alt+click, thrown away) |
| `citation.shown` | PdfCitationOverlay, once a quote is found and marked |
| `share.created` | App's `createShareLink` (the Share popover's Share button) |
| `ink.stroke` | `ink/useInkStrokes.js`'s `handleInkStroke` |
| `ink.options`, `ink.erased`, `ink.undone` | App, when the armed tool's options row opens; `ink/useInkDocument.js`'s `handleInkEraseAlong` / `handleInkEraseMany`; its `inkUndo` (not redo) |
| `ink.selected` | `ink/useInkSelection.js`'s `handleInkSelect`, when a selection of handwriting comes up |
| `sheet.created` `{id}` | App's three ways to make a sheet of paper: `addSheetAfter` (**+**, Add page, writing low on the last sheet), `insertSheetAt` (`/note` in an empty block) and `createNotebook` |
| `job.started` `{kind}` | the tasks store's `adopt`, the one place both `start()` and `upload()` hand this tab a server job, so every kind counts once ([tasks.md](tasks.md)) |
| `approval.shown` `{tool}` | `chat/ApprovalCard`, while it is up ([ai.md](ai.md) "Asking before a call") |
| `agent.asked` `{kind}` | `chat/ApprovalCard.jsx`'s AskCard, while a computer's agent asks to run a command or to write outside its directory (`command` or `files`) |
| `paper.fetched` | App's `openPdf`, once a paper fetched from an address (a URL, a DOI, an arXiv id) is open; not for a page the library already had |
| `table.created`, `table.edited` | MdTableWrap: the first render of a table made with /table or a paste, and a cell editor's commit. BlockTree notes the block and where in it the table went (`noteTableMade`); the table that renders there takes `data-guide-recent`, so the table anchors (`pick: "recent"`) point at it and not at an older table on the page |
| `conflict.shown` | MergeResolver's versions |
| `ref.search` | BlockTree, when the `[[` search shows results |
| `math.previewed` | MathLivePreview, when it comes up |
| `block.created` | BlockTree: a new note from the new-note Enter, or the + beside a handle |
| `note.lineBreak` | BlockTree: a plain Enter that broke a line in a note with text, where Enter is set to make a new line |
| `slash.opened`, `paste.offered` | SlashMenuPopup (its `event`), when the / menu or the Paste as chooser comes up |
| `mention.opened` | MentionMenuPopup, when the @ menu comes up |
| `object.selected` `{kind}` | MdObject, when a picture, table or diagram in the notes is selected |
| `bibtex.shown` `{folder}` | the Export dialog's bibliography step (its Overleaf link) |
| `dialog.opened` `{name}` | a dialog as it mounts: `zotero-link`, ZoteroLinkDialog |
| `recording.stopped` `{id}`, `recording.played` `{id}` | App: the recorder's `onDone` once a recording is saved, and `playRecording` once its playback starts |
| `search.results` `{pdf, text}`, `search.filtered` `{kind}` | SearchPanel: a query's answers all came (`pdf`: some are text inside a PDF, this one's or the library's; `text`: some are lines of a text file), and a folder or label made a chip (`confirmLabel`) |
| `comment.created` `{reply, agent}` | `comments/useComments.js`'s `add`, once the server stored it (`reply`: in a thread that was there; `agent`: it started an agent's turn, not refused) |
| `comment.agentOffered` | CommentComposer, the first change of a field that shows the Send to tick |
| `track.saved` `{fresh}` | `explorer/TrackDialog.jsx`'s `save`, once the selection's PUT succeeded (`fresh`: a new synced folder's first choice of files) |
| `import.finished` `{source}` | `tasks/useAppJobs.js`'s `onJobFinished`: an import this tab started finished. `source` is the server's name for it, `FORMATS`' `endpoint` in `transfers/importApi.js`, which is the card's id except for Markdown's and Notion's `markdown-zip` and `markdown-file`. The Notability & GoodNotes card's import, `note-apps`, sends one per app it brought notes of instead, its job's `apps`: `notability`, `goodnotes` |
| `page.fileReplaced` `{id}` | App's remote op apply, when the open page's PDF changed from one file to another elsewhere (a file pushed from disk, another tab) |
| `zotero.connected` | ZoteroAccountRow's `connected`, and ZoteroLinkDialog whenever it shows the account connected |
| `zotero.linked` `{workspace}` | SettingsMirrors' `submitLink`, before the app switches to the linked workspace |
| `mcp.connected` | IntegrationSettings' `refresh`, when the list holds a connection the last read did not |
| `block.indented` | catalogued, not emitted |

A test asserts that every `advanceOn`, trigger, `doneOn` and `answeredBy` name
is in the catalog. Emitting a name outside it logs a warning and does nothing.

Events are the seam that keeps tours and tips out of App.jsx. Instrumenting a
new event is one line at the point where the thing happens, and every later
guide and Show me can use it.

## The engine

`frontend/src/guide/useGuide.js` holds the state. `GuideOverlay.jsx`, a lazy
surface mounted in App, renders what it says.

**State.**
- There is at most one of: a run (`{tour, steps, index, done, finishing,
  transient?}`: the steps left after `requires`, the current one, the Done
  moment, the finish card, and whether it is a Show me), or an offer
  (`{tour}`).
- A synchronous `activity` ref reserves the one surface, so an offer never
  lands on a starting tour.
- Progress is written as the run goes (Storage, below); a transient run
  writes none.

**Finding the anchor.**
- `anchorElement(id)` in the registry finds it. It is measured before the
  step is painted and again on every DOM mutation, resize and scroll, plus a
  250 ms retry while it mounts. Each measurement lands in the frame it is
  seen in, because a box measured after the paint would show the new step's
  card for a frame beside the last step's anchor
  ([ui-design.md](ui-design.md#menus-and-popups-open-in-place)).
- An anchor that has not appeared after 3 s skips the step or withdraws the
  offer. The overlay logs `guide: anchor "…" not found`, except for an
  `optional` step, which passes silently.
- An anchor that was found and then went holds the step instead (Spotlight,
  below).
- A demo action waits up to 4 s for its anchor, then shows "couldn't
  finish".

**Spotlight.**
- A pulsing accent ring around the anchor, padded 6 px, over a soft halo of
  the accent (one fixed SVG, `.guideMarks`).
- Nothing around it is dimmed or blocked: the user acts on the real control,
  and the rest of the app stays theirs. Only a centred step (no anchor) has a
  dimmed sheet, which takes the clicks.
- While a demo acts, a shield swallows every click.
- The anchor is scrolled into view (`nearest`) when the step opens. It is
  measured again on a DOM change outside the guide's own root (a scene's
  shapes and the demo pointer never count), a scroll, a resize, the end of a
  CSS transition or animation, and every 250 ms.
- An anchor that is still laid out but covered counts as out of sight, so
  the ring never marks what cannot be seen: the step holds, its card waiting
  in the corner until the anchor is in sight again. Covered means a dialog,
  its backdrop, a menu or a popover over it at its centre and towards each
  corner (`covered` in GuideOverlay).

**Card** (`place.js`).
- 320 px wide, with the popover look (the same tokens as the account menu,
  [ui-design.md](ui-design.md)).
- It goes on the step's `placement` when that fits, else below, above, right,
  then left. Each side is judged clear of the spotlight and of its `avoid` box
  (the anchor's surface, or the demo's step anchor).
- It is clamped to the viewport, with a beak on the edge that faces the
  anchor.
- At 640 px and narrower it is a bottom sheet, above the phone layout's tab
  bar.
- It is `role="dialog"` with `aria-live="polite"`. It never takes focus:
  mousedown is prevented, so an editor keeps its caret.

**Keys.**
- Esc leaves the tour, or dismisses an offer.
- → and Enter advance and ← goes back, never inside a text field.
- A demo swallows them while it acts, and its own synthetic keys are ignored.

**No dependency.** The positioner is `place.js`, about sixty lines.

## Starting and replaying

Help is the one place to start a guide again:
- **Start here**, or the Getting started topic's **Take the tour**, starts
  the first tour;
- the Zotero and Assistants topics' **Set it up** starts a setup guide;
- every topic's **Show me** runs its spotlight;
- the empty library's **Take the 2-minute tour** also starts the first tour.

`guide.start` closes Settings first, as a Show me does, unless the step
the run opens on is in a Settings pane ([help.md](help.md#starting-it)).

Tips come by themselves, once each, unless Show tips is off.

The share view shows none of it (`useGuide`'s `enabled` is false there), and
no URL starts a guide.

## Storage

**Two copies of progress.**
- Each guide has one localStorage key per account,
  `gamma-guide:<account>:<tourId>`, holding `{state, step?, version}`. The
  state is `offered`, `running` (with the step), `dismissed` (with the step
  it was left on) or `done`.
- The account keeps a copy without the step: the `tourProgress` preference,
  tour id → `{state, version}`. It travels in the profile to the account's
  other browsers and, through Gamma Cloud, to its other servers
  ([settings.md](settings.md)).

**Reads and writes.**
- A read takes the newer of the two records: the higher version, and of one
  version a `done`. So a guide seen anywhere is not offered again.
- A write goes to both.
- A guide whose stored `version` is its current one is not offered again. A
  tip that reuses a deleted tour's id at that tour's version is therefore
  silent for whoever was offered the tour.
- A tour write is not a setting change for the Cloud hint's `prefsChanged`.

**Seeding.** Before the profile has loaded there is no copy. Once it has,
`seed` copies up what only this browser knows (progress from before the copy
existed, or written before the load), and again whenever a sync replaces the
copy.

**Deleted guides.** `normalizeTourProgress` keeps any id whose record is
well formed, so a deleted tour's record stays as it was stored and nothing
rewrites it.

**Other cases.**
- On a demo server the same keys live in sessionStorage (`guideStorage(demo)`)
  and nothing is synced.
- When storage is unavailable, a memory copy keeps the offers for the page
  load.
- Guests and signed-out visitors have no profile, so their progress stays in
  the browser.
- `gamma-guide-vars` overrides a tour's `vars` (the browser suite points the
  first tour's demo at its own PDF).

Whether tips come at all is the account's `suggestTours` preference (Show
tips), synced with the profile ([settings.md](settings.md)).

## The welcome page and its sample PDF

**The content.**
- It is `backend/gamma/onboarding/welcome.md`, a normal markdown outline. Its
  front matter holds `title`, the page's, and `document`, the PDF's.
- It is parsed at seed time with the importer's `md_to_blocks`, so the
  welcome page supports what the importer supports (callouts, math, images,
  tables). Editing the copy means editing markdown.
- It is English only; there is no welcome.md per language.

**The PDF.**
- The page carries a PDF so that "select text to highlight" has a target.
- The PDF is **rendered from the same markdown by the notes-as-PDF writer**
  (`pdf_document.render_document`, [import_export.md](import_export.md)). The
  writer is deterministic, so it runs once per process (`seed.welcome_pdf`).
  There is no binary asset in the repo and no licence question, the PDF is
  always in step with the text, and it shows off the export feature.
- The PDF goes through the content-hash store like any upload, with
  `store_file`, not `store_pdf`: the latter's background manifest walk could
  still hold `data.db` open when a guest who just arrived logs out.
  `/api/pdf-info` makes the manifest on first open.
- If the storage limits refuse the PDF, the page is left without one.

**The practice passage.** The page's last section has a sentence to highlight
and a plain-text formula line to Ctrl+drag a box around: the two gestures the
first tour demonstrates on its own paper. The page's own `meta` record
(`source: manual`) and `ppt_cite` mean that opening it looks nothing up and
asks no AI for a citation.

**Who gets it.**
- `seed.seed_welcome(ws, actor=, guest=)` seeds it into a workspace with no
  pages yet.
- Every path that creates an account asks for it through
  `workspaces.ensure_personal(..., welcome=True)`: `seed.create_account` (the
  admin API, `manage.py create-user`), `seed.create_cloud_account`,
  `seed.ensure_admin_seed` and `guests.new_guest`.
- `workspaces.create` seeds once the workspace's rows exist.
- These start empty: an existing workspace, a further personal workspace, a
  shared one and an offline copy.
- `manage.py setup` seeds nothing, except a guest workspace whose files it
  recreates.
- A share host seeds nothing either: its workspaces hold published pages
  only, each counted against the plan's cap ([cloud_accounts.md](cloud_accounts.md)).
- A guest's page ends with a callout naming the lifetime. A
  `GAMMA_GUEST_SEED` zip replaces the whole workspace ([guests.md](guests.md)).

**Its properties and order.**
- The page has `properties.seeded: "welcome"`, so the library can tell a
  fresh library (no pages but seeded ones) from a used one. Deleting the page
  is fine.
- The notes go in as one op batch after `blocks_store.create_page` made the
  page: `apply_ops` + `after_commit`, what `commit_ops` does, on a connection
  closed right there ([collab.md](collab.md)).
- The page is made after the Sketchbook (below) and placed before it, so it
  leads the library both in the default order (the newest change first) and
  in the manual one.

## The Sketchbook

The Sketchbook is a notebook ([notebooks.md](notebooks.md)) seeded beside the
Welcome page. Its hand-drawn steps show what to try with the pen and where its
controls are, so the handwriting tools have a page to be tried on from the
first minute.

It is not a tour: nothing points at the live controls or waits for the user.
The user writes over it, erases and lassos its drawings with the real tools,
and deletes it like any page. Help's Handwriting topic offers it as **Try it
in the Sketchbook**.

**What it holds.**
- Four A4 sheets, titled in the notes "Hi there", "Oops? No problem", "Make it
  yours" and "Keep going". Each is on a paper of its own (cream dots, ruled,
  grid, cream dots), so the paper menu has something to show.
- Eleven numbered steps:
  1. pick up the pen, and write your name on a dotted line;
  2. the five pen styles, a lane each;
  3. the highlighter, over hand-lettered words;
  4. the eraser, on a scribble;
  5. the lasso, carrying a star into a box;
  6. undo;
  7. draw and hold: a shaky circle and a neat one;
  8. the Text tool;
  9. the paper;
  10. replay;
  11. the two views, and new pages and notebooks.

  "Have fun!" rounds it off.

**Where to press.** Each step that has a control draws it as the app shows it,
at about the size the notes view shows it (`K` points to a CSS pixel), and
circles the one to press in red, with a lettered label.
- The controls drawn are:
  - the markup strip (`_strip`): its pens and highlighters over their colour
    bars, with the armed pen's Style row under it for the styles;
  - the notebook view's column of controls (`_column`);
  - a page among the notes with its own buttons (`_page_in_notes`);
  - the Notebook button beside a page's title (`_title_row`);
  - the top bar's + with the Add menu (`_add_menu`).
- The icons are the app's. `ICONS` copies the markup of each one from
  `frontend/src/shared/ui/Icons.jsx`, and `test_sketchbook.py` fails when an
  icon there changes. Moving a control means moving its drawing here too (the
  strip's order is `STRIP`).
- Words a control shows ("Style", "Pen", "Notebook", "New notebook") are small
  text boxes. The rest of a menu or row is grey bars.

**How it is made.** `gamma/sketchbook.py` draws it as code; there is no asset
in the repo.
- Each line is SVG path data (`M L H V C S Q A Z`, as the icons use it),
  sampled every 2 pt as drawn (`flatten`, given the step in the drawing's own
  units when it is scaled).
- The headings are a single-line capital alphabet of the same path data
  (`GLYPHS`), each letter a little turned and lifted.
- The controls are Ballpoint lines. Their pressed grounds are one opaque
  zigzag each, drawn before what stands on them.
- A drawing made of corners (a star, an arrowhead, a ground's zigzag) is also
  sampled along its sides (`_along`), never handed over as bare corners. The
  screen's outline trails each long step and would cut across the corners at
  both of its ends.
- The step texts are text boxes, measured with `text_box.measure`.

**The strokes are ordinary.**
- A pen line presses in and lifts off (`p`), with the plain Pen's
  `w = 1 + (p − 0.5)` from the brush table ([handwriting.md](handwriting.md)
  "The brush table"), so a restyle bakes the same widths again.
- The controls and the dotted and dashed lines are Ballpoint (`monoline`,
  `pen: false`).
- The swashes under the titles and the stars' colour are highlighters at 0.6.
- Every stroke has `t0` and `t`. The sheets are timed one after another along
  an afternoon in 2026, so a sheet's replay draws it again, and no recording
  ever covers it.

**Blocks.**
- Each sheet is a sheet block (titled, with its paper, folded) holding one ink
  group and then its text boxes. The ink group is a `canvas` file;
  `ink.group_files` numbers its strokes, 70 to 150 KB each.
- A first stroke of the user's starts a group of its own, as on any page, so
  the guide's file stays as it was.

**Seeding.**
- `seed._seed_sketchbook` stores the four files through `storage.store_file`
  and writes the page (`properties.seeded: "sketchbook"`) and its sheets as
  one op batch.
- It runs inside `seed_welcome`, so every path that seeds the Welcome page
  seeds it too, guests included.
- The drawing is deterministic and made once per process
  (`sketchbook.sheets`), so every workspace stores the same files.
- If the storage limits refuse a file, or a drawing fails, the account gets
  the Welcome page alone.
- It is English only, like welcome.md.

## Empty states

The chat with no AI provider gets no tip: its empty state is the setup card,
with a tile per service and one per agent found on a computer.

Empty states in the library and the notes column stay where they are. Tips
point at controls; empty states explain areas.

A library with no pages of the user's own shows "Start your library"
(`home.empty`, [home_library.md](home_library.md)), whose tour link starts the
first tour. App works out that fresh-library state once (`isFreshLibrary`
over the loaded listing), for both that card and the `emptyLibrary` fact.

## Files

```
frontend/src/guide/
  anchors.js        registry: id → {description, view, open?, pick?, surface?, settings?}; anchorElement
  events.js         guideEvents bus + the catalog
  triggers.js       when a guide is offered or can start; per-account progress; a setup guide's ticks
  keys.js           {key:…} in copy: a command's chord for this account
  copy.jsx          renderInline / renderBody: the copy's **bold**, `code` and {key:…}, shared with Help
  finish.js         a tour's finish card: what the run made
  place.js          where a card goes beside its spotlight
  useGuide.js       state machine, offers, runs and Show me, reveal, demo actions
  scene.js          a step's scene: its primitives, MOTION (the guide's timing) and the player
  previewHighlight.js, previewArea.js, typeDemoNote.js   the demos that drag or type
  recent.js         the highlight made last, for anchors that pick "recent"
  GuideOverlay.jsx  spotlight + scene layer + card + bottom sheet, offer, tip, deck and finish cards
  guide.css
  tours/index.js    the registry, in priority order
  tours/firstRun.js the first tour and its welcome deck
  tours/zoteroLink.js, tours/assistants.js   the setup guides
  tours/hints.js    the tips
frontend/src/help/clips/*.svg          the clips tour steps and the deck play (help.md "Clips")
frontend/src/help/clipShows.js         what a clip of a control depicts
backend/gamma/onboarding/welcome.md   the seeded page (and the sample PDF's source)
backend/gamma/sketchbook.py           the Sketchbook's sheets, drawn as code
backend/gamma/seed.py                 seed_welcome: parses it, renders the PDF, one op batch; the Sketchbook
backend/tests/test_welcome.py         who gets them, the PDF, the op batches, the order, the fallbacks
backend/tests/test_sketchbook.py      the drawing: paths, glyphs, the files, widths, times, text boxes
frontend/tests/guide.test.mjs         the engine and the tours: schema, anchors, events, triggers, progress, scenes, placement
frontend/tests/guideTips.test.mjs     the tips: one card, one sentence, a topic, catalogued moments, kept versions
frontend/tests/e2e/scenarios/guide.mjs            the first tour end to end and its welcome deck, home anchors present
frontend/tests/e2e/scenarios/triggeredGuide.mjs   offers and tips after their moments, a setup guide, Show tips off
frontend/tests/e2e/scenarios/auth.mjs             demo mode: the guest lands and gets the first-run offer (sessionStorage)
frontend/tests/e2e/scenarios/ipad.mjs             the server bar hint: the shell's own hide points at View,
                                                  at More upright, and the menu answers the card
frontend/tests/e2e/scenarios/localAgents.mjs      the Send to hint while a comment that can ask Codex is written
frontend/tests/e2e/scenarios/chatNavigation.mjs   the AI change hint on the first edit drawn in a note
frontend/tests/e2e/scenarios/help.mjs             Help, its topics and Show me (help.md)
```

## Validation

**`npm test`, in `guide.test.mjs`.**
- **References.**
  - Every step's `anchor`, `phoneAnchor` and offer anchor is in the registry.
  - Every step's `media` and every deck slide's clip is a file of
    `help/clips/`.
  - A step showing a clip points at what the clip shows.
  - Every registered anchor is carried by an element, and every `data-guide`
    in the source is registered.
  - Every `advanceOn`, trigger, `doneOn` and finish-card event is in the
    catalog.
  - Ids are unique, and `version` is an integer.
- **The tours.**
  - The tours are the first tour and the two setup guides, listed first.
  - The first tour is offered on a demo server's library or an empty one, and
    stays startable everywhere.
  - Its deck is five slides with the Welcome page and Help on the last.
  - Its five steps keep their demos and ticks.
  - Its finish card lists only what the run made.
- **Triggers.** The trigger rules behave: event, `count`, `doneOn`,
  `answeredBy`, state, the trigger's `requires`, `anyOf` and version.
- **Progress.**
  - Progress survives a reload, separates accounts, tolerates broken storage
    and stays in sessionStorage on a demo server.
  - The account's synced copy is read, written without the step and seeded
    from the browser.
  - A first tour done elsewhere is not offered to a new library.
  - A deleted tour's stored record is kept.
- **Setup guides.** A setup guide ticks from its events and resumes at the
  first step not done.
- **Steps.** A step's `requires` picks the run's steps (on a made-up tour and
  the first tour's two decks).
- **Hints.** The math, slash-menu, mention and other hints, the Connector
  and Cloud hints, the Back hint and the server bar hint come at their
  moment and retire or are answered as they say (their shape is
  `guideTips.test.mjs`'s).
- **Copy and layout.**
  - Every `{key:…}` names a command or a key.
  - Offer copy is catalogued.
  - A repeated anchor picks as its `pick` says.
  - A card keeps clear of a box it must avoid.
  - Every scene of a tour or a Show me step is a known kind on registered
    anchors, and the checker itself fails on a slip.
  - A surface is a registered anchor opened by the same path as the anchors in
    it.

**`npm test`, in `guideTips.test.mjs`.**
- Every tip is one card of one sentence, with no scene or clip: at most 120
  characters, and 110 for the tips at the old tours' moments.
- It is offered by catalogued events or facts, and its `topic` is a Help topic.
- The tips at the old tours' moments keep each tour's id and version.
- The tips come at the tours' moments: the third highlight before the sixth,
  a table made and not one merely shown, notes only with a mouse, the review
  retired by its card, the workspace and the recording answered by their
  moves, no tasks tip on the phone, and a synced folder's first choice only.

**`guide.mjs` (e2e).**
- Every `home` anchor without an `open` path is present once.
- The first tour runs end to end from Help: it opens on the add demo, then
  both highlights with their demos and the light hand-over, the note and
  label demo, Home, and the finish card's items and tiles.
- Skip on a highlight demo stays for the try, and the tour replays on the
  paper already open.
- Without the vars override, its demo opens the library's own copy of the
  arXiv paper, with no resolver call and no second page.
- A new account's empty library is offered the deck once.

**`triggeredGuide.mjs` (e2e).**
- Each tip and hint is offered after its moment, without dimming the app, and
  keeps an editor's caret.
- A tip settled in one browser is not offered in the account's other
  browsers.
- A setup guide opens Settings at its pane, lists its steps, resumes after a
  reload and ticks from its event.
- Nothing is offered twice, or at all once Show tips is off.
- Each case clears the account's synced progress first. The guides offered on
  everyday moves are settled for every case but the one about them
  (`EVERYDAY`, `offers`).

**Backend** (`test_welcome.py`, `test_guests.py`).
- A new account's workspace holds the welcome page with its PDF, its `seeded`
  property and one op batch.
- Then come the Sketchbook's sheets, with their drawings and text boxes.
- The Welcome page is first in every order.
- A guest's page names the lifetime.
- Existing, shared and non-empty workspaces are never seeded.
- A refused file, a broken drawing or a missing welcome.md never fails the
  account.

**Backend** (`test_sketchbook.py`).
- The path sampler (arcs too) and the glyphs.
- The icons are the same as Icons.jsx's.
- The same files every time, with one group per sheet drawn on it.
- The Pen's widths.
- Strokes are timed in drawing order, in the past.
- Text boxes sit apart on their sheet.

**Browser** (`notebooks.mjs`, the `sketchbook:` step). The Sketchbook's pages
draw in the notes view with their text boxes, a page's replay plays and
stops, and a line of the user's own makes a second group.

## Rules

- **A new control worth teaching:** add `data-guide`, register it, and point
  its Help topic's Show me at it. Never point a step at a class.
- **A moment worth a word:** emit an event where it happens (one line,
  catalogued), and write a tip with a `trigger` and a `topic` in
  `hints.js`. Add its sentence
  to the catalog.
- **More than a sentence:** a Help topic ([help.md](help.md)), not a new
  tour. A tour is for what has to be done in order, on the real thing, with
  the guide watching (the first paper), or set up across places (the setup
  guides).
- **A gesture worth showing on a tour step:** a clip in `help/clips/` with its
  `shows` row, named from the step's `media`; the step then has no scene.
  Elsewhere, a `scene` from the primitives above, on registered anchors. Add
  a primitive to `guide/scene.js` only when no combination shows it.
- **Copy:**
  - A title of about six words, and a body only when needed.
  - A tip is one sentence.
  - Never write a sentence that narrates what the scene or the demo shows.
  - Use the words a newcomer would use ("find", "group", "move") rather than
    the model's ("file", "nest", "refine").
- **Examples in copy** are general, ones any user recognizes: a method, an
  author, a topic, a project. Never use one field's terms ("PDH locking",
  "quantum computing", "gm1") or a real person's name, because the guide
  speaks to everyone who uses Gamma. The user guide and the README may use
  concrete research examples.
- **Renaming or removing a control:** update the registry row, and the tests
  name the affected steps.
- **Copy changes:** edit the guide's file or `welcome.md`. Bump `version`
  only when someone who saw it should see it again. A deleted guide's id is
  not reused at a lower version.
- Keep this doc, [help.md](help.md) and [settings.md](settings.md) (the
  `suggestTours` preference, Show tips) in step.

## Not built

**A Getting-started checklist.** It would be a few first tasks (add a paper,
highlight, write a note, search, share), ticked from the event bus whether or
not a tour ran, each with a way into its Help topic. Help's Start here row
stands in for it. `block.indented` is catalogued for it and emitted nowhere.

A setup guide's card lists that one guide's steps, ticked the same way
("Setup guides"). There is still no list of everything across guides.
