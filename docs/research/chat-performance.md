# A long chat slowing the paper view (issue #194)

December 2026. The report: one paper lagged when switched to from another
tab, when its PDF or its notes scrolled, while typing a note and while
moving a block. The reporter found that the page's AI chat was long, and
that a new chat made the lag go. This note keeps what a long conversation
cost, where it went, the techniques tried, and what is still open. The
mechanics as built are in [dev/ai.md](../dev/ai.md#a-long-conversation).

## How it was measured

The reporter's export (a 261-page scanned book, 72 notes, and a
conversation of 76 messages: 51,000 characters of replies with 629 KaTeX
formulas, 59 tool steps and 22 pictures) was imported into a throwaway
server and driven in headless Chromium at 1600 × 1000, with the PDF, the
notes and the chat windows side by side as in the report. Each condition
(the long chat; the same page with an empty chat) ran the same actions:
43 keystrokes into a note, 30 wheel steps over the PDF, 20 over the notes,
a scroll of the chat to its top and back, and two switches from another
tab back to the page. The drive read Chrome's own counters around each
action: `Performance.getMetrics` (script, style, layout, task), each key's
Event Timing duration (input to the next paint), long animation frames,
the frame gaps a `requestAnimationFrame` loop saw, a trace's time per
rendering stage, and a CPU profile on an unminified build. The drive was a
one-off script, not checked in. Its numbers are one machine's (a Ryzen 9
9950X3D), so they compare conditions rather than set a budget.

## What the long chat cost

| | long chat | empty chat |
|---|--:|--:|
| elements in the page / in the chat | 54,016 / 44,229 | 9,789 / 2 |
| typing: key p50 / p95 | 56 / 72 ms | 24 / 32 ms |
| typing: script over 43 keys | 940 ms | 381 ms |
| PDF scroll: frames over 33 ms | 9 | 1 |
| notes scroll: frames over 33 ms | 16 | 0 |
| PDF scroll: main-thread task time | 2,406 ms | 1,235 ms |
| switch: page back / worst frame | 1.4–1.6 s / 1.2–1.4 s | 0.4 s / 0.3 s |

## Where it went

1. **The DOM's size, through hit testing and paint.** In the PDF-scroll
   window the trace spent 913 ms hit testing against 154 with an empty
   chat, 283 ms painting against 69, 291 ms layerizing against 164, and
   78 ms in pre-paint against 10. KaTeX positions much of what it draws
   with `position: relative`, and every positioned box is a paint layer.
   Nothing in the chat made a stacking context, so as far as the trace
   showed, every wheel step and mouse move over the PDF walked the chat's
   layers. The chat was idle meanwhile: an idle three seconds cost the
   same with either chat.
2. **Every App render drew every row again.** ChatDock is not memoized
   (App hands it inline handlers), and neither were its rows. A row's
   buttons got new handlers on every render (`commitHostUpdate` and
   `updateProperties`, 73 ms over the keys), and each reply's token line
   formatted its numbers again (`usageDetail`, 51 ms). The Markdown was
   memoized already, so KaTeX itself did not run per key.
3. **React walked the chat's whole tree on every key.** App's
   `GammaNavContext` value depends on the notes' `blocks`, and its
   `ThreadPlaceContext` value on `treeById`, so both change with every
   keystroke. When a provider's value changes, React looks for its
   consumers through every fiber below a memoized subtree that bails out
   (`propagateParentContextChanges`): 177 ms over 43 keys with the long
   chat, against 36 with an empty one. A memo on the rows does not stop
   the walk; only fewer fibers do.
4. **A whole-document query per key.** App's key handler asks
   `liveAppCommands` → `topDialog`, a `querySelectorAll` over the document
   (51 ms over 43 keys), slower with every element the chat adds.
5. **A switch built the whole conversation again.** The rows are keyed by
   their bucket, so coming back to the page mounts every row: Markdown and
   KaTeX took 410 ms (KaTeX's HTML string parsed back into a tree,
   `fromHtmlIsomorphic`, 130 of it). The style and layout of 44,000 new
   elements took 600 ms more. The tab strip's layout effect reading
   `offsetLeft` forced that inside the commit, so it is one frame.

## What was tried

- **`content-visibility: auto` on each row**, with `contain-intrinsic-size:
  auto 160px`. The scrolls came close to the empty chat's (frames over
  33 ms: 9 → 1 over the PDF, 16 → 3 over the notes). The switch stayed
  above a second, because the rows still mounted, and the context walk and
  the query stayed with the DOM. It also broke the chat's opening: a row
  never yet rendered stands at its intrinsic-size guess while skipped, so
  the scroll to the end was worked out on wrong heights, and the chat
  opened 3,992 px short of its end. It was dropped once windowing was in,
  which leaves only a few rows mounted to skip.
- **Memoized rows with stable handlers.** Script over the keys went from
  940 to 652 ms. What was left was the context walk (point 3) and the
  query (point 4).
- **Windowing, the PDF viewer's technique.** The PDF viewer keeps every
  page's box at its size and mounts a page's canvas and text layer only
  within its render window (`useWithin`, [dev/pdf_loading.md](../dev/pdf_loading.md)).
  The transcript does the same with its rows. This brought typing and both
  scrolls close to the empty chat's numbers, and more than halved the
  switch.
