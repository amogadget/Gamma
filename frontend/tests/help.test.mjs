// The Help topics (src/help/topics/, docs/dev/help.md "Topics"): their shape,
// their groups, the clips their parts play (and that every clip is played),
// their Show me's anchors and commands, their needs, the Settings sections,
// tours and user-guide sections they name; what keeps the (?)
// startup-light and the panel lazy; and the store.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GROUPS, START_TOPIC, TOPICS, topicById, topicsOf } from "../src/help/topics.js";
import { helpBus } from "../src/help/helpBus.js";
import { PANE_LABELS, SECTIONS } from "../src/settings/settingsNavigation.js";
import { SETTINGS_SEARCH } from "../src/settings/settingsSearch.js";
import { TOURS } from "../src/guide/tours/index.js";
import { ANCHORS } from "../src/guide/anchors.js";
import { needHolds } from "../src/guide/triggers.js";
import { parseVersion } from "../src/help/whatsNew.js";
import { APP_COMMANDS } from "../src/app/appCommands.js";
import { guideHeadings } from "../tools/helpClips.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "../src");
const HELP = path.join(SRC, "help");
const GUIDE = path.join(HERE, "../../docs/user_guide/user_guide.md");

const KEYS = new Set(["id", "group", "title", "summary", "keywords", "since", "needs", "parts", "show", "tour", "settings", "tryIt",
  "guide", "related", "shortcuts"]);
const PART_KEYS = new Set(["clip", "title", "steps", "since"]);
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.jsx?$/.test(name)) out.push(p);
  }
  return out;
}

// docs/user_guide/user_guide.md's heading ids, by the slug the site and
// docs/user_guide/help.md use (tools/helpClips.mjs guideHeadings).
const headings = () => new Set(guideHeadings(fs.readFileSync(GUIDE, "utf8")).keys());

test("every topic file is a topic of the list, once, with the shape Help draws", () => {
  const files = fs.readdirSync(path.join(HELP, "topics")).filter((f) => f.endsWith(".js")).map((f) => f.replace(/\.js$/, "")).sort();
  assert.deepEqual(TOPICS.map((topic) => topic.id).sort(), files, "topics.js lists every file of topics/, each once");
  assert.equal(new Set(TOPICS.map((topic) => topic.id)).size, TOPICS.length, "ids are unique");
  for (const topic of TOPICS) {
    const where = `topic ${topic.id}`;
    for (const key of Object.keys(topic)) assert.ok(KEYS.has(key), `${where}: unknown field ${key}`);
    assert.match(topic.id, /^[a-z]+(-[a-z]+)*$/, `${where}: a kebab-case id`);
    assert.ok(nonEmpty(topic.title) && nonEmpty(topic.summary), `${where}: a title and a summary`);
    assert.ok(Array.isArray(topic.parts), `${where}: parts`);
    if (topic.shortcuts) assert.equal(topic.parts.length, 0, `${where}: the shortcut list stands in for parts`);
    else assert.ok(topic.parts.length >= 1 && topic.parts.length <= 3, `${where}: 1-3 parts`);
    if ("since" in topic) assert.ok(parseVersion(topic.since), `${where}: since is a version`);
    for (const [i, part] of topic.parts.entries()) {
      for (const key of Object.keys(part)) assert.ok(PART_KEYS.has(key), `${where} part ${i}: unknown field ${key}`);
      if ("since" in part) assert.ok(parseVersion(part.since), `${where} part ${i}: since is a version`);
      assert.ok(nonEmpty(part.clip) && nonEmpty(part.title), `${where} part ${i}: a clip and a title`);
      assert.ok(Array.isArray(part.steps) && part.steps.length >= 2 && part.steps.length <= 4, `${where} part ${i}: 2-4 steps`);
      for (const step of part.steps) {
        assert.ok(nonEmpty(step.text), `${where} part ${i}: a step's text`);
        if ("beat" in step) assert.ok(Number.isInteger(step.beat) && step.beat >= 0, `${where} part ${i}: a beat is an index`);
      }
    }
    for (const id of topic.related || []) assert.ok(topicById(id) && id !== topic.id, `${where}: related ${id}`);
    if ("tryIt" in topic) assert.ok(["welcome", "sketchbook"].includes(topic.tryIt), `${where}: tryIt`);
  }
});

