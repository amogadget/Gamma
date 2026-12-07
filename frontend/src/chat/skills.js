// Skills in the chat (docs/dev/skills.md): a "/name" mention anywhere in a
// message runs the skill of that name, whose instructions the server puts
// ahead of the message (gamma/skills.py turn_text); one message runs
// several. These are the pure pieces: where the composer's "/" picker opens
// and what it inserts, the skills a message as typed runs (its text is kept
// whole, the mentions in it), the picker's ranking, a message from before
// several read as one now, and how a message reads as text and as a
// conversation's title. The catalog is the account's effective skills
// (chat/useSkills.js effectiveSkills): rows {id, name, description,
// argument_hint, source}.
import { fuzzyIndices } from "../editor/slashCommands.js";
import { T, t } from "../shared/i18n/i18n.js";
import { isQuoteLine } from "./chatQuotes.js";
import { pageMentions } from "./paperMentions.js";

// The built-in skills' descriptions and argument hints
// (gamma/builtin_skills/<name>/SKILL.md), named here so the catalog scanner
// finds them: the server sends the English, and a built-in's row shows them
// translated (skillDescription, skillHint). tests/chatSkills.test.mjs reads
// the shipped files, so a changed line there fails until it is changed here.
export const BUILTIN_TEXT = [
  T("A structured summary of the paper or pages in context — the question, the method, the main results with their evidence, and the limits."),
  T("[focus or length, e.g. 'for a journal club' or 'one paragraph']"),
  T("A referee-style critique of the paper in context — its claims, whether the evidence supports them, weaknesses, and questions for the authors."),
  T("[venue, focus or stance, e.g. 'NeurIPS, focus on the experiments']"),
  T("Walks through one passage, equation or concept of the paper at length and at the level asked for, from first intuition to the details. For a request to be taken through something, not for an ordinary question about the paper."),
  T("[what to explain and for whom, e.g. 'eq. 3 for an undergraduate']"),
];

// The skills one message runs (gamma/skills.py MAX_PER_MESSAGE, Claude
// Code's chain); later mentions are text.
export const MAX_PER_MESSAGE = 6;

// A row's description and argument hint as the picker and Settings show
// them: a built-in's translated, an account's own as written.
const shown = (row, text) => (row?.source === "builtin" ? t(text || "") : text || "");
export const skillDescription = (row) => shown(row, row?.description);
export const skillHint = (row) => shown(row, row?.argument_hint);

// Punctuation that closes a word: what may follow a mention's name, and
// where a pick's replacement stops. A "." closes one only before a blank or
// the end, so "/review/x", "/review-x" and "/review.md" mention no /review.
const CLOSING = ",;:!?)]}\"'”’，。；：！？）、";
const closes = (ch) => CLOSING.includes(ch);
const closesAt = (text, i) => i >= text.length || /\s/.test(text[i]) || closes(text[i])
  || (text[i] === "." && (i + 1 >= text.length || /\s/.test(text[i + 1])));
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// The "/" being typed at the start of a word (the start of a line, or
// after a blank) of a line that is no quote, with a collapsed caret inside
// the word that follows it: {start, end, query, first}, `start` the "/",
// `end` the end of that word, up to a blank or punctuation (what a pick
// replaces), `query` the word up to the caret, `first` whether the "/"
// opens the message; null elsewhere. The query is any run of non-blank
// characters, so a query in another script finds a skill by its
// description.
export function skillAt(text, start, end = start) {
  if (start !== end) return null;
  const line = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
  const before = !isQuoteLine(line) && /(^|\s)\/(\S*)$/.exec(line);
  if (!before) return null;
  const at = start - before[2].length - 1;
  let stop = start;
  while (stop < text.length && !/\s/.test(text[stop]) && !closes(text[stop]) && text[stop] !== ".") stop += 1;
  return { start: at, end: stop, query: before[2], first: !text.slice(0, at).trim() };
}

// The skill picked at `at` (skillAt): "/name" in place of the word, then a
// space unless punctuation follows it, the caret after them.
export function insertSkill(text, at, name) {
  const label = `/${name}`;
  const rest = text.slice(at.end).replace(/^[^\S\n]+/, "");
  const gap = rest && closesAt(rest, 0) && !/^\s/.test(rest) ? "" : " ";
  return { text: text.slice(0, at.start) + label + gap + rest, caret: at.start + label.length + gap.length };
}

// Where `text` mentions a skill of `names`: [{start, end, name}] in order,
// `end` after the name. A mention is "/name" at the start of a word (the
// start of a line, or after a blank) that punctuation, a blank or the end
// closes; never in a quote's line nor in a page's mention.
export function skillMentions(text, names) {
  const wanted = new Set(names || []);
  const out = [];
  let offset = 0;
  for (const line of String(text || "").split("\n")) {
    if (wanted.size && !isQuoteLine(line)) {
      // a page's mention (paperMentions.js): its title is no place for a skill's
      const pages = pageMentions(line).map((m) => [m.start, m.end]);
      for (const m of line.matchAll(/(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)/g)) {
        const start = m.index + m[1].length;
        const end = start + 1 + m[2].length;
        if (wanted.has(m[2]) && closesAt(line, end) && !pages.some(([a, b]) => start > a && start < b)) {
          out.push({ start: offset + start, end: offset + end, name: m[2] });
        }
      }
    }
    offset += line.length + 1;
  }
  return out;
}