- **Hysteresis and a parse cache.** With one margin, rows near its edge
  mounted and unmounted as the reader scrolled back and forth. Two margins
  (drawn within one view, let go beyond three) and a cache of
  react-markdown's output by text cut what a row drawn again costs.
- **The opening.** The first build drew the last six rows, while one or
  two of this conversation's replies (about 2,700 px each) already fill
  the view twice. It now draws two and doubles until they fill it. Between
  those passes React flushed the dock's scroll to the end, so rows drawn
  after it pushed the end 188 px down. The browser's scroll anchoring
  could not help: a stand-in changing its own `height` is one of its
  suppression triggers. The transcript now asks the dock to keep the end
  before each paint.
- **Without scroll anchoring.** Safari 26 and older have none, so a row
  drawn above the view moved what was shown by the difference (the drive,
  in Chromium with anchoring turned off: the view slid from one row to the
  next). There the transcript moves the view itself, by what a row wholly
  above it grew.

## What the cross review found

The finished change was read by GPT-6 Astra (through the Codex CLI,
read-only) and by six fresh reviewers, one lens each, with a skeptic per
finding asked to refute it against the code. Of 51 findings, 35 survived.
After merging the duplicates, these changed the code:

- Rows were keyed by their bucket, so an entry opened from History in the
  same bucket kept the previous conversation's stand-ins, and its end
  opened blank. Rows are now keyed by the conversation.
- A stable handler always called the latest one, so an Undo that ended
  after a bucket switch looked for its reply in the new bucket. The
  wrappers are now made again for each conversation.
- A row let go lost what its cards held (a list ticked in Save to
  library), and a selection extended over rows let go copied only the
  drawn ones. A row holding the focus now stays, and a selection draws the
  rows it covers. Rows held for a selection were never let go after it
  cleared; they are now observed again when it moves on.
- Find scrolled to a stand-in before its row was drawn. Without anchoring,
  the correction stopped Find's smooth scroll, and it corrected a second
  time at the end, where the browser's clamp had already done it.
- A computer agent's conversation was built again on every poll, so no
  memoized row was spared; its unchanged messages now keep their identity.

Declined: the claim that an IntersectionObserver resolves a percentage
margin against the root's width on every side. Chromium gave a 300 × 900
root with `100% 0px` a box 2,700 px tall. Also declined: a picture loading
late in a row above the view on Safari 26, which the old transcript's lazy
pictures did as well.

## Measured as built

Both builds back to back on the same machine, after the cross review's
fixes, each condition twice: the ranges are the two runs, and the empty
chat's are both builds' (its differences between them went either way
from one run to the next). An earlier run of the build before the fixes
had the old transcript's chat scroll at 68–85 frames over 33 ms, so its
rows compare within a run, not across them.

| | before | as built | empty chat |
|---|--:|--:|--:|
| chat elements after opening | 44,229 | 6,067 | 2 |
| typing: key p50 / p95 | 48 / 56–72 ms | 32 / 40 ms | 24–32 / 32–40 ms |
| typing: script over 43 keys | 682–736 ms | 390–430 ms | 321–382 ms |
| PDF scroll: frames over 33 ms | 3–6 | 0–3 | 0–1 |
| PDF scroll: main-thread task time | 1,965–2,013 ms | 1,441–1,474 ms | 1,109–1,267 ms |
| notes scroll: frames over 33 ms | 9–10 | 1–5 | 0–1 |
| switch: page back | 1,155–1,402 ms | 496–590 ms | 310–444 ms |
| switch: worst frame | 983–1,200 ms | 383–467 ms | 217–350 ms |
| chat scroll: frames over 33 / over 50 ms | 36–41 / 1–2 | 42–49 / 9 | |
| chat scroll: worst frame / task time | 83–100 / 7,586–8,034 ms | 150–183 / 7,237–7,446 ms | |

## Left open

- **Scrolling the chat itself into old, math-heavy replies.** A reply drawn
  for the first time pays its parse, style and layout (50–130 ms for a
  2,700 px reply with about 80 formulas), in a transition since the cross
  review. On the same scroll the windowed transcript has a few more frames
  over 33 ms than the old one, and 9 over 50 ms against 1–2 (the table
  above), with less main-thread time in all. The scroll itself runs on the
  compositor (the wheel listeners are passive) and rows are drawn a view
  ahead, so what the counter sees may not show. KaTeX writes both HTML and
  MathML, which doubles the DOM; the MathML stays, because the copy handler
  reads its TeX annotation and screen readers read it.
- **App's contexts change on every keystroke.** `gammaNav` depends on
  `blocks` and `placeOf` on `treeById`, so every bailed-out subtree under
  them is walked per key: the notes' tree and the PDF's too. Making them
  stable would need their consumers (citation pills, a thread's place) to
  read the current pages another way, as the link cards' getters do
  (`useLinkCardValue`).
- **`topDialog`'s query per key**, which still grows with the page's DOM.
- **The row-height guess.** A row never drawn stands at 120 px, so the
  scrollbar's thumb moves as old rows are first drawn. On Safari 26 and
  older, a picture that loads after its row was drawn above the view still
  moves what is shown, as it did before the change.