test("the groups are Help's seven, each with topics, and only Start here is in none", () => {
  assert.deepEqual(GROUPS.map((group) => group.id), ["read", "notes", "ai", "files", "library", "together", "account"]);
  for (const group of GROUPS) {
    assert.ok(nonEmpty(group.label), group.id);
    assert.ok(topicsOf(group.id).length > 0, `${group.id} has topics`);
  }
  const ids = new Set(GROUPS.map((group) => group.id));
  for (const topic of TOPICS) {
    if (topic.id === START_TOPIC) assert.equal(topic.group, null, "Start here is no group's");
    else assert.ok(ids.has(topic.group), `${topic.id}: group ${topic.group}`);
  }
});

const drawnClips = () => new Set(fs.readdirSync(path.join(HELP, "clips")).filter((f) => f.endsWith(".svg")).map((f) => f.replace(/\.svg$/, "")));

test("every part plays a clip that is drawn", () => {
  const drawn = drawnClips();
  for (const topic of TOPICS) {
    for (const part of topic.parts) {
      assert.ok(drawn.has(part.clip), `${topic.id}: no src/help/clips/${part.clip}.svg`);
      // a step's beat is one of its clip's (data-beats on the clip's root)
      const svg = fs.readFileSync(path.join(HELP, "clips", `${part.clip}.svg`), "utf8");
      const beats = (svg.match(/<svg\b[^>]*\bdata-beats="([^"]*)"/)?.[1] || "").trim().split(/\s+/).filter(Boolean);
      for (const step of part.steps) {
        if ("beat" in step) assert.ok(step.beat < beats.length, `${topic.id}: ${part.clip} has no beat ${step.beat}`);
      }
    }
  }
});

// A clip nothing plays is dead weight in the lazy chunk and a docs copy no
// page shows: each is a topic part's, a kept tour step's (`media`) or a
// welcome-deck slide's.
test("every clip is played by a topic part, a tour step or a welcome slide", () => {
  const used = new Set(TOPICS.flatMap((topic) => topic.parts.map((part) => part.clip)));
  for (const tour of Object.values(TOURS)) {
    for (const step of tour.steps) {
      if (step.media) used.add(step.media);
      for (const slide of step.slides || []) used.add(slide.media);
    }
  }
  assert.deepEqual([...drawnClips()].filter((id) => !used.has(id)), [], "clips in src/help/clips/ that nothing plays");
});

// Show me rings real controls: each step's anchor is registered (the
// browser suite checks the registry against the DOM), the command it runs
// first to bring the anchor up is an app command, and some topic's show
// plays a scene (guide.test validates every scene; tours keep none now).
test("a topic's Show me points at registered anchors and runs app commands", () => {
  const commands = new Set(APP_COMMANDS.map((command) => command.id));
  let scenes = 0;
  for (const topic of TOPICS) {
    for (const [i, step] of (topic.show?.steps || []).entries()) {
      const where = `${topic.id} show step ${i}`;
      assert.ok(ANCHORS[step.anchor], `${where}: unregistered anchor ${step.anchor}`);
      if (step.phoneAnchor) assert.ok(ANCHORS[step.phoneAnchor], `${where}: unregistered phoneAnchor ${step.phoneAnchor}`);
      if (step.open) assert.ok(commands.has(step.open), `${where}: open ${step.open} is not an app/appCommands.js command`);
      if (step.scene) scenes++;
    }
  }
  assert.ok(scenes > 0, "some topic's Show me plays a scene");
});

