import test from "node:test";
import assert from "node:assert/strict";
import { normalizePerm, permStates, permissionPreset, presetPermissions, toolsForKind } from "../src/chat/chatSettings.js";
import { resolveSettingsPane, settingsSection } from "../src/settings/settingsNavigation.js";
import { SETTINGS_SEARCH, searchSettings } from "../src/settings/settingsSearch.js";

test("permission presets cover each chat kind's tools, and changes ask unless told otherwise", () => {
  for (const kind of ["folder", "pdf", "notes"]) {
    const read = presetPermissions(kind, "read");
    assert.equal(permissionPreset(kind, read), "read");
    assert.equal(read.block_edit, "off");
    assert.equal(read.read, "allow");
    assert.equal(read.publisher_cookies, "allow");
    assert.equal(permissionPreset(kind, { ...read, publisher_cookies: "off" }), "custom");
    const library = presetPermissions(kind, "library");
    assert.equal(permissionPreset(kind, library), "library");
    assert.equal(library.read, "allow");
    for (const key of ["web_search", "web_read", "publisher_cookies", "block_edit"]) {
      assert.equal(library[key], "off", `read-library turns ${key} off`);
    }
    assert.deepEqual(Object.keys(read), toolsForKind(kind));
    assert.equal(permissionPreset(kind, { ...read, read: "off" }), "custom");
    const ask = presetPermissions(kind, "ask");
    assert.equal(ask.block_edit, "ask");
    assert.equal(ask.web_read, "allow");
    assert.equal(permissionPreset(kind, ask), "ask");
    assert.equal(permissionPreset(kind, presetPermissions(kind, "all")), "all");
    assert.equal(permissionPreset(kind, {}), "ask", "left out, reading is allowed and changes ask");
  }
  assert.equal(presetPermissions("folder", "read").rename, "off");
  assert.equal(presetPermissions("pdf", "all").rename, undefined);
  // Saving papers is a change in every chat; restoring pages the folder chat's.
  assert.equal(presetPermissions("pdf", "read").save, "off");
  assert.equal(presetPermissions("pdf", "ask").save, "ask");
  assert.equal(presetPermissions("pdf", "all").restore, undefined);
  assert.equal(presetPermissions("folder", "all").restore, "allow");
});

test("a stored permission reads as a state", () => {
  assert.equal(normalizePerm("rename", true), "ask", "a change that was on asks now");
  assert.equal(normalizePerm("read", true), "allow");
  assert.equal(normalizePerm("read", false), "off");
  assert.equal(normalizePerm("block_edit", "allow"), "allow");
  assert.equal(normalizePerm("block_edit", undefined), "ask");
  assert.equal(normalizePerm("save", undefined), "ask", "a map stored before a change permission existed asks");
  assert.equal(normalizePerm("web_read", "bogus"), "allow");
  assert.equal(normalizePerm("publisher_cookies", "ask"), "allow", "journal sign-ins are on or off");
  assert.deepEqual(permStates("publisher_cookies"), ["allow", "off"]);
  assert.deepEqual(permStates("rename"), ["allow", "ask", "off"]);
});

test("the deletions take every state, ask by default and are a folder chat's changes", () => {
  for (const key of ["organize_delete", "delete"]) {
    assert.deepEqual(permStates(key), ["allow", "ask", "off"], key);
    assert.equal(normalizePerm(key, "allow"), "allow", key);
    assert.equal(normalizePerm(key, undefined), "ask", key);
    assert.equal(normalizePerm(key, true), "ask", key);
    assert.equal(normalizePerm(key, "off"), "off", key);
  }
  assert.equal(normalizePerm("organize", undefined), "ask");
  assert.equal(normalizePerm("organize", "allow"), "allow");
  const all = presetPermissions("folder", "all");
  assert.equal(all.organize, "allow");
  assert.equal(all.organize_delete, "allow", "Allow all allows the deletions too");
  assert.equal(all.delete, "allow");
  assert.equal(permissionPreset("folder", all), "all");
  assert.equal(presetPermissions("folder", "ask").delete, "ask");
  assert.equal(presetPermissions("folder", "read").organize_delete, "off");
  assert.equal(presetPermissions("pdf", "all").organize, undefined);
  for (const kind of ["pdf", "notes"]) {
    assert.deepEqual(toolsForKind(kind).filter((key) => key.startsWith("organize") || key === "delete"), [],
      `a ${kind} chat has no organize* and no delete`);
  }
});

test("settings search finds controls on nested AI pages without exposing inaccessible management pages", () => {
  const allowed = ["appearance", "reading", "translation", "ai", "assistant", "tools", "account", "maintenance", "diagnostics"];
  assert.equal(searchSettings("translation concurrency", allowed)[0].label, "Parallel requests");
  assert.equal(searchSettings("  FLIP colors  ", allowed)[0].pane, "appearance");
  assert.equal(searchSettings("password", allowed).some((item) => item.pane === "users"), false);
  assert.equal(searchSettings("password", [...allowed, "users"]).some((item) => item.pane === "users"), true);
  assert.deepEqual(searchSettings("   ", allowed), []);
  assert.deepEqual(searchSettings("no-such-setting", allowed), []);
});

