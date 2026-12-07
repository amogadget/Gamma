// Help's search (docs/dev/help.md "Search"): pure, so node tests it
// (tests/helpSearch.test.mjs). It imports nothing; HelpPanel hands it the
// topics, the tips, the shortcuts and a Settings search to ask.
//
// searchHelp(query, sources) → { topics, tips, shortcuts, settings, total }
//   topics     the topics every word of the query is found in, in the
//              interface's language or in English: a match in the title
//              first (a title that starts with the first word ahead), then
//              the title with the keywords, then with the
//              summary, then anywhere in the parts (their titles, their
//              steps); each tier in Help's order
//   tips       the tips (hints with a topic) whose one sentence holds
//              every word
//   shortcuts  the commands with a key whose name, group or keys hold every
//              word (Mod reads as Ctrl, Cmd and ⌘)
//   settings   what `sources.settings(query)` answers (settingsSearch.js
//              searchSettings over the panes the account may open)
// `translate` is i18n's t (identity in a test). Each list is cut at its
// limit; `total` counts what is shown.
const fold = (text) => String(text || "").toLocaleLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");

export const queryWords = (query) => fold(query).split(/\s+/).filter(Boolean);

// A topic's or a tip's words without their markup: **bold**, *italic*,
// `code`, and a {key:name} token, which reads as its name.
export const plainText = (text) => String(text || "")
  .replace(/\{key:([^{}\s]+)\}/g, " $1 ")
  .replace(/\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g, (_, a, b, c) => a || b || c);

// A table's text in both languages, folded: what a word is looked for in.
const both = (text, translate) => (text ? fold(`${plainText(translate(text))} ${plainText(text)}`) : "");
const hasAll = (words, text) => words.every((word) => text.includes(word));

export const LIMITS = { topics: 12, tips: 4, shortcuts: 6, settings: 6 };

// Every word in its title is tier 0 when the title (in either language)
// starts with the first word, else 1; in the title or its keywords 2, with
// its summary 3, anywhere in its parts 4; not found, null.
function topicTier(words, topic, translate) {
  const title = both(topic.title, translate);
  const keywords = `${title} ${both(topic.keywords, translate)}`;
  const summary = `${keywords} ${both(topic.summary, translate)}`;
  const parts = (topic.parts || []).flatMap((part) => [part.title, ...(part.steps || []).map((step) => step.text)]);
  const all = `${summary} ${parts.map((text) => both(text, translate)).join(" ")}`;
  if (!hasAll(words, all)) return null;
  if (hasAll(words, title)) {
    const starts = [translate(topic.title), topic.title].some((text) => fold(plainText(text)).startsWith(words[0]));
    return starts ? 0 : 1;
  }
  if (hasAll(words, keywords)) return 2;
  if (hasAll(words, summary)) return 3;
  return 4;
}

export function searchTopics(query, topics, translate = (text) => text) {
  const words = queryWords(query);
  if (!words.length) return [];
  return topics.map((topic, at) => ({ topic, at, tier: topicTier(words, topic, translate) }))
    .filter((hit) => hit.tier != null)
    .sort((a, b) => a.tier - b.tier || a.at - b.at)
    .map((hit) => hit.topic);
}

// The tips Help lists: every hint (guide/tours/hints.js, TOURS' entries
// with `hint`) that names a topic, as its one sentence and the control it
// stands beside.
export function tipsOf(tours) {
  return Object.values(tours || {}).filter((tour) => tour?.hint && tour.topic && tour.steps?.[0]?.title)
    .map((tour) => ({ id: tour.id, text: tour.steps[0].title, topic: tour.topic, anchor: tour.steps[0].anchor || null,
      placement: tour.steps[0].placement }));
}

// How a chord reads to someone who types its keys: "Mod-Shift-/" as
// "ctrl cmd ⌘ shift /".
const keyWords = (chord) => fold(String(chord).replace(/Mod/g, " ctrl cmd ⌘ ").replace(/Arrow/g, " arrow ").replace(/-/g, " "));

export function searchHelp(query, { topics = [], tips = [], shortcuts = [], settings = null, translate = (text) => text, limits = LIMITS } = {}) {
  const words = queryWords(query);
  const empty = { topics: [], tips: [], shortcuts: [], settings: [], total: 0 };
  if (!words.length) return empty;
  const found = {
    topics: searchTopics(query, topics, translate).slice(0, limits.topics),
    tips: tips.filter((tip) => hasAll(words, both(tip.text, translate))).slice(0, limits.tips),
    shortcuts: shortcuts.filter((row) => hasAll(words, `${fold(row.label)} ${fold(row.group)} ${(row.keys || []).map(keyWords).join(" ")}`))
      .sort((a, b) => Number(!hasAll(words, fold(a.label))) - Number(!hasAll(words, fold(b.label))))
      .slice(0, limits.shortcuts),
    settings: (settings ? settings(query) || [] : []).slice(0, limits.settings),
  };
  found.total = found.topics.length + found.tips.length + found.shortcuts.length + found.settings.length;
  return found;
}