// A `needs` line is met, unmet, or neither: a fact this client cannot know
// (the Connector in the desktop app, the AI service before it answers) is
// undefined, and the line then shows no ✓, no — and no "Not yet:".
test("a need holds, fails, or is unknown while its fact is", () => {
  const facts = { desktop: true, guest: false, aiConfigured: undefined };
  assert.equal(needHolds("desktop", facts), true);
  assert.equal(needHolds("!desktop", facts), false);
  assert.equal(needHolds("guest", facts), false);
  assert.equal(needHolds("!guest", facts), true);
  assert.equal(needHolds("aiConfigured", facts), undefined, "a fact still unknown");
  assert.equal(needHolds("!connectorHere", facts), undefined, "a fact this client has not got");
  assert.equal(needHolds("", facts), undefined, "no fact to test");
  assert.equal(needHolds("desktop", null), undefined, "no facts at all");
});

test("a topic's Settings, tour and user-guide section exist", () => {
  const sections = headings();
  for (const topic of TOPICS) {
    assert.ok(sections.has(topic.guide), `${topic.id}: no heading "${topic.guide}" in docs/user_guide/user_guide.md`);
    if (topic.tour) {
      assert.ok(TOURS[topic.tour], `${topic.id}: tour ${topic.tour}`);
      assert.ok(!TOURS[topic.tour].hint, `${topic.id}: ${topic.tour} is a tip, not a tour`);
    }
    if (!topic.settings) continue;
    const entry = SECTIONS[topic.settings];
    assert.ok(entry, `${topic.id}: settings "${topic.settings}" is not a settingsNavigation.js SECTIONS key`);
    const [pane, label] = entry;
    assert.ok(PANE_LABELS[pane], `${topic.id}: ${pane} is a pane`);
    // the jump lands on a section or a row that pane has (as Settings search's entries name them)
    if (label) assert.ok(SETTINGS_SEARCH.some((e) => e.pane === pane && (e.label === label || e.section === label)), `${topic.id}: ${label} on ${pane}`);
  }
});

test("the (?) stays light: its modules import only the titles and the store", () => {
  const imports = (file) => [...fs.readFileSync(path.join(HELP, file), "utf8").matchAll(/^import\s.*?from\s+"([^"]+)";|^import\s+"([^"]+)";/gm)]
    .map((m) => m[1] || m[2]);
  assert.deepEqual(imports("helpBus.js"), [], "the store imports nothing");
  assert.deepEqual(imports("titles.js"), ["../shared/i18n/i18n.js"]);
  // the topics load with the lazy surfaces alone (each topic file reads titles.js)
  const LAZY = new Set(["help/HelpHome.jsx", "help/HelpTopic.jsx", "help/WhatsNewView.jsx", "help/HelpPanel.jsx", "help/HelpCard.jsx"]);
  for (const file of walk(SRC)) {
    const at = path.relative(SRC, file).split(path.sep).join("/");
    const text = fs.readFileSync(file, "utf8");
    if (/from\s+"[^"]*help\/topics(?:\.js)?"|from\s+"\.\/topics(?:\.js)?"/.test(text)) assert.ok(LAZY.has(at), `${at} imports the topics`);
  }
});