test("a section entry point opens its pane at a row the pane has; any other name is a pane's own", () => {
  const sections = { topbar: ["toolbars", "Top bar"], "viewer-tools": ["toolbars", "Viewer tools"], highlighters: ["toolbars", "Text highlighters"],
    "citation-styles": ["citations", "Your styles"], "shared-ai": ["ai", "Shared with everyone"],
    storage: ["account", "Storage"], cloud: ["account", "Gamma Cloud"], publishing: ["account", "Publishing"],
    "cloud-setup": ["users", "Sign in with Gamma Cloud"], "join-requests": ["users", "Waiting to join"], reports: ["users", "Reports"],
    "backup-tasks": ["backups", "Automatic backups"], zotero: ["workspaces", "Zotero"], "synced-workspaces": ["workspaces", "Your workspaces"] };
  for (const [name, [pane, label]] of Object.entries(sections)) {
    assert.equal(resolveSettingsPane(name), pane, name);
    assert.equal(settingsSection(name), label, name);
    // the jump focuses the row whose data-setting is the label: a row's label or a section's title on that pane
    assert.ok(SETTINGS_SEARCH.some((entry) => entry.pane === pane && (entry.label === label || entry.section === label)), `${name}: ${label} on ${pane}`);
  }
  // Customize… on an item: Toolbars at that item's chip (its label), a
  // search entry of the section; an id the bar lacks falls back to the section
  for (const [name, label, section] of [["topbar:search", "Search", "Top bar"], ["viewer-tools:record", "Record audio", "Viewer tools"]]) {
    assert.equal(resolveSettingsPane(name), "toolbars", name);
    assert.equal(settingsSection(name), label, name);
    assert.ok(SETTINGS_SEARCH.some((entry) => entry.pane === "toolbars" && entry.label === label && entry.section === section), name);
  }
  assert.equal(settingsSection("topbar:ghost"), "Top bar");
  assert.equal(resolveSettingsPane("notes:x"), "notes:x", "a colon makes no entry point of another name");
  // the strip's Handwriting settings… names the Handwriting pane itself
  for (const id of ["appearance", "toolbars", "reading", "handwriting", "agents", "ai", "assistant", "tools", "account", "users", "server"]) {
    assert.equal(resolveSettingsPane(id), id);
    assert.equal(settingsSection(id), "");
  }
  // a name no pane has passes through (the dialog shows Appearance for it)
  assert.equal(resolveSettingsPane("notes"), "notes");
  assert.equal(settingsSection("notes"), "");
});

test("every preference declares one scope; the profile carries exactly the account-scoped ones", async () => {
  const { PREFS, ACCOUNT, BROWSER, ACCOUNT_PREFS } = await import("../src/app/prefDefs.js");
  const keys = new Set();
  for (const [name, def] of Object.entries(PREFS)) {
    assert.ok([ACCOUNT, BROWSER].includes(def.scope), `${name} has a scope`);
    assert.ok(def.key.startsWith("gamma-") && !keys.has(def.key), `${name} has its own storage key`);
    keys.add(def.key);
  }
  const account = new Set(ACCOUNT_PREFS);
  // Appearance, reading, library, chat behaviour, budgets and prompts follow the account…
  for (const name of ["theme", "pdfDarkPage", "embAnnots", "translateLang", "enterNewBlock", "searchDetailsPaper",
    "fileLabels", "recentThumbs", "agentEnabled", "agentPerms", "chatEffort", "chatContextChars", "toolRounds",
    "toolRoundsUnlimited", "chatSystem", "inkTools"]) {
    assert.ok(account.has(name), `${name} is account-scoped`);
  }
  // …what describes this device, or names this server's provider entries, stays here.
  for (const name of ["uiScale", "statusBarVisible", "inkPenOnly", "inkEraserMode", "inkEraserSize", "inkLassoMode", "inkLassoPictures", "inkHoverPreview",
    "inkPencilTap", "inkPencilSqueeze", "inkHaptics", "dictationModel"]) {
    assert.ok(!account.has(name), `${name} is browser-scoped`);
  }
  // Imported annotations leave the stored PDF by default, so the blocks are
  // the only copy and a block deleted in Gamma is gone from the exports too.
  assert.equal(PREFS.embAnnots.default, "strip");
});

