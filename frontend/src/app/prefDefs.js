// Every user preference behind the Settings dialog, declared once: its
// localStorage key, default, codec and scope. Pure (no React, no network) so
// it runs under node --test; the hooks live in app/prefs.js.
//
// Scope says where a preference lives:
// - "account": follows the signed-in account. All of them travel together as
//   one JSON object, keyed by preference name, under the account-wide
//   /api/prefs/profile key (useProfileSync in prefs.js): the server copy
//   wins on load, a change saves only the entries it touched, localStorage
//   stays the instant-paint cache.
// - "browser": describes this device and stays in this browser.
// The AI connections and each task's model are not preferences here: they
// keep their own account-wide keys (ai-settings, ai-models).
//
// A codec clamps a stored string back into range (parse returns undefined
// to fall back to the default), so a stale or hand-edited value never
// breaks the app. Plain strings need no codec.
import { DEFAULT_PICTURE_BUDGET, MAX_PICTURE_BUDGET } from "../chat/chatPictures.js";
import { PERMISSION_KEYS, defaultPerm, normalizePerm } from "../chat/chatSettings.js";
import { EFFORT_ORDER, SPEED_ORDER } from "../chat/modelPrefs.js";
import { DEFAULT_STYLE } from "../citations/bundledStyles.js";
import { QUICK_COPY_FORMATS } from "../citations/formats.js";
import { normalizeTourProgress } from "../guide/triggers.js";
import { CHORD_MODES } from "../ink/fingerChords.js";
import { DEFAULT_TOOLS, normalizeTools } from "../ink/ink.js";
import { PENCIL_CHOICES, SQUEEZE_HOLDS } from "../ink/pencilActions.js";
import { SHAPE_TOOL_KINDS } from "../ink/shapeTool.js";
import { ZOOM_HEIGHT, ZOOM_HEIGHT_MAX, ZOOM_HEIGHT_MIN } from "../ink/zoomWindow.js";
import { textStyle } from "../markup/textBox.js";
import { LANGUAGES } from "../shared/i18n/locales.js";
import { normalizeChord } from "../shared/lib/hotkeys.js";
import { normalizePresets } from "../shared/model/markStyle.js";
import { DEFAULT_PALETTE, normalizeColor, normalizePalette } from "../shared/model/palette.js";
import { DARK_THEMES, THEMES, themeScheme } from "./theme.js";
import { PAGE_HEADER, PAGE_HEADER_UNSET, isUnset } from "./pageHeaderItems.js";
import { TOPBAR } from "./topbarItems.js";
import { VIEWER_TOOLS } from "./viewerToolItems.js";

export const ACCOUNT = "account";
export const BROWSER = "browser";

const FLAG = { parse: (raw) => raw === "1", serialize: (v) => (v ? "1" : "0") };
const oneOf = (values) => ({ parse: (raw) => (values.includes(raw) ? raw : undefined) });
const intIn = (min, max) => ({
  parse: (raw) => {
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) && value >= min && value <= max ? value : undefined;
  },
});
// Like intIn, but a number out of range is pulled into it rather than
// dropped: for a range that narrowed, so a value stored under the old one
// keeps its intent ("as many as allowed").
const intClamped = (min, max) => ({
  parse: (raw) => {
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;
  },
});
// Like intClamped, on a grid of `step` up from min: a value between two
// steps reads as the nearer one.
const stepClamped = (min, max, step) => ({
  parse: (raw) => {
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, min + Math.round((value - min) / step) * step)) : undefined;
  },
});
const json = (normalize) => ({
  parse: (raw) => { try { return normalize(JSON.parse(raw)); } catch { return undefined; } },
  serialize: JSON.stringify,
});

// A citation style's id (a repository slug, or what an uploaded style's
// own <id> gave) and a CSL locale tag (en-US, sr-Latn-RS).
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const STYLE_ID = { parse: (raw) => (raw && raw.length <= 200 && !/[\u0000-\u001f\u007f]/.test(raw) ? raw : undefined) };
const CSL_LOCALE = { parse: (raw) => (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(raw) ? raw : undefined) };

// AI context-size preferences (chars of extracted PDF text).
const CONTEXT_CHARS = intIn(100, 1000000);

// The speeds a recording plays at (recording/PlayerBar.jsx).
export const REPLAY_RATES = [0.7, 1, 1.25, 1.5, 2];

// Chip-display modes for home cards/rows: the Folders and Labels switches
// of Settings → Appearance › Library, together.
export const FILE_LABEL_MODES = ["off", "labels", "folders", "both"];