test("the store: a (?) opens Help on its topic, F1 toggles it, Help docks in Settings' column while there is one", () => {
  const seen = [];
  const off = helpBus.subscribe(() => seen.push(helpBus.getSnapshot()));
  try {
    helpBus.open("synced-folders", 1, null);
    let s = helpBus.getSnapshot();
    assert.deepEqual([s.open, s.topic, s.part, s.search, s.hostEl, s.docked], [true, "synced-folders", 1, false, null, false]);
    assert.ok(helpBus.showing("synced-folders") && !helpBus.showing("zotero"));
    helpBus.go(null);
    assert.equal(helpBus.getSnapshot().topic, null, "back to Help's home");
    // F1 with the focus outside Help (no panel here): the focus is asked for, Help stays
    const asked = helpBus.getSnapshot().focus;
    helpBus.key();
    assert.ok(helpBus.getSnapshot().open && helpBus.getSnapshot().focus === asked + 1);
    helpBus.close();
    assert.equal(helpBus.getSnapshot().open, false);
    helpBus.key();
    s = helpBus.getSnapshot();
    assert.ok(s.open && s.search && !s.topic, "F1 opens Help's home, its search to focus");
    // Settings' column: Help docks in it, and floats again once it goes
    const column = {};
    helpBus.setHost(column);
    assert.deepEqual([helpBus.getSnapshot().hostEl, helpBus.getSnapshot().docked], [column, true]);
    helpBus.setPhone(true);
    assert.equal(helpBus.getSnapshot().docked, false, "a phone's Help is a full panel");
    helpBus.setPhone(false);
    helpBus.setHost(null);
    assert.deepEqual([helpBus.getSnapshot().open, helpBus.getSnapshot().hostEl, helpBus.getSnapshot().docked], [true, null, false]);
  } finally {
    off();
    helpBus.close();
  }
  assert.ok(seen.length > 5, "each change is told");
});

test("the store: the open Settings dialog tells Help its pane and panes, and takes Help's jumps", () => {
  let renders = 0;
  const off = helpBus.subscribe(() => { renders += 1; });
  try {
    assert.equal(helpBus.goSettings("appearance", "Theme"), false, "no dialog, no jump");
    const went = [];
    const go = (...args) => went.push(args);
    helpBus.setSettings({ pane: "chat", panes: ["appearance", "assistant"], go });
    assert.deepEqual([helpBus.getSnapshot().settingsPane, helpBus.getSnapshot().settingsPanes], ["chat", ["appearance", "assistant"]]);
    const before = renders;
    helpBus.setSettings({ pane: "chat", panes: ["appearance", "assistant"], go: (...args) => went.push(["new", ...args]) });
    assert.equal(renders, before, "the same pane and panes: no render (the dialog's go is new each render)");
    assert.equal(helpBus.goSettings("appearance", "Theme"), true);
    assert.deepEqual(went, [["new", "appearance", "Theme"]], "the latest go is called");
    helpBus.setSettings(null);
    assert.deepEqual([helpBus.getSnapshot().settingsPane, helpBus.getSnapshot().settingsPanes], [null, null]);
    assert.equal(helpBus.goSettings("appearance"), false);
  } finally {
    off();
    helpBus.setSettings(null);
  }
});

// The panel (src/help/HelpPanel.jsx and its views) is a lazy surface:
// nothing imports it but App's lazySurface, and what it brings stays out of
// the first screen's graph: its own search (search.js, which imports
// nothing), Settings' search catalog only by import() once a word is typed
// (HelpHome.jsx), never App itself.
const PANEL = ["HelpPanel.jsx", "HelpHome.jsx", "HelpTopic.jsx", "WhatsNewView.jsx", "HelpShortcuts.jsx", "panelKit.jsx"];
test("the panel loads lazily and brings nothing into the first screen", () => {
  for (const file of PANEL) {
    const text = fs.readFileSync(path.join(HELP, file), "utf8");
    const statics = [...text.matchAll(/^import\s[^;]*?from\s+"([^"]+)";|^import\s+"([^"]+)";/gm)].map((m) => m[1] || m[2]);
    for (const forbidden of ["../app/App.jsx", "../main.jsx", "../settings/settingsSearch.js", "../settings/SettingsDialog.jsx"]) {
      assert.ok(!statics.includes(forbidden), `${file} imports ${forbidden}`);
    }
  }
  assert.match(fs.readFileSync(path.join(HELP, "HelpHome.jsx"), "utf8"), /import\("\.\.\/settings\/settingsSearch\.js"\)/,
    "Settings' catalog comes by import()");
  const search = fs.readFileSync(path.join(HELP, "search.js"), "utf8");
  assert.doesNotMatch(search, /^import\s/m, "search.js imports nothing");
  for (const file of walk(SRC)) {
    const at = path.relative(SRC, file).split(path.sep).join("/");
    if (at.startsWith("help/") && PANEL.includes(at.slice(5))) continue;
    const text = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(text, /^import\s[^;]*?from\s+"[^"]*(?:HelpPanel|HelpHome|HelpTopic|WhatsNewView|panelKit)(?:\.jsx)?";/m,
      `${at} imports the panel statically`);
  }
  const app = fs.readFileSync(path.join(SRC, "app/App.jsx"), "utf8");
  assert.match(app, /lazySurface\(\(\) => import\("\.\.\/help\/HelpPanel\.jsx"\)\)/, "App mounts it as a lazy surface");
});