test("the profile codec keeps valid entries and drops the rest", async () => {
  const { PREFS, ACCOUNT_PREFS, profileOf, readProfile, setterName } = await import("../src/app/prefDefs.js");
  const defaults = Object.fromEntries(Object.entries(PREFS).map(([name, def]) => [name, def.default]));
  const profile = profileOf(defaults);
  assert.deepEqual(Object.keys(profile), ACCOUNT_PREFS);
  assert.deepEqual(readProfile(JSON.parse(JSON.stringify(profile))), profile, "defaults round-trip");
  assert.equal(setterName("pdfDarkPage"), "setPdfDarkPage");
  const read = readProfile({
    theme: "sepia", pdfDarkPage: "yes", translateLang: "xx", translateParallel: 99, toolRounds: 12,
    chatSystem: "Be brief.", uiScale: 1.4, inkTools: "nope", unknownPref: 1,
    agentPerms: { pdf: { block_edit: false, publisher_cookies: false } },
  });
  assert.equal(read.theme, "sepia");
  assert.equal(read.toolRounds, 12);
  assert.equal(read.chatSystem, "Be brief.");
  assert.equal(read.translateParallel, 4, "a count stored under the old 1–32 range is clamped, not dropped");
  for (const dropped of ["pdfDarkPage", "translateLang", "uiScale", "inkTools", "unknownPref"]) {
    assert.ok(!(dropped in read), `${dropped} dropped`);
  }
  // The strip's presets are a list in the profile, checked by the same codec as the stored one.
  const presets = readProfile({ inkTools: [{ id: "a", kind: "pen", color: "#DC2626", size: 4, hidden: true, dash: "dotted" }, { id: "b", kind: "pen", color: "#000000", size: 2 }] }).inkTools;
  assert.deepEqual(presets, [{ id: "a", kind: "pen", color: "#dc2626", size: 4, hidden: true, dash: "dotted" }, { id: "b", kind: "pen", color: "#000000", size: 2 }]);
  assert.equal(read.agentPerms.pdf.block_edit, "off");
  assert.equal(read.agentPerms.pdf.publisher_cookies, "off");
  assert.equal(read.agentPerms.folder.publisher_cookies, "allow", "existing accounts keep connected fetching enabled");
  assert.equal(read.agentPerms.pdf.read, "allow", "missing reading tools are allowed");
  assert.equal(read.agentPerms.folder.rename, "ask", "a missing change asks");
  const legacy = readProfile({ agentPerms: { folder: { rename: true, read: true, move: "allow" } } });
  assert.deepEqual([legacy.agentPerms.folder.rename, legacy.agentPerms.folder.read, legacy.agentPerms.folder.move],
    ["ask", "allow", "allow"], "a change stored as on from before Ask asks; an explicit Allow stays");
  // The relocation's thresholds (the server reads them by these names): a percentage on steps of 5 in
  // 50–100 and a length in 0–60, a value out of range or between steps pulled in, not dropped.
  assert.deepEqual([PREFS.relocateMinMatch.default, PREFS.relocateExactChars.default], [80, 12]);
  for (const [stored, want] of [[83, 85], [82, 80], [30, 50], [120, 100], [100, 100]]) {
    assert.equal(readProfile({ relocateMinMatch: stored }).relocateMinMatch, want, `relocateMinMatch ${stored}`);
  }
  for (const [stored, want] of [[99, 60], [-3, 0], [0, 0], [25, 25]]) {
    assert.equal(readProfile({ relocateExactChars: stored }).relocateExactChars, want, `relocateExactChars ${stored}`);
  }
  assert.ok(!("relocateMinMatch" in readProfile({ relocateMinMatch: "90" })), "a percentage that is no number is dropped");
  // Unlimited rounds is a flag beside the number, which it leaves alone.
  assert.equal(readProfile({ toolRoundsUnlimited: true }).toolRoundsUnlimited, true);
  assert.ok(!("toolRoundsUnlimited" in readProfile({ toolRoundsUnlimited: "yes" })), "a flag that is no boolean is dropped");
  for (const bad of [null, "x", [], 3]) assert.deepEqual(readProfile(bad), {});
  const bytes = JSON.stringify({ value: profileOf({ ...defaults, chatSystem: "p".repeat(12000), agentSystem: "p".repeat(12000) }) }).length;
  assert.ok(bytes < 64 * 1024, "fits the prefs size cap");
});

test("the translated view's language defaults to the browser's when it is on offer", async () => {
  const { defaultTranslateLang } = await import("../src/app/prefDefs.js");
  assert.equal(defaultTranslateLang(["en-GB", "zh-CN"]), "en");
  assert.equal(defaultTranslateLang(["de-AT"]), "de");
  assert.equal(defaultTranslateLang(["zh"]), "zh-CN");
  assert.equal(defaultTranslateLang(["zh-TW"]), "zh-TW");
  assert.equal(defaultTranslateLang(["zh-Hant-HK"]), "zh-TW");
  assert.equal(defaultTranslateLang(["nl-NL", "ja-JP"]), "ja", "the first language on offer");
  assert.equal(defaultTranslateLang(["nl"]), "zh-CN");
  assert.equal(defaultTranslateLang([]), "zh-CN");
});

