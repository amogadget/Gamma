// Settings search (settings/settingsSearch.js): every entry must jump to
// something its pane really renders, or the jump finds nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SETTINGS_SEARCH, hostCaps, searchSettings } from "../src/settings/settingsSearch.js";
import { PAGE_HEADER_ITEMS } from "../src/app/pageHeaderItems.js";
import { TOPBAR_ITEMS } from "../src/app/topbarItems.js";
import { VIEWER_TOOL_ITEMS } from "../src/app/viewerToolItems.js";
import { PERMISSION_TEXT } from "../src/chat/toolCatalog.js";
import { BAR_ITEM_WORDS } from "../src/settings/barItemWords.js";

const SETTINGS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/settings");
const source = (file) => fs.readFileSync(path.join(SETTINGS, file), "utf8");

// The sources each pane renders: its own file and the sections it pulls in.
const PANE_FILES = {
  appearance: ["SettingsAppearance.jsx", "SettingsLibraryDisplay.jsx"],
  toolbars: ["SettingsToolbars.jsx", "TextHighlighters.jsx", "BarConfigurator.jsx", "TileEditor.jsx", "../app/topbarItems.js",
    "../app/pageHeaderItems.js", "../app/viewerToolItems.js"],
  reading: ["SettingsReading.jsx"],
  handwriting: ["SettingsHandwriting.jsx"],
  citations: ["SettingsDialog.jsx", "SettingsCitations.jsx", "../citations/CitationChoices.jsx"],
  translation: ["SettingsTranslation.jsx"],
  keyboard: ["SettingsKeyboard.jsx"],
  agents: ["SettingsDialog.jsx", "SettingsAgents.jsx"],
  ai: ["SettingsDialog.jsx", "SettingsAi.jsx", "ChatModels.jsx", "ProviderForm.jsx"],
  usage: ["SettingsDialog.jsx", "SettingsAiUsage.jsx"],
  assistant: ["SettingsChat.jsx", "SettingsSkills.jsx"],
  tools: ["SettingsTools.jsx", "ToolAccess.jsx", "AssistantTools.jsx", "OnlineSearch.jsx", "../chat/toolCatalog.js"],
  integrations: ["SettingsIntegrations.jsx"],
  account: ["SettingsAccount.jsx", "SettingsMirrors.jsx", "SettingsCloudSignIn.jsx"],
  workspaces: ["SettingsWorkspace.jsx", "SettingsMirrors.jsx", "SettingsZotero.jsx"],
  backups: ["SettingsBackups.jsx", "BackupTasks.jsx", "BackupDestinations.jsx", "BackupCloud.jsx", "BackupBucket.jsx",
    "SnapshotBrowser.jsx", "backupStores.js", "storeNames.js"],
  maintenance: ["SettingsMaintenance.jsx", "SettingsOcr.jsx"],
  users: ["SettingsUsers.jsx", "SettingsCloudSignIn.jsx", "SettingsGuests.jsx", "SettingsReports.jsx"],
  server: ["SettingsServer.jsx", "SettingsPublicUrl.jsx", "SettingsZoteroApp.jsx", "SettingsServerOptions.jsx",
    "SettingsProxy.jsx", "SettingsBackups.jsx"],
  diagnostics: ["SettingsHelp.jsx"],
};
// Rows a pane draws from a table (label={label}): the table holds the t()
// call, or the T() of a registry the row translates (the Top bar's, the
// Page header's and the Viewer tools' items, a tile each, data-setting its label; the tool permissions and chat kinds, chat/toolCatalog.js;
// Chat's prompts, SettingsChat.jsx PROMPTS; the pen section's words, SettingsHandwriting.jsx PEN_WORDS;
// the backup destinations' rows, named in storeNames.js STORE_NAMES).
const FROM_TABLES = new Set(["Folder chat", "PDF chat", "Notes chat", "Single paper", "Metadata extraction", "Multi-paper total",
  "Chat system prompt", "With tools", "Slide citation", ...PERMISSION_TEXT.map((p) => p.label),
  "Google Drive", "OneDrive", "Bucket", "SearXNG for every account", "OpenAlex key for every account",
  "Double tap", "Squeeze", "Pen button", "Second pen button",
  ...TOPBAR_ITEMS.map((item) => item.label), ...PAGE_HEADER_ITEMS.map((item) => item.label), ...VIEWER_TOOL_ITEMS.map((item) => item.label)]);
// The hosts the pen section is worded for: the iPad app's HostInfo
// (ipad/GammaIPad/Shell/Bridge.swift) and the Android app's.
const IPAD = { platform: "ipad", version: "0.2.0", ink: true, hold: true, pencil: true, pencilPhases: true, pencilRoll: true, haptics: true };
const ANDROID = { platform: "android", version: "0.1.0", ink: true, hold: true, pencil: true, pencilGestures: ["tap", "squeeze"], haptics: true, save: true };