// Target languages for the PDF translated view. Codes mirror the backend's
// allowlist (TRANSLATE_LANGS in gamma/translate_engines.py) — keep the two in sync.
export const TRANSLATE_LANGS = [
  ["zh-CN", "中文（简体）"], ["zh-TW", "中文（繁體）"], ["en", "English"],
  ["ja", "日本語"], ["ko", "한국어"], ["de", "Deutsch"], ["fr", "Français"],
  ["es", "Español"], ["pt", "Português"], ["it", "Italiano"], ["ru", "Русский"],
];

// The translated view's language until the account picks one: the first of
// the browser's languages on offer (en-GB → en, zh-Hant / zh-TW / zh-HK →
// zh-TW, other zh → zh-CN), else Simplified Chinese.
export function defaultTranslateLang(languages = typeof navigator === "undefined" ? [] : navigator.languages || [navigator.language]) {
  const codes = TRANSLATE_LANGS.map(([code]) => code);
  for (const tag of languages) {
    const lower = String(tag || "").toLowerCase();
    if (lower.startsWith("zh")) return /hant|-tw|-hk|-mo/.test(lower) ? "zh-TW" : "zh-CN";
    const base = lower.split("-")[0];
    if (codes.includes(base)) return base;
  }
  return "zh-CN";
}

// The translation service that needs no setup (Microsoft's free endpoint).
export const FREE_TRANSLATE_ENGINE = "engine:microsoft";

// The most translation calls in flight at once (the translateParallel
// preference). The server lets an account have ai_client.MAX_OPEN_CALLS (6)
// AI calls open and answers 429 past that, so translation leaves room for a
// chat.
export const TRANSLATE_PARALLEL_MAX = 4;

// Agent tool permissions (Settings → AI → Tools & permissions › Tools, and
// the chat's settings popover), one map per chat
// KIND: "folder" (the home/folder chat), "pdf" (a page with a PDF attached)
// and "notes" (a page without one), each holding a state per permission
// ("allow" / "ask" / "off", chat/chatSettings.js). The chat picks its kind's
// map (chat/ChatDock.jsx) and sends it as the request's `permissions`.
// A permission left out takes its default (reading allowed, changes ask),
// a stored boolean is read as chatSettings.normalizePerm says, and a
// pre-kind flat map ({list, read, …}) is applied to every kind.
export const CHAT_KINDS = ["folder", "pdf", "notes"];
const TOOL_PERMS_DEFAULT = Object.fromEntries(PERMISSION_KEYS.map((key) => [key, defaultPerm(key)]));
const AGENT_PERMS = json((value) => {
  if (!value || typeof value !== "object") return undefined;
  const perKind = CHAT_KINDS.some((k) => value[k] && typeof value[k] === "object");
  return Object.fromEntries(CHAT_KINDS.map((k) => {
    const stored = (perKind ? value[k] : value) || {};
    return [k, Object.fromEntries(PERMISSION_KEYS.map((key) => [key, normalizePerm(key, stored[key])]))];
  }));
});

// The themes, and the ones on the dark scheme: app/theme.js.
export { DARK_THEMES, THEMES, themeScheme };

// Interface size (Settings → Appearance): text and control boxes share
// --ui-scale in app.css. Ctrl+scroll further resizes notes/chat text in place
// per panel and never persists. PDF zoom remains independent. The
// index.html pre-paint script repeats the bounds (tests/themes.test.mjs
// checks them).
export const UI_SCALE = { min: 0.7, max: 1.6, step: 0.1, default: 1 };

// Fingers never draw by default where the primary pointer is coarse (tablets).
const COARSE = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

const pref = (key, scope, def, codec = {}) => ({ key, scope, default: def, ...codec });
const flag = (key, scope, def) => pref(key, scope, def, FLAG);