// Help's home gives each topic a mark on its row's disc (panelKit.jsx
// TOPIC_ICONS); one with none takes its group's, which every group has.
test("every topic has its mark on Help's home, and every mark a topic", () => {
  const panel = fs.readFileSync(path.join(HELP, "panelKit.jsx"), "utf8");
  const block = (name) => panel.match(new RegExp(String.raw`const ${name} = \{([\s\S]*?)\};`))?.[1] || "";
  const keys = (text) => [...text.matchAll(/(?:"([a-z-]+)"|\b([a-z][a-zA-Z]*)):\s*[A-Z]\w*Icon/g)].map((m) => m[1] || m[2]);
  const marks = keys(block("TOPIC_ICONS"));
  assert.deepEqual(marks.filter((id) => !topicById(id)), [], "a mark for a topic that is gone");
  assert.deepEqual(TOPICS.map((topic) => topic.id).filter((id) => !marks.includes(id)), [], "a topic without its own mark");
  assert.deepEqual(keys(block("GROUP_ICONS")).sort(), GROUPS.map((group) => group.id).sort(), "a mark per group");
});

// The steps light by their part's clock in CSS alone (help.css): the
// clock's --m-t and --m-len, each step's beat as --m-at and the next one's
// as --m-next (HelpTopic.jsx Part; the clip's len for the last), so at rest
// (--m-t at 1) every step is plain.
test("the steps read their part's clock, and at rest none is lit", () => {
  const css = fs.readFileSync(path.join(HELP, "help.css"), "utf8");
  // .helpStep's own declarations, worked out as the browser does: var() with
  // its fallback, calc() as brackets, clamp() and min()
  const rule = css.match(/\.helpStep \{([^}]*)\}/)?.[1] || "";
  const decl = (name) => rule.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1];
  const ORDER = ["--m-now", "--step-reached", "--step-lit"];
  for (const name of ORDER) assert.ok(decl(name), `.helpStep sets ${name}`);
  const clamp = (lo, v, hi) => Math.min(Math.max(lo, v), hi);
  const lit = (now, at, next) => {
    const vars = { "--m-t": now / len, "--m-len": len, "--m-at": at, "--m-next": next };
    for (const name of ORDER) {
      const expr = decl(name).replace(/calc\(/g, "(")
        .replace(/var\((--[\w-]+)(?:,\s*([^)]+))?\)/g, (_, v, fallback) => `(${vars[v] ?? fallback})`);
      vars[name] = Function("clamp", "min", `return ${expr};`)(clamp, Math.min);
    }
    return vars["--step-lit"];
  };
  // at rest: now = len; the last step goes out at len, every other one earlier
  const beats = [0.9, 1.6, 2.35], len = 4.8;
  const nexts = [...beats.slice(1), len];
  assert.deepEqual(beats.map((at, i) => lit(len, at, nexts[i])), [0, 0, 0], "the still: none lit");
  assert.deepEqual(beats.map((at, i) => lit(2, at, nexts[i]) > 0.99), [false, true, false], "mid-clip: the step whose beat came last");
});
