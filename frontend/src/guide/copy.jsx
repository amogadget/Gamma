// Guide and Help copy: **bold**, *italic*, `code`, `{key:…}` key caps
// (guide/keys.js) and blank-line paragraphs — enough for a tour's or a
// topic's words without pulling in the block markdown renderer. Titles use
// the inline part, bodies the paragraphs. `bindings` are the account's
// Settings → Keyboard overrides, so a `{key:…}` shows the chord that fires.
import { KEY_TOKEN, resolveKey } from "./keys.js";
import { KeyCaps } from "../shared/ui/KeyCaps.jsx";

// (split keeps the one group, so the key's name is not captured here)
const INLINE = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\{key:[^{}\s]+\})/g;
const KEY_PART = new RegExp(`^${KEY_TOKEN.source}$`);
export function renderInline(text, bindings) {
  return String(text || "").split(INLINE).map((part, j) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={j}>{part.slice(2, -2)}</strong>;
    if (/^\*[^*]+\*$/.test(part)) return <em key={j}>{part.slice(1, -1)}</em>;
    if (/^`[^`]+`$/.test(part)) return <code key={j}>{part.slice(1, -1)}</code>;
    const name = KEY_PART.exec(part)?.[1];
    const key = name ? resolveKey(name, bindings) : null;
    if (key) return key.chord ? <KeyCaps key={j} chord={key.chord} /> : key.text;
    return part;
  });
}
export function renderBody(text, bindings) {
  return String(text || "").split(/\n\s*\n/).map((para, i) => <p key={i}>{renderInline(para, bindings)}</p>);
}