// The skills a message as typed runs (the composer's raw text, before
// quotes or anything else go with it; an edited message's text, its quotes
// skipped): [{id, name, args}], a skill once, in the order of the
// mentions, at most MAX_PER_MESSAGE. A name is the message's own skill's
// first (`own`, the skills an edited or queued message ran: an edit keeps
// what it ran, a renamed skill's old name included), else `catalog`'s; an
// unknown "/word" is text. A skill's `args` are the text after its mention
// to the end, without the quotes' lines, the other mentions and the
// punctuation that closed its own, trimmed: what it works on, which the
// message its instructions go ahead of holds as well.
export function skillsIn(raw, catalog = [], own = []) {
  const text = String(raw || "");
  const rows = [...(own || []), ...(catalog || [])];
  const ran = [];
  const mentions = skillMentions(text, rows.map((s) => s.name)).filter((m) => {
    const { id } = rows.find((s) => s.name === m.name);
    if (ran.some((s) => s.id === id)) return true;
    if (ran.length >= MAX_PER_MESSAGE) return false;
    ran.push({ id, name: m.name, from: m.end });
    return true;
  });
  return ran.map(({ id, name, from }) => {
    let args = "";
    let at = from;
    for (const m of mentions.filter((x) => x.start >= from)) {
      args = (args + text.slice(at, m.start)).replace(/[^\S\n]+$/, "");
      at = m.end;
    }
    args += text.slice(at);
    args = args.split("\n").filter((l) => !isQuoteLine(l)).join("\n").trim();
    // The punctuation that closed the mention ("/review, please") is not
    // what it works on.
    return { id, name, args: args.replace(/^[,;:!?.，。；：！？、]+/, "").trim() };
  });
}

// A message as it reads now: {skills, text}, `skills` the ones it ran and
// `text` with their mentions in it. One from before several
// ({skill: {id, name, args}}, its mention cut off the text) reads as that
// one skill with "/name" put back: ahead of its first line that is no
// quote, or after its quotes, or alone (gamma/skills.py of_message;
// tests/shared/skilltitles.json holds both to the same answers). Reads the
// message, never changes it.
export function skillsOf(message) {
  const text = String(message?.text || "");
  if (message?.skills != null) return { skills: Array.isArray(message.skills) ? message.skills : [], text };
  const one = message?.skill;
  if (!one || typeof one !== "object" || !Object.keys(one).length) return { skills: [], text };
  const name = NAME.test(one.name || "") ? one.name : "skill";
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim() && !isQuoteLine(l));
  if (at >= 0) lines[at] = `/${name} ${lines[at].trimStart()}`;
  return { skills: [one], text: at >= 0 ? lines.join("\n") : text.trim() ? `${text.trimEnd()}\n\n/${name}` : `/${name}` };
}

const wordStart = (s, i) => i === 0 || /[\s\-—–(/]/.test(s[i - 1]);
const range = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const UNSPACED = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Thai}/u;
// Where `q` begins a word of `s`, else -1; a query in a script that does
// not set words apart (Chinese, Japanese) matches anywhere in it.
function wordAt(s, q) {
  for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + 1)) if (wordStart(s, i)) return i;
  return UNSPACED.test(q) ? s.indexOf(q) : -1;
}

// How a skill matches the typed query, or null: tiers, best first, its
// name itself, a name it begins, a word of its description as shown, a
// fuzzy match of its name (editor/slashCommands.js fuzzyIndices). `name` /
// `description` are the indices to mark in each.
function skillMatch(row, q) {
  if (row.name.startsWith(q)) return { tier: row.name === q ? 0 : 1, cost: 0, name: range(0, q.length) };
  const shown = skillDescription(row).toLowerCase();
  const at = wordAt(shown, q);
  if (at >= 0) return { tier: 2, cost: at ? 1 : 0, description: range(at, q.length) };
  const fuzzy = fuzzyIndices(row.name, q);
  return fuzzy ? { tier: 3, cost: fuzzy.cost, name: fuzzy.at } : null;
}

// The picker's rows for `query`: every skill in the catalog's order for
// none, else the matches ranked by tier, then cost, then that order, each
// row with its `match`.
export function rankSkills(catalog, query = "") {
  const q = String(query || "").toLowerCase();
  const rows = catalog || [];
  if (!q) return rows.map((row) => ({ ...row, match: null }));
  return rows
    .map((row, i) => [skillMatch(row, q), i, row])
    .filter(([m]) => m)
    .sort(([a, i], [b, j]) => a.tier - b.tier || a.cost - b.cost || i - j)
    .map(([match, , row]) => ({ ...row, match }));
}

// How a message reads outside the model's turn, the same rule as the
// server's (gamma/skills.py display and title; tests/shared/skilltitles.json
// holds both to the same answers). skillText is the whole message, as Copy
// copies it: its text, the mentions in it.
export const skillText = (message) => skillsOf(message).text;

// A conversation's name when the user never gave one, from its first user
// message: its first non-blank line that is not a quote, the mentions in
// it, blanks folded, at most 80 characters.
export function skillTitle(message) {
  const line = skillsOf(message).text.split("\n").find((l) => l.trim() && !isQuoteLine(l)) || "";
  return line.replace(/\s+/g, " ").trim().slice(0, 80);
}