const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// What becomes a data-setting: a Row's or Toggle's label, a Section's,
// PaneHead's, LogBox's or UsageTable's (its section's) title, an explicit
// data-setting.
function rendersSetting(files, target) {
  const key = `t\\("${esc(target)}"\\)`;
  const pattern = new RegExp(`<(?:Row|Toggle)\\b[^>]*?\\blabel=\\{${key}\\}|<(?:Section|BarConfigurator|PaneHead|LogBox|UsageTable|PaneOverview)\\b[^>]*?\\btitle=\\{${key}\\}|data-setting=\\{${key}\\}`);
  return files.some((file) => pattern.test(source(file))
    || (FROM_TABLES.has(target) && (source(file).includes(`t("${target}")`) || source(file).includes(`T("${target}")`))));
}

test("every bar item has its Settings words (a hint, synonyms), and no words are left without an item", () => {
  for (const [bar, items] of [["topbar", TOPBAR_ITEMS], ["viewer-tools", VIEWER_TOOL_ITEMS], ["page-header", PAGE_HEADER_ITEMS]]) {
    for (const item of items) {
      const words = BAR_ITEM_WORDS[bar][item.id];
      assert.ok(words?.hint && words?.keywords, `${bar} › ${item.id} has a hint and synonyms`);
    }
    assert.deepEqual(Object.keys(BAR_ITEM_WORDS[bar]).sort(), items.map((item) => item.id).sort(), `${bar}: words for its items alone`);
  }
});

test("every search entry's jump target is a setting its pane renders", () => {
  for (const entry of SETTINGS_SEARCH) {
    const files = PANE_FILES[entry.pane];
    assert.ok(files, `${entry.label}: unknown pane "${entry.pane}"`);
    assert.ok(rendersSetting(files, entry.target), `${entry.pane} › ${entry.label}: no data-setting "${entry.target}" in ${files.join(", ")}`);
  }
});

test("every entry explains itself: a hint, and no label twice in one pane under any one host", () => {
  for (const entry of SETTINGS_SEARCH) assert.ok(entry.hint, `${entry.label} has a hint`);
  for (const host of [null, hostCaps(IPAD), hostCaps(ANDROID)]) {
    const seen = new Set();
    for (const entry of SETTINGS_SEARCH.filter((e) => !e.host || e.host.every((flag) => !!host?.[flag]))) {
      const key = `${entry.pane}/${entry.label}`;
      assert.ok(!seen.has(key), `${key} is listed twice under ${host?.platform || "no host"}`);
      seen.add(key);
    }
  }
});

test("labels that hold the query come first; hints and synonyms find the rest", () => {
  const all = Object.keys(PANE_FILES);
  const storage = searchSettings("storage", all).map((r) => r.label);
  assert.deepEqual(storage.slice(0, 1), ["Storage"], "the account's own storage first");
  assert.ok(!searchSettings("storage", all).some((r) => ["workspaces", "maintenance"].includes(r.pane)), "storage is Account's alone");
  for (const label of ["Default quota", "Save external PDFs"]) {
    assert.ok(storage.includes(label), `"storage" finds ${label}`);
  }
  assert.equal(searchSettings("enter key", all)[0].label, "Enter makes");
  assert.equal(searchSettings("delete", all).find((r) => r.label === "Delete workspace")?.target, "Your workspaces",
    "a Manage-page setting jumps to the list it sits under");
  assert.ok(searchSettings("microsoft", all).some((r) => r.label === "Translation services"), "the hint is searched");
  // the Zotero section, headed by the account's row, where the links are made
  const zotero = searchSettings("zotero", all).map((r) => `${r.pane}/${r.label}`);
  assert.deepEqual(zotero.slice(0, 3), ["workspaces/Zotero", "workspaces/Zotero account", "workspaces/Link a Zotero library"]);
  assert.equal(searchSettings("clone", all)[0]?.target, "Your workspaces", "a clone is made from the list's New menu");
  // Maintenance › OCR, an admin's: the section, then its rows, the switch of OCR itself first
  const ocr = searchSettings("ocr", all).map((r) => r.label);
  assert.deepEqual(ocr.slice(0, 4), ["OCR", "OCR for scanned PDFs", "Automatic OCR", "OCR jobs at once"]);
  assert.equal(searchSettings("text recognition", all)[0]?.pane, "maintenance");
});

