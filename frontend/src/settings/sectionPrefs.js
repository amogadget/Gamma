// Which account preferences each settings section holds, per pane, so a
// section's tag (Section's `prefs`, settings/syncState.js) reflects only its
// own settings: one change spins only the sections that hold it. Pure, so
// node tests it (tests/sectionPrefs.test.mjs) against PREFS and the panes'
// sources — a renamed preference fails there instead of silently losing its
// tag.
import { ACCOUNT, PREFS } from "../app/prefDefs.js";

// The names as given, after checking each is an account-scoped entry of
// PREFS; anything else throws.
export function accountPrefs(names) {
  for (const name of names) {
    if (!PREFS[name]) throw new Error(`settings section: unknown preference "${name}"`);
    if (PREFS[name].scope !== ACCOUNT) throw new Error(`settings section: "${name}" is not an account preference`);
  }
  return Object.freeze([...names]);
}

const sections = (table) => Object.freeze(Object.fromEntries(
  Object.entries(table).map(([title, names]) => [title, accountPrefs(names)])));

// pane → section title → preference names. Every `<Section scope="account">`
// passes its entry here as `prefs`.
export const SECTION_PREFS = Object.freeze({
  appearance: sections({
    // The Dark PDF pages choice sits under the themes: Gamma Dark decides it.
    Theme: ["theme", "pdfDarkPage", "pdfFollowTheme"],
    // The pickers' groups and the groups themselves, one card.
    Colors: ["palette"],
    Library: ["recentThumbs", "fileLabels"],
  }),
  toolbars: sections({
    "Top bar": ["topbar"],
    // The released builds' Export button switch has no row: it only seeds
    // the page header's layout while none is stored.
    "Page header": ["pageHeader", "pageExportButton"],
    "Viewer tools": ["viewerTools"],
    // The released builds' highlighter colour has no row: it only seeds the
    // first text highlighter, so its tag is that section's.
    "Text highlighters": ["highlightPresets", "highlighterColor"],
  }),
  reading: sections({
    // How search opens on a page has no row: the search panel's own expand
    // toggle remembers it (search/SearchPanel.jsx).
    "Viewing PDFs": ["pdfFlow", "smoothWheel", "searchDetailsPaper"],
    // Highlight matching, its last row, is how a replaced PDF's highlights
    // find their text.
    "Opening & replacing PDFs": ["embAnnots", "oaFallback", "metaAutoFetch", "pdfSaveLocal", "openAddsToLibrary",
      "relocateMinMatch", "relocateExactChars"],
    Notes: ["enterNewBlock", "backlinksVisible"],
    Recordings: ["replayLeadIn", "recordingTranscribe"],
  }),
  handwriting: sections({
    // The strip's presets, and the strip's other account choices that have
    // no row: the eraser's Erases and Back to last tool, the Shapes tool's
    // kind and fill.
    "Your pens": ["inkTools", "inkEraserReturn", "inkEraserFilter", "inkShapeKind", "inkShapeFill"],
    Gestures: ["inkDrawHold", "inkScribbleErase"],
  }),
  translation: sections({
    // The interface's language and the one translations are made in.
    Languages: ["language", "translateLang"],
    // "Translate with" there is the account's translation task, kept on
    // the server with the other tasks' models (ai/useAiModels.js); the
    // effort and the speed under it are the account's, offered as its
    // model takes them. The selection translator's one choice ends it.
    "Translating PDFs": ["translateEffort", "translateSpeed", "translateParallel", "selTranslate", "selTranslateAuto"],
    "Kept translations": ["translateKeep"],
  }),
  citations: sections({
    "Citation style": ["citationStyle", "citationLocale", "quickCopyFormat"],
  }),
  keyboard: sections({
    // The list has no section head: the bar's tag, beside Reset all.
    Shortcuts: ["keybindings"],
  }),
  // Models: the cards are the server's (each account's connections); the
  // section's last row, the check when Gamma opens, is the account's.
  ai: sections({
    Connections: ["aiLoginCheck"],
  }),
  assistant: sections({
    // The chat's reasoning effort and Fast have no row: the composer's model
    // chip (chat/ModelChip.jsx) is their one control. Nor has a comment's
    // Send to {agent} tick: the tick itself sets it.
    Sending: ["chatFollowUpMode", "chatImgAutoClear", "chatEffort", "chatSpeed", "commentSendTo"],
    "What a message reads": ["chatContextChars", "metaContextChars", "multiContextChars", "agentReadChars", "chatPictures"],
    Prompts: ["chatSystem", "metaPrompt", "citePrompt", "agentSystem"],
  }),
  tools: sections({
    Tools: ["agentEnabled", "agentPerms"],
    Web: ["fetchInBackground"],
    Replies: ["delegateReads", "toolRounds", "toolRoundsUnlimited"],
  }),
  diagnostics: sections({
    // Show tips and Show tips again end Support
    Support: ["suggestTours", "tourProgress", "helpSeenVersion"],
  }),
});
