// Where the (?) buttons and "Learn more" links stand (docs/dev/help.md "The
// (?) button and Learn more"): every topic (and part) one names is a Help
// topic's; in Settings they stay scarce, a pane's head carrying its own
// topic as Learn more and at most one (?) besides it, on a section whose
// topic is not the pane's.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { topicById } from "../src/help/topics.js";
import { PANE_LABELS } from "../src/settings/settingsNavigation.js";
import { SETTINGS_SEARCH } from "../src/settings/settingsSearch.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "../src");
const SETTINGS = path.join(SRC, "settings");

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.jsx?$/.test(name)) out.push(p);
  }
  return out;
}

// The opening tags `<Name …>` of a file, each with its attributes' text,
// read past braces, strings and arrows (`=>` inside an attribute's braces).
function openingTags(text, names) {
  const tags = [];
  const start = new RegExp(`<(${names.join("|")})\\b`, "g");
  for (const m of text.matchAll(start)) {
    let depth = 0, quote = "", i = m.index + m[0].length;
    for (; i < text.length; i++) {
      const c = text[i];
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
      // a comment inside braces ({/* the link's key */}) holds no string
      if (depth > 0 && c === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i + 2) + 1; continue; }
      if (depth > 0 && c === "/" && text[i + 1] === "/") { i = text.indexOf("\n", i); continue; }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    tags.push({ name: m[1], attrs: text.slice(m.index + m[0].length, i), line: text.slice(0, m.index).split("\n").length });
  }
  return tags;
}

// An attribute's value: "…" or {…} (balanced), else null.
function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}=`).exec(attrs);
  if (!m) return null;
  let i = m.index + m[0].length;
  if (attrs[i] === '"') return attrs.slice(i, attrs.indexOf('"', i + 1) + 1);
  if (attrs[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < attrs.length; j++) {
    if (attrs[j] === "{") depth++;
    else if (attrs[j] === "}" && --depth === 0) return attrs.slice(i, j + 1);
  }
  return null;
}

// The topics (and parts) a `help=` or `topic=` value names: "id",
// {{ topic: "id", part: n }}, or an expression choosing among quoted ids.
function namedTopics(value) {
  if (!value) return [];
  const object = /^\{\{\s*topic:\s*"([^"]+)"(?:\s*,\s*part:\s*(\d+))?\s*\}\}$/.exec(value);
  if (object) return [{ topic: object[1], part: object[2] === undefined ? null : Number(object[2]) }];
  return [...value.matchAll(/"([^"]+)"/g)].map((m) => ({ topic: m[1], part: null }));
}

// A settings element's title or label, when it is a literal t("…").
const literal = (value) => /^\{t\("([^"]+)"\)\}$/.exec(value || "")?.[1] || null;
const PANE_BY_LABEL = Object.fromEntries(Object.entries(PANE_LABELS).map(([pane, label]) => [label, pane]));

// Every (?) and Learn more of Settings: {pane, kind ("head" | "section"),
// name, topic, at}.
function settingsPlacements() {
  const found = [];
  for (const file of walk(SETTINGS)) {
    const text = fs.readFileSync(file, "utf8");
    for (const tag of openingTags(text, ["PaneHead", "Section"])) {
      const help = attr(tag.attrs, "help");
      if (!help) continue;
      const at = `${path.relative(SRC, file)}:${tag.line}`;
      const name = literal(attr(tag.attrs, "title"));
      assert.ok(name, `${at}: a ${tag.name} with help has a literal t("…") title, to tell its pane`);
      let pane;
      if (tag.name === "PaneHead") {
        pane = PANE_BY_LABEL[name];
        assert.ok(pane, `${at}: PaneHead "${name}" is no pane's rail label (settingsNavigation.js PANE_LABELS)`);
      } else {
        // the pane Settings search files the section under
        const panes = new Set(SETTINGS_SEARCH.filter((e) => e.section === name || e.label === name).map((e) => e.pane));
        assert.equal(panes.size, 1, `${at}: "${name}" should be in exactly one pane's search entries, is in ${[...panes].join(", ") || "none"}`);
        [pane] = panes;
      }
      for (const { topic } of namedTopics(help)) {
        found.push({ pane, kind: tag.name === "PaneHead" ? "head" : "section", name, topic, at });
      }
    }
  }
  return found;
}

test("every (?), Learn more and opener names a Help topic, at a part it has", () => {
  const named = [];
  for (const file of walk(SRC)) {
    const text = fs.readFileSync(file, "utf8");
    const at = path.relative(SRC, file);
    for (const tag of openingTags(text, ["[A-Z][A-Za-z]*"])) {
      const direct = tag.name === "HelpButton" || tag.name === "HelpLink";
      const key = direct ? "topic" : "help";
      const value = attr(tag.attrs, key);
      // the kits pass a variable on (help={help}); only quoted ids are placements
      if (!value || !/"/.test(value)) continue;
      const part = direct ? /^\{(\d+)\}$/.exec(attr(tag.attrs, "part") || "")?.[1] : undefined;
      for (const one of namedTopics(value)) {
        named.push({ ...one, part: part === undefined ? one.part : Number(part), at: `${at}:${tag.line} <${tag.name} ${key}>` });
      }
    }
    // code that opens Help on a topic: helpBus.open("…"), a service's openHelp("…")
    for (const m of text.matchAll(/\b(?:helpBus\.open|openHelp\??\.?)\(\s*"([^"]+)"/g)) {
      named.push({ topic: m[1], part: null, at: `${at}:${text.slice(0, m.index).split("\n").length}` });
    }
  }
  assert.ok(named.length >= 20, `the placements are found (${named.length})`);
  assert.ok(named.some(({ at }) => at.startsWith("guide")), "the finish card opens a topic");
  for (const { topic, part, at } of named) {
    const entry = topicById(topic);
    assert.ok(entry, `${at}: no Help topic "${topic}"`);
    if (part !== null) assert.ok(part >= 0 && part < entry.parts.length, `${at}: "${topic}" has no part ${part}`);
  }
});

test("Settings: a pane's head has Learn more for its topic, and at most one (?) besides, on another topic", () => {
  const placements = settingsPlacements();
  const panes = new Map();
  for (const p of placements) {
    if (!panes.has(p.pane)) panes.set(p.pane, { head: [], rest: [] });
    panes.get(p.pane)[p.kind === "head" ? "head" : "rest"].push(p);
  }
  assert.ok(panes.size >= 9, "the panes with help are found");
  for (const [pane, { head, rest }] of panes) {
    assert.ok(head.length <= 1, `${pane}: one Learn more at most (${head.map((p) => p.at).join(", ")})`);
    assert.ok(rest.length <= 1, `${pane}: at most one (?) besides the head's Learn more, has ${rest.map((p) => `${p.name} (${p.at})`).join(", ")}`);
    for (const p of rest) {
      assert.notEqual(p.topic, head[0]?.topic, `${p.at}: the (?) on "${p.name}" opens ${p.topic}, the topic the ${pane} pane's Learn more opens`);
    }
  }
});