test("an admin-only section is found only by admins (the Server pane is theirs alone)", () => {
  const all = Object.keys(PANE_FILES);
  assert.equal(searchSettings("bucket", all)[0]?.label, "Bucket");
  const member = all.filter((pane) => !["server", "users"].includes(pane));
  assert.ok(!searchSettings("bucket", member).some((r) => r.label === "Bucket"));
  assert.ok(!searchSettings("ocr", member).some((r) => r.pane === "maintenance"), "Maintenance › OCR is an admin's");
});

test("Network proxy, a section of Server, is found by admins, and a row shown only under Manual lands on the Proxy row", () => {
  const all = Object.keys(PANE_FILES);
  const found = searchSettings("socks5", all);
  assert.deepEqual([found[0]?.pane, found[0]?.label], ["server", "Network proxy"]);
  assert.equal(found.find((r) => r.label === "Proxy server")?.target, "Proxy");
  assert.deepEqual(searchSettings("socks5", all.filter((pane) => pane !== "server")), [], "no Server pane, no match");
});

test("an Apple Pencil setting is found only under a native host with its flag (the iPad app)", () => {
  const all = Object.keys(PANE_FILES);
  const labels = (query, opts) => searchSettings(query, all, opts).map((r) => r.label);
  const ipad = (flags) => ({ host: hostCaps({ platform: "ipad", ...flags }) });
  for (const opts of [undefined, {}, { host: null }, ipad({ ink: true })]) {
    assert.deepEqual(labels("squeeze", opts), [], `no host, no Pencil: ${JSON.stringify(opts)}`);
    assert.ok(!labels("haptics", opts).includes("Haptics"));
  }
  assert.deepEqual(labels("squeeze", ipad({ pencil: true })), ["Squeeze"]);
  assert.ok(labels("apple pencil", ipad({ pencil: true })).includes("Double tap"));
  assert.ok(!labels("haptic", ipad({ pencil: true })).includes("Haptics"), "haptics need a host that plays them");
  assert.ok(!labels("haptic", ipad({ haptics: true })).includes("Haptics"), "and its row is in the Apple Pencil section, shown under pencil");
  assert.ok(labels("haptic", ipad({ pencil: true, haptics: true })).includes("Haptics"));
  assert.ok(!labels("pen button", ipad({ pencil: true })).some((l) => /pen button/i.test(l)), "the iPad's rows keep Apple's names");
  // an iPad build that names its gestures: a row for each one it forwards
  assert.deepEqual(labels("squeeze", ipad({ pencil: true, pencilGestures: ["tap"] })), []);
  assert.ok(labels("double tap", ipad({ pencil: true, pencilGestures: ["tap"] })).includes("Double tap"));
  assert.ok(labels("hover", {}).includes("Hover preview"), "a browser's own row is everyone's");
});

test("under any other host the pen section is a stylus's: its buttons, no Apple names, each row where the host forwards its gesture", () => {
  const all = Object.keys(PANE_FILES);
  // the host-only entries a query finds (other panes have buttons too)
  const found = (query, host) => searchSettings(query, all, { host: hostCaps(host) }).filter((r) => r.host).map((r) => `${r.section} › ${r.label}`);
  assert.deepEqual(found("button", ANDROID), ["Stylus › Pen button", "Stylus › Second pen button"]);
  assert.deepEqual(found("haptic", ANDROID), ["Stylus › Haptics"]);
  assert.ok(found("stylus", ANDROID).includes("Stylus › Pen button"));
  for (const query of ["squeeze", "apple", "pencil pro", "ipad", "double tap"]) assert.deepEqual(found(query, ANDROID), [], query);
  assert.deepEqual(found("button", { ...ANDROID, pencilGestures: ["tap"] }), ["Stylus › Pen button"], "a host that forwards one gesture");
  assert.deepEqual(found("button", { ...ANDROID, pencilGestures: [] }), []);
  assert.deepEqual(found("haptic", { ...ANDROID, haptics: false }), [], "no vibrator, no Haptics");
  assert.deepEqual(found("button", { ...ANDROID, pencil: false }), [], "no gestures forwarded, no section");
});

test("deleting a Gamma Cloud account is found at the Gamma Cloud row, whose Visit console leads there; the privacy policy is everyone's", () => {
  const all = Object.keys(PANE_FILES);
  const found = (query, host) => searchSettings(query, all, { host: hostCaps(host) }).map((r) => `${r.pane}/${r.label}`);
  for (const host of [null, IPAD, ANDROID]) {
    assert.ok(found("delete cloud account", host).includes("account/Gamma Cloud"), host?.platform || "no host");
    assert.ok(found("console", host).includes("account/Gamma Cloud"), host?.platform || "no host");
  }
  for (const host of [null, IPAD, ANDROID]) {
    assert.deepEqual(found("privacy", host).slice(0, 1), ["diagnostics/Privacy policy"], host?.platform || "no host");
  }
});

