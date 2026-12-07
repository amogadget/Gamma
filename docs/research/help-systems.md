# In-app help: how others do it

Survey done November 2026 before building Gamma's Help panel, which
replaced most of the tours. It builds on [onboarding.md](onboarding.md)
(tours, checklists, selectors that rot) and does not repeat it. The
mechanics as built are in [dev/help.md](../dev/help.md). Findings only.

## Why

By November Gamma had about thirty tours. Each new feature got one, and the account
menu's Tours list kept growing. The questions were:

- Where do other products put help, and how is it reached from where the
  user is?
- How does a small animated explanation behave on hover, on focus, on
  touch and under reduced motion?
- Can one set of animations serve the app, the user guide on GitHub and
  gammapdf.com?

The sources were found through search; no page was fetched and read in
full. Items marked *(secondary)* rest on third-party write-ups or forum
posts and should be checked before they are cited as fact.

## Patterns

| Pattern | Who | Sources |
|---|---|---|
| One "?" in a fixed corner opens help, shortcuts and what's new. Figma's covers canvas controls, and users complain. | Figma, Notion, Miro, Canva (bottom right); Slack (top right) | [Figma shortcuts](https://help.figma.com/hc/en-us/articles/360040328653-Use-Figma-products-with-a-keyboard), [Figma forum](https://forum.figma.com/suggest-a-feature-11/move-the-hehlp-and-resources-near-new-tools-panel-on-web-browser-1198) *(secondary)*, [Notion](https://www.notion.com/help/keyboard-shortcuts), [Miro](https://help.miro.com/hc/en-us/articles/360017731033-Shortcuts-and-hotkeys), [Canva](https://www.canva.com/help/ai-powered-assistant/), [Slack](https://slack.com/help/articles/360059928654-How-to-use-Slack--your-quick-start-guide) |
| A key from anywhere opens a searchable help centre: articles, matching settings, matching shortcuts, the changelog and contact. | Linear | [Linear 2021](https://linear.app/changelog/2021-03-25-keyboard-shortcuts-help), [Linear 2022](https://linear.app/changelog/2022-03-15-new-desktop-app) |
| Help search finds the control itself: it points at the menu item, or runs the command. | macOS Help menu, Google Docs Tool finder | [Apple](https://support.apple.com/guide/mac-help/get-help-on-your-mac-hlpvw003/mac), [Google Docs](https://support.google.com/docs/answer/13466905) |
| A shortcuts panel you keep working beside; it marks the shortcuts already used. | Figma; Linear's list is searchable | [Figma shortcuts](https://help.figma.com/hc/en-us/articles/360040328653-Use-Figma-products-with-a-keyboard) |
| A round "?" opens the topic for the current context, by anchor. At most one per window. | Apple HIG | [Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons), [Offering help](https://developer.apple.com/design/human-interface-guidelines/offering-help), [openHelpAnchor](https://developer.apple.com/documentation/appkit/nshelpmanager/openhelpanchor(_:inbook:)) |
| Tips and the user guide in one app with a search; rules decide when a tip shows and when it stops because the action was done. | Apple Tips (replaced Help Viewer in macOS Sequoia), TipKit | [TipKit](https://developer.apple.com/documentation/tipkit), [Eclectic Light](https://eclecticlight.co/2025/01/18/a-brief-history-of-help/) *(secondary)*, [Wikipedia](https://en.wikipedia.org/wiki/MacOS_Sequoia) *(secondary)* |
| Tooltips that play a video of the tool after a delay. They drew steady complaints, and Adobe added a preference to turn them off. | Photoshop | [Adobe](https://helpx.adobe.com/photoshop/desktop/get-started/set-up-toolbars-panels/show-or-hide-tool-tips.html), [Adobe community](https://community.adobe.com/questions-712/how-do-i-disable-the-annoying-but-helpful-video-windows-that-pop-up-when-hovering-over-a-tool-1059128) *(secondary)*, [How-To Geek](https://www.howtogeek.com/722958/how-to-turn-off-photoshops-large-animated-tooltips/) *(secondary)* |
| A hover tooltip holds plain text and nothing interactive. Anything with links, buttons or images is a toggletip that opens on click, Enter or Space and stays until dismissed. | Carbon, Fluent (InfoLabel, 264 px), Stripe | [Carbon toggletip](https://carbondesignsystem.com/components/toggletip/usage/), [Carbon tooltip](https://carbondesignsystem.com/components/tooltip/usage/), [Fluent](https://fluent2.microsoft.design/components/web/react/core/infolabel/usage), [Stripe](https://docs.stripe.com/stripe-apps/components/tooltip) |
| Hover content waits about 0.5 s of a still pointer and hides after a short delay. It must be dismissible, hoverable and persistent. Motion that starts by itself and runs past 5 s needs a pause. Hover does not work on touch. | NN/g, Material 3, WCAG 1.4.13 and 2.2.2 | [NN/g timing](https://www.nngroup.com/articles/timing-exposing-content/), [NN/g menus](https://www.nngroup.com/articles/mega-menus-work-well/), [NN/g tooltips](https://www.nngroup.com/articles/tooltip-guidelines/), [M3](https://m3.material.io/components/tooltips/guidelines), [WCAG 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html), [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html) |
| Help asked for at the moment of need beats tutorials at launch. In a 70-user study, people who did the tutorial did no better than those who skipped it. One hint at a time; no deck of cards; help searchable and about tasks. | NN/g | [Onboarding tutorials](https://www.nngroup.com/articles/onboarding-tutorials/), [Instructional overlays](https://www.nngroup.com/articles/mobile-instructional-overlay/), [Mobile tutorials](https://www.nngroup.com/articles/mobile-tutorials/), [App onboarding](https://www.nngroup.com/articles/mobile-app-onboarding/), [Help and documentation](https://www.nngroup.com/articles/help-and-documentation/) |
| Theme-aware SVG media, one action per step, steps done from events. Unfinished walkthroughs pile up in Get Started. A playground to try features in. | VS Code walkthroughs | [Guidelines](https://code.visualstudio.com/api/ux-guidelines/walkthroughs), [Contribution points](https://code.visualstudio.com/api/references/contribution-points), [Issue 142219](https://github.com/microsoft/vscode/issues/142219), [Tips and tricks](https://code.visualstudio.com/docs/getstarted/tips-and-tricks) |
| One help source, read offline in the app (F1) and published on the web from the same repository. Report and debug logging sit in the Help menu. | Obsidian's Help vault, Zotero | [obsidian-help](https://github.com/obsidianmd/obsidian-help), [help.obsidian.md](https://help.obsidian.md), [Obsidian forum](https://forum.obsidian.md/t/open-help-vault-choice-missing-from-the-startup-menu/39723) *(secondary)*, [Zotero reporting](https://www.zotero.org/support/reporting_problems), [Zotero debug output](https://www.zotero.org/support/debug_output) |
| "?" reads as help, "i" as more information. Info tips that hide essential limits, or open a modal, fail. | NN/g | [Info tips](https://www.nngroup.com/articles/info-tips-bad/) |

Less certain, all *(secondary)*: Raycast reruns its onboarding from a
"Show Onboarding" command; Arc keeps Help › Keyboard Shortcuts beside a
[command bar](https://start.arc.net/command-bar-actions); Linear and Canva
answer help questions with AI.

## The experiment: CSS animation inside `<img>`

Gamma's user guide used Python-generated SMIL scenes
(`tools/user_guide/`), because [demo-production.md](demo-production.md)
and `tools/branding/README.md` said GitHub ignores CSS animation inside an
embedded SVG. The app's clips are animated with CSS. If CSS played in
`<img>`, one set of clips could serve the app and the docs.

Setup: a test SVG and a converted app clip, served with two sets of
headers, and loaded as `<img>` in Chromium 153, Firefox 155 and WebKit 26.6
(Playwright 1.63). The headers were the site's own (`sites/site/_headers`:
`default-src 'self'; style-src 'self' 'unsafe-inline'`) and the ones
raw.githubusercontent.com sends, checked live
(`default-src 'none'; style-src 'unsafe-inline'; sandbox`, `nosniff`).
Movement was measured as a shape's position or grey level at about 0.3 s
and 1.5 s.

| Technique | Chromium | Firefox | WebKit |
|---|---|---|---|
| An `@property` clock with `calc()` motion and eased opacity (the app's grammar) | plays | plays | plays |
| Inline `--m-at` style and token fills | plays | plays | plays |
| Plain `@keyframes`, and SMIL | plays | plays | plays |
| All of the above under GitHub's CSP and `sandbox` | the same | the same | the same |
| `prefers-color-scheme: dark` | switches | switches | switches |
| OS light, embedding page `color-scheme: dark` | dark | dark | light (follows the OS) |
| `prefers-reduced-motion: reduce` | honoured (browser flag) | honoured (pref) | not testable at browser level |

Result: the claim was wrong for CSS. Only scripts are blocked. A converted
clip of 7.3 KB animated in all three engines, light and dark, against
6 to 30 KB for a SMIL scene. An engine without `@property` shows the
finished picture, which is what the grammar's rest is designed to be.

Found on the way:

- Playwright's `reducedMotion` emulation never reaches an image document.
  The page's `matchMedia` said reduce while the image kept moving. A test
  of the reduced-motion rule needs a browser flag or pref.
- Two things make the SVG invalid in every engine, so `<img>` shows a
  broken image: `--` inside an XML comment, and an `@property` rule's
  `syntax: "<number>"` outside CDATA.
- GitHub's Markdown sanitizer strips `<style>`, `style=` and inline `<svg>`
  from the `.md`, so a clip must stay an `<img>`. `width="100%"` blows a
  320 × 200 clip up to about 880 px; a fixed `width` does not.
- An SVG's timeline starts when the image loads. Without `loading="lazy"`
  every clip on a page starts at once.

Not tested on github.com itself.

## What Gamma took

- **One Help panel**, reached from F1 and ⌘⇧? (`app.help`, rebindable), the
  account menu's Help item in place of the Tours list, (?) buttons, a tip's
  Learn more and the first-run finish card. Linear's help centre and
  Obsidian's F1.
- **A panel that does not block.** It floats beside the app on desktop with
  no scrim, and renders inside Settings as a column, so the setting it
  explains stays in view. Figma's shortcuts panel.
- **Search over topics, tips, shortcuts and settings.** A shortcut row opens
  the shortcut list built from the command catalog; a setting row opens
  Settings there. Linear and the macOS Help menu.
- **Show me** rings the real control with the guide's spotlight and
  scenes, as a short run with no progress. Help search that finds the
  control.
- **A scarce (?)** with a topic id, at most one per Settings pane beyond
  the pane's own Learn more link. Apple's help button.
- **Tours turned into tips.** Three tours stay: the first paper and the two
  setup guides. The rest became topics, and 11 of their moments became
  one-sentence tips with Learn more, retired by `doneOn`, at most one per
  session. Apple Tips and TipKit.
- **A hover card with no buttons**: the clip, the title and one line,
  after 450 ms of rest, hoverable, with a grace period on leave and Esc to
  close. The click opens Help. Touch gets no card; a tap opens Help.
  Carbon, Fluent, Stripe, NN/g and WCAG 1.4.13.
- **Clips that stop.** A clip plays about three loops in a topic and two on
  a tour card, then rests on its finished picture, with Pause, Play and
  Replay. Reduced motion shows the still. WCAG 2.2.2. The docs copies stop
  after about three loops too, but an image has no pause, so their 12 to
  36 s of motion falls short of 2.2.2's 5 s; only reduced motion stills them.
- **One clip source.** The SVGs in `frontend/src/help/clips/` are inlined in
  the app and copied by a generator, with the themes' colours resolved,
  into `docs/user_guide/clips/` for GitHub and the site. A test fails when
  a copy is stale. The SMIL scenes retire section by section. Obsidian's
  single source, made possible by the experiment.
- **Try it** on the Welcome page or the Sketchbook. VS Code's playground.

## Not taken, and why

- **A floating corner "?"**: Gamma's corners hold the viewer's tools, and
  the phone's bottom bar. Figma's users complain about theirs.
- **Video on ordinary hovers** (Photoshop): clips play only on an explicit
  (?), and the Show tips switch turns tips off.
- **Buttons or links in the hover card** (Carbon, Stripe): the card is a
  preview; the click is the action.
- **A (?) that opens a modal** (NN/g's info tips): Help is non-modal, and
  inside Settings it sits beside the pane.
- **Essential limits behind a (?)** (NN/g, Material 3, Fluent): a (?) goes
  only where the idea has no place on screen, and adds to the control's own
  text rather than holding what the control needs.
- **Help that only works on hover**: every (?) takes a tap
  ([ui-design.md](../dev/ui-design.md)).
- **Tours pushed at launch, a list of tours, progress counts**
  (NN/g, VS Code issue 142219): no tour list anywhere, no "n of m" in a
  Show me.
- **A long deck of cards** (NN/g): the welcome deck went from ten slides to
  five, ending on the Welcome page.
- **Clips that loop forever**: they stop and rest, in the app and in the
  docs. The survey's first idea was an infinite loop for the docs copies;
  it was dropped to bound their motion (WCAG 2.2.2), which an image without
  a pause still does not fully meet.
- **The `?` key alone**: F1 and ⌘⇧? were chosen, which need no rule about
  text fields.
- **The (i) icon**: "?" means only "opens a help topic". The existing
  question-mark icon, which already means Ask, is not reused for it.
- **A grid of topic cards with stills on Help home**: compact rows by group
  instead, with cards only for the two or three newest topics.
- **AI answers over the help** (Linear, Canva): not needed for a first
  version.

## Open questions

- How the docs copies look on github.com itself, in Chrome, Firefox and
  Safari, before the last SMIL scene is deleted.
- Whether WebKit honours `prefers-reduced-motion` inside an `<img>`; it
  could not be tested at browser level.
- "Help: <topic>" rows in the command palette, which the survey suggested
  and the first version leaves out.
- Asking Gamma's AI over the topics, when a provider is set up.
- Marking the shortcuts a person has already used, as Figma does.