// name → definition. useAppPrefs() returns `name` and `setName` for each.
export const PREFS = {
  // --- Appearance (Settings → Appearance) ---
  // System follows the OS; the other themes pin the appearance. Sepia,
  // Solarized Light and Gray also tint PDF pages (app.css). index.html
  // resolves and applies the theme (and its theme-color) from localStorage
  // before first paint; the account's, from /api/session, goes on as the
  // session lands, before the app's first screen (main.jsx).
  theme: pref("gamma-theme", ACCOUNT, "system", oneOf(THEMES)),
  // Interface language (docs/dev/i18n.md): "system" follows the browser.
  // main.jsx reads the stored value, or the account's from /api/session,
  // before the app's modules load.
  language: pref("gamma-language", ACCOUNT, "system", oneOf(LANGUAGES.map(([code]) => code))),
  // Flip page colors: display-only inverted (night) rendering of the PDF
  // canvas (Appearance › Theme › Dark PDF pages; Gamma Dark draws its pages
  // dark whatever this holds). pdfFollowTheme is that choice's "With
  // theme": dark pages while the theme on screen is dark, System's
  // resolved on each device. It is a flag of its own, so pdfDarkPage keeps
  // Off or Always for when it is turned off and a Gamma from before it
  // still reads a choice it knows.
  pdfDarkPage: flag("gamma-pdf-dark", ACCOUNT, false),
  pdfFollowTheme: flag("gamma-pdf-follow-theme", ACCOUNT, false),
  // The colour palette (Settings → Appearance › Colors;
  // shared/model/palette.js): {wash: [8 hex], ink: [14 hex]}, the swatches
  // the selection popup, a highlight's menu, the tool strip and a text
  // box's menu offer. A changed swatch affects what is made from now on;
  // stored highlights and strokes keep their own colour.
  palette: pref("gamma-palette", ACCOUNT, DEFAULT_PALETTE, json(normalizePalette)),
  // The topbar's buttons (Settings → Toolbars › Top bar;
  // app/topbarItems.js): { order, modes }, the order they stand in and a
  // mode per item — always on the bar, on it while it has something to say,
  // or a row of the account menu instead. The sync pill's auto is "on the
  // pages that sync", its always "on every page of a workspace that syncs
  // some"; a clone's pill is on every page either way (it syncs them all).
  topbar: pref("gamma-topbar", ACCOUNT, TOPBAR.DEFAULT, json(TOPBAR.normalize)),
  // The viewer's side strip (Settings → Toolbars › Viewer tools;
  // app/viewerToolItems.js): { order, modes }, its tools' order and each
  // one on the strip or a row of its ⋯ menu. Translate hidden is the
  // translate button turned off.
  viewerTools: pref("gamma-viewer-tools", ACCOUNT, VIEWER_TOOLS.DEFAULT, json(VIEWER_TOOLS.normalize)),
  // The page's buttons beside its title (Settings → Toolbars › Page header;
  // app/pageHeaderItems.js): { order, modes }, each beside the title or a
  // row of the ⋯ at their end. {} until the first edit stores one, so the
  // layout in effect follows pageExportButton, which it replaced
  // (pageHeaderLayout).
  pageHeader: pref("gamma-page-header", ACCOUNT, PAGE_HEADER_UNSET, json((value) => (isUnset(value) ? PAGE_HEADER_UNSET : PAGE_HEADER.normalize(value)))),
  // The released builds' Export button switch, read only while pageHeader
  // is unset: off, the page header starts with Export hidden. No row.
  pageExportButton: flag("gamma-page-export-button", ACCOUNT, true),
  // The colour the released builds' single text highlighter highlights in
  // (#rrggbbaa, "" for the picker's first swatch): what they still write.
  // This build only reads it, to seed the first text highlighter while the
  // account has none of its own (markStyle.js seedPresets); no Settings row.
  highlighterColor: pref("gamma-highlighter-color", ACCOUNT, "", { parse: (raw) => (raw === "" ? "" : normalizeColor(raw) || undefined) }),
  // The text highlighters (Settings → Toolbars › Text highlighters;
  // markStyle.js normalizePresets, docs/dev/settings.md "Text
  // highlighters"): [{id, name, style, color: {hex, alpha}, hidden?}], the
  // first four buttons on the viewer's strip and in the selection popup;
  // [] until the first edit stores the list in effect (one wash
  // highlighter, seeded from highlighterColor).
  highlightPresets: pref("gamma-highlight-presets", ACCOUNT, [], json(normalizePresets)),
  // Interface size: index.html applies the stored value before first paint,
  // App.jsx keeps `--ui-scale` on the root in sync afterwards. Screens
  // differ, so it stays with the device.
  uiScale: pref("gamma-ui-scale", BROWSER, 1, {
    parse: (raw) => {
      const n = Number.parseFloat(raw);
      return Number.isFinite(n) && n >= UI_SCALE.min && n <= UI_SCALE.max ? Math.round(n * 100) / 100 : undefined;
    },
  }),
  // The always-on status bar under the tabs — off by default, the floating
  // pill carries user-facing messages; the bar is a debugging aid.
  statusBarVisible: flag("gamma-status-bar", BROWSER, false),
  // A fresh Inbox item rings as a system notification once per browser
  // (inbox/useInbox.js): the browser's permission is this device's, so
  // the choice is too.
  inboxSystemNotifications: flag("gamma-inbox-notifications", BROWSER, false),
  // A comment field's Send to {agent} tick as the person left it last, its
  // default outside a thread an agent spoke last in (comments/sendTo.js
  // startsTicked); no Settings row: the tick itself sets it.
  commentSendTo: flag("gamma-comment-send-to", ACCOUNT, false),
  // Tours offered by themselves the first time a feature comes up
  // (guide/triggers.js); off leaves only Account › Tours.
  suggestTours: flag("gamma-suggest-tours", ACCOUNT, true),
  // What the account has seen of each tour (guide/triggers.js): tour id →
  // {state, version}. Written by the guide, never shown, so a tour finished
  // or turned down in one browser is not offered again in another, nor on
  // the account's other servers.
  tourProgress: pref("gamma-tour-progress", ACCOUNT, {}, json(normalizeTourProgress)),
  // The newest Gamma version this account has run ("" until its first load
  // with this): Help shows What's new by itself on the first load of a
  // newer version that brought a feature (help/useWhatsNew.js), once for
  // the account, on any of its browsers and servers. Written, never shown.
  helpSeenVersion: pref("gamma-help-seen-version", ACCOUNT, ""),

  // --- Library display (Settings → Appearance › Library) ---
  // Recently-viewed cards on the home page (only — library cards always use
  // the glyph): cover thumbnails (a snapshot of the PDF at the last-read
  // spot). Off shows the file icon instead and stops capturing new ones.
  recentThumbs: flag("gamma-recent-thumbs", ACCOUNT, true),
  // Folder/label chips on home file cards and list rows.
  fileLabels: pref("gamma-home-file-labels", ACCOUNT, "both", oneOf(FILE_LABEL_MODES)),

  // --- Papers (Settings → Reading & editing › Opening & replacing PDFs) ---
  oaFallback: flag("gamma-oa-fallback", ACCOUNT, true),
  metaAutoFetch: flag("gamma-meta-auto", ACCOUNT, true),
  pdfSaveLocal: flag("gamma-pdf-save", ACCOUNT, true),
  // The desktop app's Open with: off, a PDF opened from this computer is read
  // where it lies, inside *Opened files*; on, it is added to the library (the
  // shell reads it from the profile, desktop/lib/systemFiles.js addsToLibrary).
  openAddsToLibrary: flag("gamma-open-adds-to-library", ACCOUNT, false),

  // --- Citations (Settings → Citations; docs/dev/citations.md) ---
  // The style citations and bibliographies are made in: a bundled style's
  // id (citations/bundledStyles.js) or one the account added on a server.
  // Styles are kept per server, so a profile synced from another may name
  // one this server lacks; the citations then use APA and say so. The
  // language of a style's terms and dates (a CSL locale; a style with a
  // default-locale keeps its own). What Copy bibliography and its shortcut
  // give (citations/formats.js QUICK_COPY_FORMATS).
  citationStyle: pref("gamma-citation-style", ACCOUNT, DEFAULT_STYLE, STYLE_ID),
  citationLocale: pref("gamma-citation-locale", ACCOUNT, "en-US", CSL_LOCALE),
  quickCopyFormat: pref("gamma-quick-copy", ACCOUNT, "style", oneOf(QUICK_COPY_FORMATS)),

  // --- Highlights after a replaced PDF (Settings → Reading & editing ›
  // Opening & replacing PDFs › Highlight matching, whose presets are
  // settings/highlightMatching.js; docs/dev/highlight_relocation.md) ---
  // The server's relocate-highlights run reads both from its owner's
  // profile by these names as it starts, clamps them the same way and falls
  // back to its own defaults (gamma/highlight_relocate.py ROUGH_APPLY,
  // ROUGH_MIN_CHARS); a run already done keeps what it was given. How alike
  // a changed passage must read to be moved and drawn dashed, as a whole
  // percentage, 50–100 in steps of 5; and how many characters a passage
  // needs before it may match roughly at all (a shorter one must match
  // exactly), 0–60.
  relocateMinMatch: pref("gamma-relocate-min-match", ACCOUNT, 80, stepClamped(50, 100, 5)),
  relocateExactChars: pref("gamma-relocate-exact-chars", ACCOUNT, 12, intClamped(0, 60)),

  // --- PDF viewer (Settings → Reading & editing: the annotations under
  // Opening & replacing PDFs, the wheel and the page direction under
  // Viewing PDFs) ---
  // Embedded PDF annotations (burned in by a Gamma export or another viewer)
  // would render twice once imported as blocks — canvas + overlay. "strip"
  // removes them from the stored file at import time, so the blocks are the
  // only copy and deleting one deletes it from the exports too; "hide" keeps
  // the file as it came and leaves them out of the canvas. The desktop app
  // reads it by this name for a PDF opened with it (desktop/lib/systemFiles.js importAnnotations).
  embAnnots: pref("gamma-embedded-annots", ACCOUNT, "strip", oneOf(["hide", "strip"])),
  // Ease each notch of a mouse wheel over the PDF instead of jumping
  // (shared/lib/smoothWheel.js). Touchpads are smooth either way.
  smoothWheel: flag("gamma-smooth-wheel", ACCOUNT, false),
  // Which way a PDF's pages run (pdf/pageLayout.js): down, one under
  // another, or across, side by side and scrolled sideways.
  pdfFlow: pref("gamma-pdf-flow", ACCOUNT, "down", oneOf(["down", "across"])),

  // --- Translation (Settings → Language & translation) ---
  // Selection translation: a translate button in the text-selection popup
  // (next to the highlight colors), and whether it translates as soon as
  // text is selected instead of on click.
  selTranslate: flag("gamma-sel-translate", ACCOUNT, true),
  selTranslateAuto: flag("gamma-sel-translate-auto", ACCOUNT, false),
  // Target language for the translated view (the 文A button in the viewer);
  // until one is picked, the browser's language when it is on offer.
  translateLang: pref("gamma-translate-lang", ACCOUNT, defaultTranslateLang(), oneOf(TRANSLATE_LANGS.map(([code]) => code))),
  // Parallel translation requests: chunks of a page are translated this many
  // at a time — the whole-document queue never exceeds it either. Clamped to
  // 1–TRANSLATE_PARALLEL_MAX, a stored value above it included.
  translateParallel: pref("gamma-translate-parallel", ACCOUNT, 3, intClamped(1, TRANSLATE_PARALLEL_MAX)),
  // Reasoning effort for translation calls, one of the levels the model
  // takes (Settings → Language & translation offers its own, from
  // /api/ai/model-info). "" = Automatic: the server asks for the model's
  // lowest level, the speed lever for reasoning models, which otherwise
  // spend their thinking budget before the first output token, and sends
  // none to a model whose levels are unknown (gamma/routers/translate.py
  // _translate_effort).
  translateEffort: pref("gamma-translate-effort", ACCOUNT, "", oneOf(["", ...EFFORT_ORDER])),
  // Translation's service tier, apart from the chat's: Settings offers the
  // tiers the model has, and the server sends none to one without it, as
  // for the empty default (the provider's usual routing).
  translateSpeed: pref("gamma-translate-speed", ACCOUNT, "", oneOf(["", ...SPEED_ORDER])),
  // Whether the server keeps the translations it makes, and each paper's
  // brief, in the workspace (sent as `keep` with every translation request),
  // so a paper read again shows at once. Off, they last only in the
  // server's memory; what is kept already stays until cleared.
  translateKeep: flag("gamma-translate-keep", ACCOUNT, true),

  // --- Search (no Settings row) ---
  // Whether the search popover opens on a page with its result lists
  // expanded: compact (the find bar, the open PDF's matches) until the
  // panel's own expand toggle says otherwise, which it stores here
  // (search/SearchPanel.jsx onDetailsChange). The home page always opens
  // the full panel: with no PDF open the find bar has nothing to step.
  searchDetailsPaper: flag("gamma-search-details", ACCOUNT, false),

  // --- Notes (Settings → Reading & editing › Notes) ---
  // Enter key in the note editor: on (default) = Enter starts a new note and
  // Shift+Enter types a line break; off = the swap of the two. A name and a
  // key of its own: a first load stores a preference's default too, so the
  // off that enterNewNote (gamma-enter-new-note), which this replaces, holds
  // in a profile or a browser says nothing of a choice.
  enterNewBlock: flag("gamma-enter-new-block", ACCOUNT, true),
  // The "Linked from N pages" section under a page's notes
  // (editor/BacklinksPanel.jsx): off by default — a page's own notes end
  // the page unless the links into it are asked for. `backlinksCollapsed`
  // is the shown section's fold, a view state of this browser.
  backlinksVisible: flag("gamma-backlinks", ACCOUNT, false),
  backlinksCollapsed: flag("gamma-backlinks-collapsed", BROWSER, false),
  // The fold of the "N pages inside" section under a page's notes
  // (editor/SubPagesPanel.jsx), a view state of this browser. The section
  // shows whenever the page has sub-pages.
  subPagesCollapsed: flag("gamma-sub-pages-collapsed", BROWSER, false),
  // Keyboard shortcuts (Settings → Keyboard, docs/dev/hotkeys.md): command
  // id → chord ("Mod-Shift-k") or null for unbound; a command not named
  // keeps its default. Unknown shapes are dropped, the ids are not checked
  // here (the catalog lives in app/commands.js) so a removed command's
  // entry is simply ignored.
  keybindings: pref("gamma-keybindings", ACCOUNT, {}, json((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const out = {};
    for (const [id, chord] of Object.entries(value)) {
      if (chord === null) out[id] = null;
      else if (typeof chord === "string" && normalizeChord(chord)) out[id] = normalizeChord(chord);
    }
    return out;
  })),

  // --- Speech to text (Settings → AI → Models › What each task uses) ---
  // The task models themselves are the account's, on this server
  // (ai/useAiModels.js). Voice dictation (mic button): transcription model +
  // spoken language ("" = the display language, "auto" = let the model
  // detect it), this browser's.
  dictationModel: pref("gamma-dictation-model", BROWSER, "gpt-4o-transcribe"),
  dictationLang: pref("gamma-dictation-lang", BROWSER, ""),

  // --- Chat behaviour (Settings → AI → Chat / Tools & permissions) ---
  // The chat's reasoning effort and speed have no Settings row: the
  // composer's model chip (chat/ModelChip.jsx) sets them, per the levels and
  // tiers the picked model takes (chat/modelPrefs.js). The effort "" is the
  // provider's default.
  chatEffort: pref("gamma-chat-effort", ACCOUNT, ""),
  // Whether the chat asks the provider for its premium low-latency routing
  // ("fast", the chip's Fast) or its usual one (""). Each model gets it
  // only when it has that tier; a model without one is called as usual.
  chatSpeed: pref("gamma-chat-speed", ACCOUNT, "", oneOf(["", "fast"])),
  // What a message sent while a reply runs does (chat/enterKey.js
  // followUpSteers): "steer" (default) goes into it at once, "queue" waits
  // for the reply to end; Ctrl/⌘+Enter does the other. Codex's "Follow-up
  // behavior". A name and a key of its own: a first load stores a
  // preference's default too, so the "queue" that chatFollowUp
  // (gamma-chat-follow-up, Queue by default), which this replaces, holds in
  // a profile says nothing of a choice.
  chatFollowUpMode: pref("gamma-chat-follow-up-mode", ACCOUNT, "steer", oneOf(["steer", "queue"])),
  // Connection check, at login, of the connections the tasks' models go
  // through (POST /api/ai/health, one each):
  // "ping" (default) is the free credential check — OAuth entries hit the
  // usage endpoint, API keys list /v1/models, both 401 on a dead credential
  // without spending tokens; "test" runs the tiny live completion (the same
  // probe as the settings Test button, through the entry's test model).
  aiLoginCheck: pref("gamma-ai-login-check", ACCOUNT, "ping", oneOf(["off", "ping", "test"])),
  // Master kill-switch for tool use in every chat (folder and page alike).
  agentEnabled: flag("gamma-ai-agent-enabled", ACCOUNT, true),
  agentPerms: pref("gamma-ai-agent-perms", ACCOUNT,
    Object.fromEntries(CHAT_KINDS.map((k) => [k, { ...TOOL_PERMS_DEFAULT }])), AGENT_PERMS),
  // On by default: a chat fetch a publisher stopped is handed to Gamma
  // Connector by the card itself, which tries in an unfocused tab beside
  // the Gamma one (chat/FetchHandoffCards.jsx). Off leaves the fetch waiting
  // for the user to open the page.
  fetchInBackground: flag("gamma-ai-fetch-background", ACCOUNT, true),
  // On by default: a chat may give a long document to a helper that reads
  // it and hands back a cited answer (the read_paper tool), so the
  // conversation carries the answer and not the paper. Off makes the chat
  // read every document itself.
  delegateReads: flag("gamma-ai-delegate-reads", ACCOUNT, true),
  // Organizer tool-round budget (home/folder chat agent loop), 1–100.
  toolRounds: pref("gamma-ai-tool-rounds", ACCOUNT, 32, intIn(1, 100)),
  // Unlimited rounds: no round limit and no 200-change limit per message
  // (the request's tool_rounds_unlimited; a streamed reply runs until the
  // model answers or the user stops it). A flag of its own, so the number
  // above is kept for when it goes off again.
  toolRoundsUnlimited: flag("gamma-ai-tool-rounds-unlimited", ACCOUNT, false),
  // Per-read_page-call cap on document text the folder/paper agent may pull
  // (Settings → AI → Chat › What a message reads › Read window).
  // The default matches the backend's fallback (READ_CHARS_CAP in
  // gamma/ai_tools/base.py) — keep the two in sync.
  agentReadChars: pref("gamma-ai-read-chars", ACCOUNT, 20000, CONTEXT_CHARS),
  // Off by default: pictures of PDF areas stay attached until removed or
  // sent. On, a plain click elsewhere in the PDF drops them — the same
  // gesture that clears quoted text selections (Settings → AI → Chat ›
  // Sending › Clear area pictures on click).
  chatImgAutoClear: flag("gamma-chat-img-autoclear", ACCOUNT, false),

  // --- Context budgets (Settings → AI → Chat › What a message reads; the
  // defaults of the first three are its Standard preset, Larger doubles them) ---
  chatContextChars: pref("gamma-chat-context-chars", ACCOUNT, 60000, CONTEXT_CHARS),
  metaContextChars: pref("gamma-meta-context-chars", ACCOUNT, 6000, CONTEXT_CHARS),
  multiContextChars: pref("gamma-multi-context-chars", ACCOUNT, 120000, CONTEXT_CHARS),
  // Pictures per chat message (the request's max_pictures): attached
  // pictures, selection crops, handwriting and area highlights share it,
  // and the newest earlier pictures stay in the conversation under the same
  // number (gamma/ai_pictures.py; its DEFAULT_BUDGET and MAX_BUDGET).
  chatPictures: pref("gamma-chat-pictures", ACCOUNT, DEFAULT_PICTURE_BUDGET, intIn(1, MAX_PICTURE_BUDGET)),

  // --- Prompts (Settings → AI → Chat; "" = built-in default from /api/ai/models) ---
  chatSystem: pref("gamma-chat-system", ACCOUNT, ""),
  agentSystem: pref("gamma-agent-system", ACCOUNT, ""),
  metaPrompt: pref("gamma-meta-prompt", ACCOUNT, ""),
  citePrompt: pref("gamma-cite-prompt", ACCOUNT, ""),

  // --- Handwriting (Settings → Handwriting; docs/dev/handwriting.md) ---
  // Input rules and tools belong to the device's pen and screen. inkPenOnly:
  // fingers never draw (they scroll and pinch). inkPenWritesPdf: a stylus
  // draws on a PDF page with no tool armed, where it otherwise does what a
  // mouse does (ink/pencilActions.js penToolOn). A key of its own: a
  // browser stores a preference's default too, so the on of
  // gamma-ink-auto-pen, which this replaces, says nothing of a choice.
  // inkPressure: use the stylus pressure for stroke width.
  inkPenOnly: flag("gamma-ink-pen-only", BROWSER, COARSE),
  inkPenWritesPdf: flag("gamma-ink-pen-writes-pdf", BROWSER, false),
  inkPressure: flag("gamma-ink-pressure", BROWSER, true),
  // Two fingers tapped together undo, three redo (ink/fingerChords.js): a
  // single chord, a double one, or nothing; on by default where a finger is
  // the primary pointer, since a mouse has Ctrl+Z.
  inkFingerUndo: pref("gamma-ink-finger-undo", BROWSER, COARSE ? "double" : "off", oneOf(CHORD_MODES)),
  // The hover footprint shows the armed preset's look (its brush, its dash,
  // a pencil's lean), else a plain ring at its width.
  inkHoverPreview: flag("gamma-ink-hover-preview", BROWSER, true),
  // In a native app (Settings → Handwriting › Apple Pencil in the
  // iPad app, Stylus in the Android app, shown under its host): what the
  // pen's two gestures do, the Pencil's double tap and squeeze or a
  // stylus's two buttons (ink/pencilActions.js) — the action the shell sends
  // by default, else one of the strip's own; the squeeze also has a tool
  // armed only while it is held — and whether a snap, a lasso's selection
  // and a gesture's tool switch tick (in an Apple Pencil Pro, or the device).
  inkPencilTap: pref("gamma-ink-pencil-tap", BROWSER, "system", oneOf(PENCIL_CHOICES)),
  inkPencilSqueeze: pref("gamma-ink-pencil-squeeze", BROWSER, "system", oneOf([...PENCIL_CHOICES, ...SQUEEZE_HOLDS])),
  inkHaptics: flag("gamma-ink-haptics", BROWSER, true),
  // The handwriting habits that follow the account: a stroke held still at
  // its end snaps to a line or a shape (ink/shapes.js); a fast
  // back-and-forth with the pen erases the ink under it (ink/gestures.js;
  // off until turned on) — both Settings → Handwriting › Gestures; lifting
  // the eraser tool returns to the tool armed before it; and what any
  // erasure may remove — everything, pens only or highlighters only (ink.js
  // eraserKeep) — both set on the strip's eraser options, no Settings row.
  inkDrawHold: flag("gamma-ink-draw-hold", ACCOUNT, true),
  inkScribbleErase: flag("gamma-ink-scribble-erase", ACCOUNT, false),
  inkEraserReturn: flag("gamma-ink-eraser-return", ACCOUNT, false),
  inkEraserFilter: pref("gamma-ink-eraser-filter", ACCOUNT, "all", oneOf(["all", "pen", "highlighter"])),
  // The Shapes tool (ink/shapeTool.js): what its drag draws, and whether its
  // rectangles and ellipses get a light tint of the pen's colour inside —
  // set on its options row, no Settings row.
  inkShapeKind: pref("gamma-ink-shape-kind", ACCOUNT, "line", oneOf(SHAPE_TOOL_KINDS)),
  inkShapeFill: flag("gamma-ink-shape-fill", ACCOUNT, false),
  // The strip's tool presets: [{id, kind: pen|highlighter, color, size, …}],
  // the user's own row of pens and highlighters (ink.js DEFAULT_TOOLS,
  // normalizeTools), the account's: a browser that signs in takes the
  // account's list, an account without one is seeded from the browser
  // (useProfileSync), and a browser whose own edited list the account's
  // replaced is offered a pill to push it. Which pen a stylus writes with
  // stays session state; the eraser and lasso modes below stay this browser's.
  inkTools: pref("gamma-ink-tools", ACCOUNT, DEFAULT_TOOLS, json(normalizeTools)),
  // "stroke" erases whole strokes, "partial" cuts through them; the size
  // is an S/M/L index (ink/InkLayer.jsx ERASER_SIZES).
  inkEraserMode: pref("gamma-ink-eraser", BROWSER, "stroke", oneOf(["stroke", "partial"])),
  inkEraserSize: pref("gamma-ink-eraser-size", BROWSER, 1, { ...intIn(0, 2), serialize: String }),
  // The lasso draws a freeform loop or a box, and takes the pictures it
  // circles with the strokes unless its row's Pictures is off.
  inkLassoMode: pref("gamma-ink-lasso", BROWSER, "free", oneOf(["free", "box"])),
  inkLassoPictures: flag("gamma-ink-lasso-pictures", BROWSER, true),
  // The ruler's ticks, in points or centimetres (ink/ruler.js rulerTicks),
  // and the zoom window's height in css px (ink/ZoomWindow.jsx, its top
  // edge's drag): set where they act, like the eraser's. The ruler's place
  // and the window's are session state.
  inkRulerUnits: pref("gamma-ink-ruler-units", BROWSER, "pt", oneOf(["pt", "cm"])),
  inkZoomHeight: pref("gamma-ink-zoom-height", BROWSER, ZOOM_HEIGHT, { ...intClamped(ZOOM_HEIGHT_MIN, ZOOM_HEIGHT_MAX), serialize: String }),
  // --- Recordings and their replay (docs/dev/recording.md) ---
  // How the player draws the strokes not yet reached (replay/playback.js
  // MODES): faded, hidden until written, or as they are; its speed; and
  // whether the view follows the writing. The lead-in, how long before a
  // written moment a tap plays from, is the account's.
  replayMode: pref("gamma-replay-mode", BROWSER, "spotlight", oneOf(["spotlight", "reveal", "static"])),
  replayRate: pref("gamma-replay-rate", BROWSER, 1, { parse: (raw) => (REPLAY_RATES.includes(Number(raw)) ? Number(raw) : undefined), serialize: String }),
  replayFollow: flag("gamma-replay-follow", BROWSER, true),
  replayLeadIn: pref("gamma-replay-lead-in", ACCOUNT, 3, { ...intIn(0, 15), serialize: String }),
  // A recording is transcribed by a background job when it ends.
  recordingTranscribe: flag("gamma-recording-transcribe", ACCOUNT, false),
  // The size, colour and background of new text boxes (markup/textBox.js
  // textStyle), set from the Text tool's options row like a pen preset.
  textBoxStyle: pref("gamma-text-box-style", BROWSER, textStyle({}), json(textStyle)),
};

export const setterName = (name) => `set${name[0].toUpperCase()}${name.slice(1)}`;

// The preferences stored in the account's profile, in declaration order.
export const ACCOUNT_PREFS = Object.keys(PREFS).filter((name) => PREFS[name].scope === ACCOUNT);

// The profile object for a set of preference values ({name: value, …}).
export function profileOf(values) {
  return Object.fromEntries(ACCOUNT_PREFS.map((name) => [name, values[name]]));
}

// One stored profile value checked the way a localStorage value is: it must
// have the default's JSON type and survive the codec's round trip.
function profileValue(def, value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== typeof def.default || Array.isArray(value) !== Array.isArray(def.default)) return undefined;
  if (!def.parse) return value;
  try { return def.parse(def.serialize ? def.serialize(value) : String(value)); } catch { return undefined; }
}

// The usable entries of a profile read from the server, in declaration
// order: unknown names, browser-scoped names and invalid values are dropped,
// so a profile written by an older or newer Gamma applies what it can.
export function readProfile(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const name of ACCOUNT_PREFS) {
    const parsed = profileValue(PREFS[name], value[name]);
    if (parsed !== undefined) out[name] = parsed;
  }
  return out;
}
