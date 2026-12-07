// Skills in the chat (chat/skills.js): where "/" opens the picker, what a
// pick inserts, which skills a message as typed runs and with what
// arguments, the picker's ranking, how a message reads as text and as a
// title, one from before several included (tests/shared/skilltitles.json
// holds gamma/skills.py to the same answers), and the built-ins' words the
// catalog translates.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { BUILTIN_TEXT, insertSkill, MAX_PER_MESSAGE, rankSkills, skillAt, skillsIn, skillsOf, skillText, skillTitle } from "../src/chat/skills.js";
import { actionSummary } from "../src/chat/agentSteps.js";

const SHARED = JSON.parse(readFileSync(new URL("../../tests/shared/skilltitles.json", import.meta.url), "utf8"));
const BUILTINS = new URL("../../backend/gamma/builtin_skills/", import.meta.url);

const catalog = [
  { id: "a1", name: "referee", description: "Write a referee report", argument_hint: "", source: "account" },
  { id: "builtin:review", name: "review", description: "A referee-style critique of the paper", source: "builtin" },
  { id: "builtin:summarize", name: "summarize", description: "A structured summary of the paper", source: "builtin" },
  { id: "a2", name: "translate-zh", description: "把论文段落翻译成中文", source: "account" },
];
const ran = (raw, own) => skillsIn(raw, catalog, own).map((s) => `${s.name}:${s.args}`);

test("the picker opens for a / at the start of any word of a line that is no quote, the caret in the word after it", () => {
  assert.deepEqual(skillAt("/su", 3), { start: 0, end: 3, query: "su", first: true });
  assert.deepEqual(skillAt("  /", 3), { start: 2, end: 3, query: "", first: true });
  assert.deepEqual(skillAt("/sum rest", 2), { start: 0, end: 4, query: "s", first: true }, "a pick replaces the whole word");
  assert.deepEqual(skillAt("/总结", 3), { start: 0, end: 3, query: "总结", first: true });
  assert.deepEqual(skillAt("Can you /su", 11), { start: 8, end: 11, query: "su", first: false }, "mid-message");
  assert.deepEqual(skillAt("a\n/b", 4), { start: 2, end: 4, query: "b", first: false }, "a line's start");
  assert.deepEqual(skillAt("x /su, then", 5), { start: 2, end: 5, query: "su", first: false }, "the word ends at punctuation");
  for (const [text, at] of [["and/su", 6], ["(/su", 4], ["> a /su", 7], ["/sum rest", 9], ["/sum ", 5]]) assert.equal(skillAt(text, at), null, text);
  assert.equal(skillAt("/sum", 1, 3), null, "not over a selection");
});

test("a pick puts /name in place of the word, a space after it unless punctuation follows, the caret after them", () => {
  assert.deepEqual(insertSkill("/su", skillAt("/su", 3), "summarize"), { text: "/summarize ", caret: 11 });
  const text = "/sm   eq. 3";
  assert.deepEqual(insertSkill(text, skillAt(text, 3), "summarize"), { text: "/summarize eq. 3", caret: 11 });
  const mid = "first /su, then";
  assert.deepEqual(insertSkill(mid, skillAt(mid, 9), "summarize"), { text: "first /summarize, then", caret: 16 });
});

test("a message runs every skill it mentions by a catalog name, once each, in the order of the mentions", () => {
  assert.deepEqual(skillsIn("/summarize  for a journal club \n", catalog),
    [{ id: "builtin:summarize", name: "summarize", args: "for a journal club" }], "at the start, as before several");
  assert.deepEqual(ran("Can you /review eq. 3 for a referee?"), ["review:eq. 3 for a referee?"], "mid-message");
  assert.deepEqual(ran("/summarize /review for a journal club"), ["summarize:for a journal club", "review:for a journal club"],
    "skills in a row share what follows");
  assert.deepEqual(ran("/summarize the methods and /review the rest, then /summarize again."),
    ["summarize:the methods and the rest, then again.", "review:the rest, then again."], "a skill runs once; the others' mentions leave its arguments");
  assert.deepEqual(ran("first /review, please"), ["review:please"], "the punctuation that closed the mention");
  assert.deepEqual(ran("for a journal club, /summarize"), ["summarize:"]);
  assert.deepEqual(ran("> a /review\n\nwhy /review\n> tail"), ["review:"], "a quote's lines are no mention and no argument");
  for (const raw of ["/usr/bin/env", "/ 2", "/reviews", "/Review", "and/review", "(/review)", "[doc](/review)", "/review/x",
    "/review.md", "@“Notes /review” here", "`/review`"]) {
    assert.deepEqual(skillsIn(raw, catalog), [], raw);
  }
  assert.deepEqual(skillsIn("/review x", []), [], "an unknown catalog runs none");
  const many = Array.from({ length: MAX_PER_MESSAGE + 1 }, (_, i) => ({ id: `s${i}`, name: `s${i}` }));
  assert.equal(skillsIn(many.map((s) => `/${s.name}`).join(" "), many).length, MAX_PER_MESSAGE, "at most MAX_PER_MESSAGE");
});

