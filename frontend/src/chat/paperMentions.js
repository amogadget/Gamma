// The chat's page mentions: the @“title” the composer's "@" picker writes
// (chat/ChatComposerInput.jsx), found again in a sent message, and the
// pages a sent message carried, as the chips over its text
// (chat/ChatTranscript.jsx).

// The API accepts these references plus the current page (seven pages total).
export const MAX_CHAT_REFERENCES = 6;

// A page's mention as insertMention writes it: "@", then its title in curly
// quotes, which no title holds (a pick turns them into spaces).
export const PAGE_MENTION = /@“[^”\n]*”/g;

// Only trigger at a word boundary, with a collapsed caret. Queries may contain
// spaces; a completed mention uses curly quotes, which close the query.
export function mentionAt(text, start, end = start) {
  if (start !== end) return null;
  const match = /(?:^|[\s(])@([^@\n“”]*)$/.exec(text.slice(0, start));
  return match ? { start: start - match[1].length - 1, end: start, query: match[1] } : null;
}

export function insertMention(text, mention, title) {
  const label = `@“${title.replace(/[\r\n“”]+/g, " ")}” `;
  return { text: text.slice(0, mention.start) + label + text.slice(mention.end),
    caret: mention.start + label.length };
}

// Where `text` mentions pages: [{start, end, title}] in order, `end` after
// the closing quote.
export function pageMentions(text) {
  return [...String(text || "").matchAll(PAGE_MENTION)]
    .map((m) => ({ start: m.index, end: m.index + m[0].length, title: m[0].slice(2, -1) }));
}

// What a sent message carried, each once, as the chips over its text: the
// names its send recorded (`pdfs`: the files picked from this computer,
// then the PDF of each page whose file went along, the open page's first)
// as {kind: "file", name}, except a page attached to its context
// (`contextPages`, [{id, title}]), which is one {kind: "page", id, title,
// pdf} after them, `pdf` when its PDF went along (its title among the
// names, as the send recorded it).
export function sentChips({ pdfs = [], contextPages = [] } = {}) {
  const names = [...pdfs];
  const pages = contextPages.map((page) => {
    const at = names.indexOf(page.title);
    if (at >= 0) names.splice(at, 1);
    return { kind: "page", id: page.id, title: page.title, pdf: at >= 0 };
  });
  return [...names.map((name) => ({ kind: "file", name })), ...pages];
}
