// The Markdown a note and a chat reply read beyond CommonMark, as remark
// plugins: GFM (tables, task lists, strikethrough, footnotes, bare links)
// and $ / $$ math. They are remark-gfm and remark-math without the writer
// half each of those registers (mdast-util-to-markdown with markdown-table
// and the GFM and math handlers, about 18 KB): nothing in the app writes
// Markdown back from mdast, so only the parsers are registered and the
// writers stay out of the bundle. The parsers and their defaults are those
// plugins' own (micromark-extension-gfm with mdast-util-gfm,
// micromark-extension-math with mdast-util-math), so a comment that says
// what remark-gfm or remark-math reads still holds. The note renderer
// (editor/BlockTree.jsx), the chat's (shared/ui/Widgets.jsx) and the tests'
// pipelines use these.
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";

function addParser(processor, syntax, fromMarkdown) {
  const data = processor.data();
  (data.micromarkExtensions ||= []).push(syntax);
  (data.fromMarkdownExtensions ||= []).push(fromMarkdown);
}

export function remarkGfmParse() {
  addParser(this, gfm(), gfmFromMarkdown());
}

export function remarkMathParse() {
  addParser(this, math(), mathFromMarkdown());
}