test("Add opened PDFs to the library is found in the desktop app only, which alone reads it", () => {
  const all = Object.keys(PANE_FILES);
  const found = (opts) => searchSettings("opened PDFs library", all, opts).map((r) => r.label);
  assert.ok(found({ desktop: true }).includes("Add opened PDFs to the library"));
  for (const opts of [{}, { host: hostCaps(IPAD) }, { host: hostCaps(ANDROID) }]) {
    assert.ok(!found(opts).includes("Add opened PDFs to the library"), opts.host?.platform || "a browser");
  }
  assert.match(source("SettingsReading.jsx"), /\{IS_DESKTOP \? \(\s*<Toggle\s+icon=\{FolderPlusIcon\}\s+label=\{t\("Add opened PDFs to the library"\)\}/,
    "and its row is drawn there only");
});

test("hostCaps: the platform's words and the gestures a host forwards", () => {
  assert.equal(hostCaps(null), null);
  const ipad = hostCaps(IPAD);
  assert.deepEqual([ipad.apple, ipad.stylus, ipad.pencilTap, ipad.pencilSqueeze], [true, false, true, true], "an iPad without pencilGestures forwards both");
  assert.equal(ipad.pencilPhases, true, "the host's own flags come along");
  const android = hostCaps({ ...ANDROID, pencilGestures: ["squeeze"] });
  assert.deepEqual([android.apple, android.stylus, android.pencilTap, android.pencilSqueeze], [false, true, false, true]);
});

test("Local agents is a pane of its own: its entries open it, and Models keeps the AI services alone", () => {
  const all = Object.keys(PANE_FILES);
  assert.deepEqual(searchSettings("codex", all).slice(0, 1).map((r) => `${r.pane}/${r.label}`), ["agents/Local agents"]);
  // where the rail does not offer it, Codex leads to Integrations, its terminal's way into the library,
  // the pane first, then its section that sets Codex up
  const codex = searchSettings("codex", all.filter((pane) => pane !== "agents")).map((r) => `${r.pane}/${r.label}`);
  assert.deepEqual(codex, ["integrations/Integrations", "integrations/Connect an assistant"]);
  assert.ok(!SETTINGS_SEARCH.some((entry) => entry.pane === "ai" && /\bagents?\b|codex|claude/i.test(`${entry.label} ${entry.keywords}`)),
    "no agent's entry is left under Connections");
  const desktop = (query) => searchSettings(query, all, { desktop: true }).map((r) => `${r.pane}/${r.label}`);
  assert.ok(desktop("directory").includes("agents/Directories"));
  assert.ok(desktop("NAS").includes("agents/Other servers using these agents"));
  assert.ok(desktop("servers this computer answers").includes("agents/Other servers using these agents"), "found by its old name too");
  assert.ok(!searchSettings("directory", all).some((r) => r.label === "Directories"), "the desktop app offers them");
  // Integrations' sections, by what people call them
  assert.deepEqual(searchSettings("token", all).filter((r) => r.pane === "integrations").map((r) => r.label).slice(0, 1), ["New token…"]);
  assert.ok(searchSettings("disconnect", all).some((r) => r.pane === "integrations" && r.label === "Connected apps"));
  // a reset on a section's rule lands on the section
  assert.equal(SETTINGS_SEARCH.find((entry) => entry.label === "Reset pens").target, "Your pens");
});

test("a finger's row is found on a touch screen only, where alone it is drawn; the eraser's choices lead to the pens", () => {
  const all = Object.keys(PANE_FILES);
  const labels = (query, opts) => searchSettings(query, all, opts).map((r) => r.label);
  for (const opts of [undefined, {}, { touch: false }, { host: hostCaps(IPAD) }]) {
    assert.ok(!labels("fingers undo", opts).includes("Undo with fingers"), JSON.stringify(opts));
    assert.ok(!labels("draws with", opts).includes("Draws with"), JSON.stringify(opts));
  }
  assert.ok(labels("fingers undo", { touch: true }).includes("Undo with fingers"));
  assert.ok(labels("pen only finger", { touch: true }).includes("Draws with"));
  assert.ok(labels("hover", {}).includes("Hover preview"), "a pen's and a mouse's rows are everyone's");
  // the strip sets the eraser's two account choices: a search for them lands on Your pens and says where
  for (const query of ["erases", "back to last tool"]) {
    const hit = searchSettings(query, all)[0];
    assert.deepEqual([hit?.pane, hit?.target], ["handwriting", "Your pens"], query);
  }
});