test("an edited message keeps the skills it ran by name, a renamed one's old name included, before the catalog's", () => {
  const own = [{ id: "a9", name: "review", args: "old" }, { id: "a8", name: "old-name", args: "" }];
  assert.deepEqual(skillsIn("/review new words /old-name", catalog, own).map((s) => s.id), ["a9", "a8"]);
  assert.deepEqual(skillsIn("/summarize now", catalog, own).map((s) => s.id), ["builtin:summarize"], "a new mention reads the catalog");
});

test("a message from before several reads with its mention, never changed", () => {
  const message = { skill: { id: "builtin:review", name: "review", args: "x" }, text: "x" };
  assert.deepEqual(skillsOf(message), { skills: [message.skill], text: "/review x" });
  assert.deepEqual(message, { skill: { id: "builtin:review", name: "review", args: "x" }, text: "x" });
});

test("the ranking: a name it begins, then a word of the description, then a fuzzy name", () => {
  const names = (q) => rankSkills(catalog, q).map((r) => r.name);
  assert.deepEqual(names(""), ["referee", "review", "summarize", "translate-zh"], "every skill in the catalog's order");
  assert.deepEqual(names("re"), ["referee", "review"]);
  assert.deepEqual(names("review"), ["review"]);
  assert.deepEqual(names("refer"), ["referee", "review"], "review's description has a word that begins with it");
  assert.deepEqual(names("sz"), ["summarize"], "fuzzy on the name");
  assert.deepEqual(names("翻译"), ["translate-zh"], "a query in Chinese finds a word inside a description");
  assert.deepEqual(names("xyz"), []);
  const [top] = rankSkills(catalog, "struct");
  assert.equal(top.name, "summarize");
  assert.deepEqual(top.match.description, [2, 3, 4, 5, 6, 7], "the letters to mark");
});

test("a message reads as the server's display and title read it", () => {
  for (const { message, skills, display, title } of SHARED.cases) {
    assert.deepEqual(skillsOf(message).skills.map((s) => s.id), skills, `skills of ${JSON.stringify(message)}`);
    assert.equal(skillText(message), display, `display of ${JSON.stringify(message)}`);
    assert.equal(skillTitle(message), title, `title of ${JSON.stringify(message)}`);
  }
});

// A front matter key's value as gamma/skills.py parse_skill_md reads the
// shipped files' (plain or double-quoted, on one line).
const frontKey = (text, key) => {
  const value = new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(text.split(/^---$/m)[1])?.[1].trim() ?? "";
  return /^".*"$/.test(value) ? JSON.parse(value) : value;
};

test("every shipped built-in's description and argument hint is a catalog string", () => {
  const folders = readdirSync(BUILTINS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(folders.length, "built-in skills ship");
  for (const name of folders) {
    const text = readFileSync(new URL(`${name}/SKILL.md`, BUILTINS), "utf8");
    for (const key of ["description", "argument-hint"]) {
      const value = frontKey(text, key);
      if (value) assert.ok(BUILTIN_TEXT.includes(value), `${name}'s ${key} is in BUILTIN_TEXT: ${value}`);
    }
  }
});

test("a skill the agent failed to load reads as its error", () => {
  const failed = { kind: "skill", tool: "load_skill", args: { name: "nope" }, error: true, summary: "error: no skill nope" };
  assert.equal(actionSummary(failed), "error: no skill nope");
});
