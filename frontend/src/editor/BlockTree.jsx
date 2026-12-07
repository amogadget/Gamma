// The Logseq-style outliner: block rows (markdown rendering, inline
// editing, [[refs]], link chips, image drop/paste), drag handles, and the tree.
import React, { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { textOf } from "../shared/lib/textOf";
import { pickFiles } from "../shared/lib/pickFiles.js";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkBreaks from "remark-breaks";
import { MergeChip } from "../collaboration/MergeResolver";
import { ZoteroReadonlyBadge, warnOnce, zoteroReadonlyWords } from "../collaboration/ZoteroPage.jsx";
import { remarkGfmParse, remarkMathParse } from "../shared/lib/markdown.js";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import { rehypeNoteSanitize } from "./noteSanitize.js";
import {
  blockColor, blockPage, blockPosition, blockQuote, countBlocks, isFolded, isInkGroup, isLinkBlock,
  isPlaceBlock, isPlainNote, isRegionBlock, placeKeyOf, POSITION_KEY, roughMatchPercent, textSpan,
} from "../shared/model/blockModel";
import { lockedRow } from "../vault/notesLock.js";
import { DEFAULT_HIGHLIGHT, darkPageLine } from "../shared/model/palette.js";
import { blockStyle, isLineStyle } from "../shared/model/markStyle.js";
import { MarkGlyph } from "../shared/ui/MarkGlyph.jsx";
import { citesSeveralSources, gammaLinkId, isSourceLink, parseGammaLink, relativeGammaLink } from "../shared/model/gammaLinks.js";
import { EMBED_RE, NO_LABELS, REF_RE, refIdsOf, refWords, unlinkedText } from "./refLabels.js";
import { applyLinkChange, linkKey, linkSpans, nthLinkSpan, spanWords } from "./linkEdit.js";
import { LinkHover, describeLink } from "../shared/ui/LinkCard.jsx";
import { bareLinkText, hostOf, loadSitePreview, siteIconUrl, useSitePreview, webLinkLabel } from "../shared/lib/webLinks.js";
import { plainSnippet } from "../search/snippets.js";
import { InkCard } from "../ink/InkLayer";
import { RecordingCard } from "../recording/RecordingCard";
import { isRecordingBlock } from "../recording/recording.js";
import { useRecordings } from "../recording/RecordingContext.js";
import { useBlockFrame } from "../replay/useFrame.js";
import { isTextBox } from "../markup/textBox.js";
import { isPicture } from "../markup/picture.js";
import { PictureCard } from "../markup/PictureLayer";
import { picturesDrag } from "../markup/pictureUpload.js";
import { chordFromEvent, composing } from "../shared/lib/hotkeys.js";
import { isSheet } from "../notebook/notebook";
import { NoteSheet } from "../notebook/NoteSheet";
import { CitationPill, GammaLinkCard, handleMarkdownCopy, linePlace, selectionMarkdown, useDockFolded } from "../shared/ui/Widgets";
import { Collapse } from "../shared/ui/MotionWidgets";
import { DiagramFigure, diagramCodeProps } from "../shared/ui/DiagramFigure";
import { mapOutsideCodeFences, remarkDiagrams, scanDiagramFences, setDiagramWidth } from "../shared/lib/diagramMarkdown.js";
import { MdObject, ObjectMenuButton, findObject } from "./MdObject";
import { cutObject } from "./mdObjects";
import { blockSpans, mathTex, parseTable, protectedSpans, scanMathSpans, scanTables, tableMathPipes } from "./mdScan";
import { PICTURE_DIFF, diffMarkdown, rehypeDiffMarks, rehypePictureDiffs } from "./mdDiff.js";
import { PictureDiff } from "./PictureDiff";
import { ReviewButtons } from "./ReviewButtons";
import { CHANGE_STATES, deletedAt, drawsText, shownMark, useDeletedByParent, useNoteChange, useReviewing } from "../chat/noteReview.js";
import { ImageIcon, LinkIcon, LocateIcon, MicIcon, PenIcon, PlayIcon, TypeIcon, XIcon } from "../shared/ui/Icons";
import { FileChip, parseUploadUrl, postFile, uploadFilesAsLines } from "../transfers/FileChip";
import { isRelativeHref } from "../explorer/workPaths.js";
import { InternalLinkChip, PathLink, PathLinkScope } from "./PathLink";
import { findMathAtCursor, LatexAcPopup, MathLivePreview } from "./LatexEditor";
import { useMathUi } from "./useMathUi.js";
import { BlockCmEditor, OBJECT_DRAG_TYPE, foldEdit } from "./BlockCmEditor";
import { expandBlankLines, sizedImagesHtml } from "./mdMarks";
import { BLOCK_COMMANDS, GROUP_FORMAT, codeBreak, newBlockKey } from "./blockCommands.js";
import { EditBarHost, useEditBarRow } from "./EditBar";
import { dispatch as dispatchHotkey } from "../shared/lib/hotkeys.js";
import { blockStartInSource, gapInSource, renderedGaps, sourceOffsetAtPoint } from "./clickToSource";
import { noteTextParts } from "./noteText";
import { highlightCode, makeCopyButton, useCodeHighlightReady } from "./codeHighlight";
import { codeMarksAt, codePaste, fenceInnerAt } from "./fences.js";
import { backspacePlan, enterPlan, pastePlacements } from "./mdLines.js";
import { dollarMath, pasteMath } from "./pasteMath.js";
import { copiedBlocks, isSourceCopy, sourceCopied } from "./sourceCopy.js";
import { noteText, readBlocks, validateBlocks } from "./blockClipboard.js";
import { escapedAt } from "./latexInput.js";
import { SlashMenuPopup } from "./SlashMenu";
import { RefPickerPopup } from "./RefPicker";
import { useRefPicker } from "./useRefPicker.js";
import { useSlashMenu } from "./useSlashMenu.js";
import { mentionMarkdown } from "./mentions.js";
import { useMentionMenu } from "./useMentionMenu.js";
import { MentionChip, MentionContext, MentionMenuPopup } from "./MentionMenu";
import { remarkCallouts } from "./callouts";
import { PeerChips, RenderedCarets } from "../collaboration/Presence";
import { personColor } from "../collaboration/personColor.js";
import { ContextMenu, MenuItem } from "../shared/ui/Menus";
import { API, apiJson, assetUrl, blockLinkUrl, copyText, withShare } from "../shared/lib/utils";
import { copyImage } from "../shared/lib/copyImage.js";
import { BracesIcon, CopyIcon, ExportIcon, GripIcon, MessageSquareIcon, PlusIcon, SheetIcon, SparklesIcon, Trash2Icon } from "../shared/ui/Icons";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { shortCount } from "../comments/comments.js";
import { guideEvents } from "../guide/events.js";
import { useIsRecent } from "../guide/recent.js";
import {
  applyImageEdit, applyTableEdit, formatTables, htmlTableToMarkdown,
  MdImage, MdTableWrap, noteTableMade, openTableCell, tsvToMarkdown,
} from "./MdTools";

// Module-level ref for native HTML5 drag-and-drop (shared with App's drop handlers)
// draggingId: the block a ⋮⋮ handle drags; draggingIds: the selection's
// roots when it is one of several notes selected (useBlockSelection.js),
// which go with it; fragment: {blockId, kind, idx}, an image / table /
// diagram dragged out of a block's rendered view.
const _dragState = { draggingId: null, draggingIds: null, dropTarget: null, fragment: null };
// Embed-card writes per source block, counted: only the latest one's answer
// may replace what the card shows (BlockRow's embedEditRef).
const _embedWrites = new Map();

// Source → markdown the renderer understands: sized images (mdMarks'
// sizedImagesHtml), ![[embeds]],
// [[refs]], ==highlights== and @mentions rewritten OUTSIDE math and inline-code spans
// (a "==" inside $...$ must stay LaTeX). `nested` is the inside-an-embed
// render: embeds degrade to ref chips so transclusion can't recurse.
function applyOutsideSpans(text, spans, fn) {
  if (!spans.length) return fn(text);
  spans.sort((a, b) => a.from - b.from);
  let out = "", pos = 0;
  for (const s of spans) {
    if (s.from < pos) continue;
    out += fn(text.slice(pos, s.from)) + text.slice(s.from, s.to);
    pos = s.to;
  }
  return out + fn(text.slice(pos));
}

function mdPreprocess(content, nested) {
  return mapOutsideCodeFences(content, (prose) => mdPreprocessProse(prose, nested));
}

function mdPreprocessProse(content, nested) {
  content = tableMathPipes(content);
  // The editor centres every $$…$$ on its own row (cmMathDisplay); remark-math
  // only does that when the fences sit alone on their lines (same-line content
  // becomes "meta" and is dropped — raw source in the rendered view). So a
  // display span standing alone on its line(s) is reshaped to that block form
  // (blank-line separated, KaTeX display mode → centred like the editor); one
  // embedded mid-sentence collapses onto one line instead, which remark-math
  // reads as inline math and the sentence stays intact.
  // Two or more blank lines stay visible (expandBlankLines): markdown would
  // fold them into the one paragraph break. Done first and outside math, so
  // a blank line the display-math reshape below adds is never counted.
  content = applyOutsideSpans(content, scanMathSpans(content).map((s) => ({ from: s.from, to: s.to })), expandBlankLines);
  const displays = scanMathSpans(content).filter((s) => s.display);
  for (let i = displays.length - 1; i >= 0; i--) {
    const s = displays[i];
    const before = content.slice(0, s.from);
    const after = content.slice(s.to);
    // A control space ("\ ") ending it keeps its space.
    let tex = mathTex(content, s).trim();
    if (escapedAt(tex, tex.length)) tex += " ";
    // Alone on a quote's line, the block form keeps the quote's marks on its
    // lines, with a bare ">" line around it for the paragraph break.
    const quote = before.slice(before.lastIndexOf("\n") + 1);
    if (/^(?:[ \t]*>)+[ \t]*$/.test(quote) && /^[ \t]*(\n|$)/.test(after)) {
      const bare = quote.trimEnd(), lines = tex.split("\n").map((l) => quote + l).join("\n");
      content = `${before.slice(0, before.length - quote.length)}${bare}\n${quote}$$\n${lines}\n${quote}$$\n${bare}${after.replace(/^[ \t]+/, "")}`;
    } else if (/(^|\n)[ \t]*$/.test(before) && /^[ \t]*(\n|$)/.test(after)) {
      content = `${before.replace(/[ \t]+$/, "")}\n\n$$\n${tex}\n$$\n\n${after.replace(/^[ \t]+/, "")}`;
    } else if (content.slice(s.from, s.to).includes("\n")) {
      content = `${before}$$ ${tex.replace(/\s*\n\s*/g, " ")} $$${after}`;
    }
  }
  // Outside math, ``` fences and inline code (where two overlap, the earlier
  // wins in applyOutsideSpans) — a [[ref]] or == inside code stays literal.
  // A [[ref]]'s link text is its words, or its id, which the chip reads as
  // "show the target's label" (the a component below).
  return applyOutsideSpans(content, protectedSpans(content), (seg) => mentionMarkdown(sizedImagesHtml(seg)
    .replace(EMBED_RE, nested ? "[$1](blockref:$1)" : "[$1](blockembed:$1)")
    // (A backslash ending the words would escape the link text's "]".)
    .replace(REF_RE, (_, id, words) => `[${refWords(words).replace(/(?<!\\)(\\\\)*\\$/, "$&\\") || id}](blockref:${id})`)
    // A hand-typed [[title]] no page answered (the editor links one that
    // names exactly one page): a dashed "unlinked" chip, showing its words
    // when it has them ([[title|words]]).
    .replace(/!?\[\[([^[\]\n]+)\]\]/g, (_, inner) => `[${unlinkedText(inner)}](unlinked:)`)
    .replace(/==([^=\n]+?)==/g, "<mark>$1</mark>")));
}

// Notion-style link chip: favicon + label (webLinkLabel, which the editor's
// chip shares). A bare address (autolinked, or link text that is itself
// one) shows its page's title from /api/link-preview, the host until it
// arrives or when there is none (a shared view's visitor asks nothing);
// written link text is the label. Its link card (shared/ui/LinkCard.jsx)
// says where it goes; `edit` is the card's.
function LinkChip({ href, text, edit }) {
  const bare = bareLinkText(text);
  const { fetches } = webLinkLabel(href, text, "");
  const site = useSitePreview(href, fetches);
  const { label } = webLinkLabel(href, text, site.title);
  const icon = siteIconUrl(href);
  const [iconBroken, setIconBroken] = useState(false);
  return (
    <LinkHover siteHref={href} edit={edit}
      describe={(card, ctx) => describeLink({ kind: "url", href, label: bare ? (fetches ? "" : label) : text }, { ctx, site: card })}>
    <a
      className="linkChip"
      href={href}
      target="_blank"
      rel="noreferrer"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {icon && !iconBroken ? (
        <img className="linkChipIcon" src={icon} alt="" loading="lazy" onError={() => setIconBroken(true)} />
      ) : (
        <LinkIcon size={14} />
      )}
      <span className="linkChipText">{label}</span>
    </a>
    </LinkHover>
  );
}

// Flip the nth task checkbox marker in markdown source (list task items only —
// the regex mirrors what remark-gfm turns into checkboxes). Shared by the
// block row and the embed card.
function toggleTaskMarker(content, idx, checked) {
  let i = -1;
  return (content || "").replace(
    /(^|\n)([ \t]*(?:[-*+]|\d+\.)[ \t]+\[)([ xX])(\])/g,
    (m, p1, p2, p3, p4) => {
      i += 1;
      return i === idx ? p1 + p2 + (checked ? "x" : " ") + p4 : m;
    },
  );
}

// The file chip (`[name](/api/uploads/<hash>.ext)`, what a dropped file
// becomes) and the upload helpers live in transfers/FileChip.jsx.

// The files on a clipboard (a screenshot, files copied in the file manager):
// what a paste uploads instead of inserting text.
function clipboardFiles(e) {
  return Array.from(e.clipboardData?.items || [])
    .filter((it) => it.kind === "file")
    .map((it) => it.getAsFile())
    .filter(Boolean);
}

// A copy from a note's rendered view: its Markdown (Widgets), or for text
// selected across notes each note's part of it (noteText.js), a blank line
// between them, without the rows' buttons and labels the selection runs
// through.
function copyNoteText(e) {
  if (e.defaultPrevented || !e.clipboardData) return;
  const parts = noteTextParts();
  if (parts.length < 2) {
    handleMarkdownCopy(e);
    return;
  }
  const copied = parts.map((p) => selectionMarkdown(p.range)).filter((c) => c.md);
  if (!copied.length) return;
  e.preventDefault();
  e.clipboardData.setData("text/plain", copied.map((c) => c.md).join("\n\n"));
  e.clipboardData.setData("text/html", copied.map((c) => `<div>${c.html}</div>`).join(""));
}

// POST /api/upload-image → url | null; shared by the block row (drop, paste,
// /image) and the embed card's paste handler.
async function uploadImageFile(file) {
  if (!file?.type?.startsWith("image/")) return null;
  return (await postFile("/api/upload-image", file))?.url || null;
}

// ![[id]] transclusion: the referenced block's content rendered in a card.
// With onEmbedEdit (not read-only), the synced position is a full editing
// surface for the SOURCE block, Notion-synced-block style: checkboxes, image
// hover tools and table editing on the rendered card write straight through,
// and clicking the text edits the raw source in place — with the same live
// math preview + \command autocomplete and image/table paste as a normal
// block editor. Every edit lands on the source, so all copies re-render.
// The page-title footer jumps to the source; in read-only views the whole
// card is the jump link.
function BlockEmbedCard({ refId, refBlock, refLabels, onBlockRefClick, onEmbedEdit }) {
  const [draft, setDraft] = useState(null); // non-null while editing in place
  // The source text the draft started from: every edit goes out with the
  // text it was made from, so the server merges it into whatever the source
  // says by now instead of replacing that (the card's copy may be old).
  const draftBaseRef = useRef("");
  const { mathUi, setMathUi, mathAcIdx, updateMathUi, acceptCompletion, acKey, tabJumpKey } = useMathUi();
  const editorRef = useRef(null);
  const editable = !!onEmbedEdit && refBlock?.content != null;

  const save = () => {
    setMathUi(null);
    setDraft((d) => {
      if (d != null) {
        // Same pretty-print-on-close as leaving a normal raw editor.
        const pretty = formatTables(d) ?? d;
        if (pretty !== draftBaseRef.current) onEmbedEdit(refId, pretty, draftBaseRef.current);
      }
      return null;
    });
  };

  function acceptLatexAc(c) { acceptCompletion(editorRef.current, c); }

  // Paste while editing: files upload and insert at the caret (images
  // inline, anything else — a PDF copied from the file manager — as a file
  // chip), a clipboard that IS one html table becomes a markdown table;
  // plain text goes to BlockCmEditor's paste, which brings its \( \) and
  // \[ \] math in as $ and $$ (pasteMath.js).
  async function handlePaste(e) {
    const ta = editorRef.current;
    if (!ta) return;
    const files = clipboardFiles(e);
    if (files.length) {
      e.preventDefault();
      const start = ta.selectionStart, end = ta.selectionEnd;
      const md = (await uploadFilesAsLines(files)).join("\n");
      if (!md) return;
      ta.view?.dispatch({
        changes: { from: start, to: end, insert: md },
        selection: { anchor: start + md.length },
        userEvent: "input",
      });
      return;
    }
    const html = e.clipboardData?.getData("text/html") || "";
    if (/<table[\s>]/i.test(html)) {
      const md = htmlTableToMarkdown(html);
      if (md) {
        e.preventDefault();
        const start = ta.selectionStart, end = ta.selectionEnd;
        const val = ta.value || "";
        const lead = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
        const trail = end < val.length && val[end] !== "\n" ? "\n" : "";
        ta.view?.dispatch({
          changes: { from: start, to: end, insert: lead + md + trail },
          selection: { anchor: start + lead.length + md.length },
          userEvent: "input",
        });
      }
    }
  }

  // In-place tools on the rendered card write through to the source — same
  // source transforms as a normal block, identity-stable for the memo.
  const toolsRef = useRef({});
  const base = refBlock?.content || "";
  toolsRef.current = {
    task: (idx, checked) => {
      const v = toggleTaskMarker(base, idx, checked);
      if (v !== base) onEmbedEdit?.(refId, v, base);
    },
    img: (idx, action, payload) => {
      const v = applyImageEdit(base, idx, action, payload);
      if (v != null && v !== base) onEmbedEdit?.(refId, v, base);
    },
    tbl: (idx, op) => {
      const v = applyTableEdit(base, idx, op);
      if (v != null && v !== base) onEmbedEdit?.(refId, v, base);
    },
    diagram: (idx, width) => {
      const v = setDiagramWidth(base, idx, width);
      if (v != null && v !== base) onEmbedEdit?.(refId, v, base);
    },
  };
  const stableTask = useRef((i, c) => toolsRef.current.task(i, c)).current;
  const stableImg = useRef((i, a, p) => toolsRef.current.img(i, a, p)).current;
  const stableTbl = useRef((i, o) => toolsRef.current.tbl(i, o)).current;
  const stableDiagram = useRef((i, w) => toolsRef.current.diagram(i, w)).current;

  return (
    <span
      className={`blockEmbedCard${draft != null ? " editing" : ""}${refBlock?.trashed || refBlock?.missing ? " gone" : ""}`}
      role={editable || refBlock?.missing ? undefined : "link"}
      title={draft != null ? undefined
        : refBlock?.page_title ? t("From: {page_title}", { page_title: refBlock.page_title }) : t("Embedded note")}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (draft != null) return;
        // A click an inner tool already handled (checkbox, table cell or
        // handle, image toolbar, a link) must not ALSO open the raw editor.
        if (editable && e.target.closest?.(".mdTableWrap, .mdImgWrap, .mdTaskCheckbox, a, button, input")) return;
        if (editable) {
          draftBaseRef.current = refBlock.content;
          setDraft(refBlock.content);
        } else if (!refBlock?.missing) onBlockRefClick?.(refId);
      }}
    >
      <span className="blockEmbedBody">
        {draft != null ? (
          <BlockCmEditor
            ref={editorRef}
            autoFocus
            className="blockEditor blockEditorCm"
            value={draft}
            refLabels={refLabels}
            renderTable={renderNoteTable}
            onChange={(e) => { setDraft(e.target.value); updateMathUi(e.target, true); }}
            onSelect={(e) => updateMathUi(e.target, false)}
            onBlur={save}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (acKey(e, editorRef.current)) return;
              // Same math Tab-hop as the block editor (no indent to fall
              // through to here — an unhandled Tab just moves focus).
              if (tabJumpKey(e, editorRef.current)) return;
              // Escape saves and exits, same as blurring a normal block.
              if (e.key === "Escape") { e.preventDefault(); save(); }
            }}
            placeholder={t("Edit the source note…")}
          />
        ) : refBlock?.content ? (
          <PathLinkScope pageId={refBlock.page_root_id}>
            <BlockMarkdown content={refBlock.content} blockId={`embed:${refId}`} refLabels={refLabels}
              onBlockRefClick={onBlockRefClick} nested
              onTaskToggle={editable ? stableTask : undefined}
              onImageEdit={editable ? stableImg : undefined}
              onTableEdit={editable ? stableTbl : undefined}
              onDiagramEdit={editable ? stableDiagram : undefined} />
          </PathLinkScope>
        ) : (
          // A source in Recently deleted names its page (the click opens the
          // notice that offers Restore); one that no page holds says so.
          <span className="blockPlaceholder">{refBlock?.trashed
            ? t("“{title}” is in Recently deleted.", { title: refBlock.trashed.title })
            : refBlock?.missing ? t("Embedded note not found.") : t("embedded note…")}</span>
        )}
      </span>
      {draft != null && mathUi ? (
        <>
          <MathLivePreview tex={mathUi.tex} display={mathUi.display} anchor={mathUi.previewAnchor} caret={mathUi.caret} />
          {mathUi.ac ? (
            <LatexAcPopup items={mathUi.ac.items} selected={mathAcIdx} anchor={mathUi.anchor} onPick={acceptLatexAc} />
          ) : null}
        </>
      ) : null}
      {refBlock?.page_title ? (
        <span
          className="blockEmbedSrc"
          role="link"
          title={t("Open the source block")}
          onClick={(e) => { e.stopPropagation(); onBlockRefClick?.(refId); }}
        >{refBlock.page_title}</span>
      ) : null}
    </span>
  );
}

// Fenced code in the rendered view: react-markdown hands us
// <pre><code class="language-x">text</code></pre>; re-render it through
// highlight.js with a small language badge (a ```mermaid or ```svg fence
// becomes a diagram instead — BlockMarkdown's `pre`). Inline `code` is
// untouched.
// The copy button is the shared DOM one (makeCopyButton — same behavior as
// the editor's code card), mounted once outside React's reconciliation.
function HighlightedCodePre({ children }) {
  const codeProps = React.Children.toArray(children).find((c) => c?.props)?.props || {};
  const lang = /language-([\w+#-]+)/.exec(codeProps.className || "")?.[1] || "";
  const raw = textOf(codeProps.children).replace(/\n$/, "");
  const ready = useCodeHighlightReady(); // colours once the highlighter is in
  const html = useMemo(() => highlightCode(raw, lang), [raw, lang, ready]);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  const preRef = useRef(null);
  useEffect(() => {
    const btn = makeCopyButton(() => rawRef.current);
    preRef.current?.appendChild(btn);
    return () => btn.remove();
  }, []);
  return (
    <pre className="codeBlock" ref={preRef}>
      {lang ? <span className="codeLangBadge">{lang}</span> : null}
      <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
    </pre>
  );
}

// A block's rendered markdown, memoized: any edit re-renders the whole tree
// (setBlocks replaces it), and without the memo one keystroke re-ran
// ReactMarkdown + KaTeX for every rendered block on the page. Re-parses only
// when the content or a resolved [[ref]] chip label actually changes; ref
// labels are resolved by the caller so the comparison here stays a string
// check. onBlockRefClick/onTaskToggle are deliberately excluded from the
// comparison — the caller passes identity-stable wrappers. `diff`: the
// content is an AI change merged with its marks (editor/mdDiff.js), drawn
// as tracked changes, a picture replaced by another as one compare frame.
const NOTE_REHYPE = [rehypeRaw, rehypeNoteSanitize, rehypeKatex];
const DIFF_REHYPE = [rehypeRaw, rehypeNoteSanitize, rehypeDiffMarks, rehypePictureDiffs, rehypeKatex];
// A note's link target as its <a> gets it. Upload URLs get the workspace /
// share token here (assetUrl): the browser fetches <img> src and link
// hrefs without the API header. The link card's edits find a rendered
// link's source by it (linkEdit.js linkKey).
export const noteUrl = (url) => (/^(blockref|blockembed|unlinked|mention):/.test(url) ? url : assetUrl(defaultUrlTransform(url)));

// A table as the rendered view draws it, read-only: what the block editor's
// table widget shows (BlockCmEditor's `renderTable`), so a table keeps its
// look, width and height when the editor opens. A click on a cell is the
// editor's, which hands it to the rendered table's field.
export const renderNoteTable = (source, refLabels) => (
  <div className="blockRendered"><BlockMarkdown content={source} blockId="" refLabels={refLabels} /></div>
);

// `onLinkEdit(key, n, change)`: the nth link of `key` (linkEdit.js linkKey)
// changed through its link card (linkEdit.js applyLinkChange's `change`);
// absent where the note may not be edited.
export const BlockMarkdown = React.memo(function BlockMarkdown({ content, blockId, refLabels, onBlockRefClick, onTaskToggle, onEmbedEdit, onImageEdit, onTableEdit, onDiagramEdit, onObjectAction, onLinkEdit, nested, diff = false }) {
  // GFM task-list checkboxes render in document order; this counter maps the
  // nth rendered checkbox back to the nth `[ ]`/`[x]` marker in the source so
  // clicking one toggles the right marker. Reset per render — the whole
  // element tree is rebuilt whenever this component re-renders.
  // imgIdx/tableIdx/diagramIdx do the same for images, tables and diagrams
  // (mdTools / diagramMarkdown scan the source with matching rules, so the
  // nth rendered one is the nth scanned).
  let taskIdx = -1, imgIdx = -1, tableIdx = -1, diagramIdx = -1;
  // Source-order table list; entries inside blockquotes are editable:false
  // (they still consume an index so the mapping stays aligned).
  const tableInfo = useMemo(() => scanTables(content || ""), [content]);
  const diagramInfo = useMemo(() => scanDiagramFences(content || ""), [content]);
  const citesSeveral = useMemo(() => citesSeveralSources(content), [content]);
  // The source's links by what they point to, so the nth rendered link of a
  // target is the nth of its list (both in document order).
  const linksByKey = useMemo(() => {
    const byKey = new Map();
    for (const span of linkSpans(content || "")) {
      const key = linkKey(span, noteUrl);
      byKey.set(key, [...(byKey.get(key) || []), span]);
    }
    return byKey;
  }, [content]);
  const linkSeen = new Map();
  // A rendered link's card's `edit` (shared/ui/LinkCard.jsx), or null: its
  // words from the source, a page link's shown text kept when it is unlinked.
  const linkEdit = (key, shown = "") => {
    const n = linkSeen.get(key) || 0;
    linkSeen.set(key, n + 1);
    const span = linksByKey.get(key)?.[n];
    if (!onLinkEdit || nested || !span) return null;
    return {
      words: spanWords(span), canRemove: span.kind !== "bare", excludeId: blockId,
      onSave: (change) => onLinkEdit(key, n, change),
      onRemove: () => onLinkEdit(key, n, { remove: true, shown }),
    };
  };
  return (
    <ReactMarkdown
      // remark-breaks: a single Enter inside a note renders as a real line
      // break (the editor lets you type them), not markdown's soft-break space.
      // remarkCallouts must run before it (it eats the marker line's "\n").
      remarkPlugins={[remarkGfmParse, remarkMathParse, remarkCallouts, remarkBreaks, remarkDiagrams]}
      rehypePlugins={diff ? DIFF_REHYPE : NOTE_REHYPE}
      // Upload URLs get the workspace / share token here (assetUrl): the
      // browser fetches <img> src and link hrefs without the API header.
      urlTransform={noteUrl}
      components={{
        a: ({ href, children }) => {
          // An @ mention (mdPreprocess): its chip, which reads the people
          // and the clock from App's contexts.
          if (href?.startsWith("mention:")) return <MentionChip raw={decodeURIComponent(href.slice(8))} />;
          if (href?.startsWith("blockref:")) {
            const refId = href.slice(9);
            const ref = refLabels?.[refId];
            // Link text other than the id is a [[id|words]]'s words
            // (mdPreprocess): the chip shows them, its card what it names.
            const words = textOf(children) !== refId ? children : null;
            const shown = ref?.trashed ? ref.trashed.title : ref?.content || String(children);
            const edit = linkEdit(`ref:${refId}`, plainSnippet(String(shown).split("\n")[0]));
            // An id nothing answers to reads as a hand-typed title no page
            // has: the unlinked chip below.
            if (!ref?.missing) return (
              <LinkHover edit={edit}
                describe={(_, ctx) => describeLink({ kind: "ref", id: refId, words: words ? textOf(words) : "" },
                  { labels: refLabels, ctx, onOpenRef: onBlockRefClick })}>
                <InternalLinkChip
                  href={`?block=${refId}`}
                  className={ref?.trashed ? "trashedRef" : ""}
                  onOpen={() => onBlockRefClick?.(refId)}
                >
                  {words || shown}
                </InternalLinkChip>
              </LinkHover>
            );
          }
          if (href?.startsWith("unlinked:") || href?.startsWith("blockref:")) {
            return (
              <span className="unlinkedRef" title={t("Not linked: no page has this title. Type [[ and pick a page from the list to link it.")}>
                {children}
              </span>
            );
          }
          if (href?.startsWith("blockembed:")) {
            const refId = href.slice(11);
            return (
              <BlockEmbedCard
                refId={refId}
                refBlock={refLabels?.[refId]}
                refLabels={refLabels}
                onBlockRefClick={onBlockRefClick}
                onEmbedEdit={onEmbedEdit}
              />
            );
          }
          // A link into this library is not an external chip: a citation of
          // a PDF passage or a file's lines (pasted from a chat answer) is
          // the chat's pill, a copied page/block link a card. Its id has to
          // resolve here, which also supplies the card's page title.
          // refLabels holds ids this block's content mentions, so an id that
          // isn't in the library falls through to the external chip below,
          // whatever host the URL names.
          const gl = parseGammaLink(href, window.location.origin);
          const glRef = gl ? refLabels?.[gammaLinkId(gl)] : null;
          if (gl && (!gl.foreign || glRef)) {
            const edit = linkEdit(`url:${href}`);
            if (isSourceLink(gl)) return <CitationPill link={{ ...gl, href }} multi={citesSeveral} edit={edit}>{children}</CitationPill>;
            return (
              <GammaLinkCard link={{ ...gl, href }} label={glRef?.page_title || glRef?.content} edit={edit}>
                {children}
              </GammaLinkCard>
            );
          }
          if (/^https?:\/\//i.test(href || "")) {
            return <LinkChip href={href} text={textOf(children)} edit={linkEdit(`url:${href}`)} />;
          }
          if (parseUploadUrl(href) && !/\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(href)) {
            return <FileChip href={href} text={textOf(children)} />;
          }
          // A path relative to the note: in a work folder, the file it names.
          if (isRelativeHref(href)) return <PathLink href={href}>{children}</PathLink>;
          return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
        },
        // A foldable callout's title (callouts.js → <details><summary>):
        // the click toggles the fold natively and must not reach the row,
        // whose mousedown opens the editor.
        summary: ({ node, children, ...rest }) => (
          <summary {...rest} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>{children}</summary>
        ),
        pre: ({ children }) => {
          const diagram = diagramCodeProps(children);
          if (!diagram) return <HighlightedCodePre>{children}</HighlightedCodePre>;
          diagramIdx += 1;
          const f = diagramInfo[diagramIdx];
          return (
            <MdObject kind="diagram" idx={diagramIdx} editable={!!(f?.closed && !f.prefix.trim())} onAction={onObjectAction}>
              <DiagramFigure {...diagram} idx={diagramIdx} onResize={onDiagramEdit} tools={<ObjectMenuButton />} />
            </MdObject>
          );
        },
        img: ({ node, src, alt, width }) => {
          imgIdx += 1;
          return (
            <MdObject as="span" kind="image" idx={imgIdx} onAction={onObjectAction}>
              <MdImage src={src} alt={alt} width={width} idx={imgIdx} onEdit={onImageEdit} />
            </MdObject>
          );
        },
        // A picture the change replaced (mdDiff.js pairPictureDiffs): its
        // two <img>s, their URLs already through noteUrl. It stands for
        // both pictures of the source.
        [PICTURE_DIFF]: ({ node }) => {
          imgIdx += 2;
          const [before, after] = node.children.map((img) => img.properties);
          return <PictureDiff before={before} after={after} />;
        },
        table: ({ node, children }) => {
          tableIdx += 1;
          const info = tableInfo[tableIdx];
          const editable = !!(info?.editable && onTableEdit);
          return (
            <MdObject kind="table" idx={tableIdx} editable={!!info?.editable} onAction={onObjectAction}>
              <MdTableWrap
                idx={tableIdx}
                onEdit={editable ? onTableEdit : undefined}
                model={editable ? parseTable(content.slice(info.from, info.to)) : null}
                editKey={editable ? `${blockId}:${tableIdx}` : null}
                refLabels={refLabels}
              >
                {children}
              </MdTableWrap>
            </MdObject>
          );
        },
        input: ({ node, type, checked, disabled, ...props }) => {
          if (type !== "checkbox") return <input type={type} {...props} />;
          taskIdx += 1;
          const idx = taskIdx;
          return (
            <input
              type="checkbox"
              className="mdTaskCheckbox"
              checked={!!checked}
              disabled={!onTaskToggle}
              onChange={(e) => onTaskToggle?.(idx, e.target.checked)}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            />
          );
        },
      }}
    >
      {mdPreprocess(content, nested)}
    </ReactMarkdown>
  );
}, (prev, next) =>
  prev.content === next.content
  && prev.nested === next.nested
  && prev.diff === next.diff
  && Object.keys(prev.refLabels).length === Object.keys(next.refLabels).length
  && Object.entries(next.refLabels).every(([id, r]) =>
    prev.refLabels[id]?.content === r.content && prev.refLabels[id]?.page_title === r.page_title
    && prev.refLabels[id]?.trashed === r.trashed && prev.refLabels[id]?.missing === r.missing)
);

// Area-highlight crops shown on note cards. Nothing is stored with the block —
// the region is re-cropped from the loaded document (App's pdfCaptureRef) and
// cached here per session, keyed by the document and the rect, so scrolling
// the notes doesn't re-render the same crop, an edited rect gets a fresh one,
// and a crop never serves another paper's highlight at the same rect. A
// picture's region (image_position) is cropped the same way, by the image
// viewer.
const _areaSnapCache = new Map();
// A crop that came back empty is asked for again after these waits (ms): the
// viewer may not hold its document yet (a picture still loading).
const SNAP_RETRIES = [250, 500, 1000, 2000, 4000];
function AreaSnapshot({ block, captureArea, docNonce, docKey }) {
  const r = blockPosition(block, placeKeyOf(block))?.boundingRect;
  const key = `${docKey || ""}|${block.id}:${blockPage(block)}:${r?.x1},${r?.y1},${r?.x2},${r?.y2}`;
  const [src, setSrc] = useState(() => _areaSnapCache.get(key) || null);
  useEffect(() => {
    const cached = _areaSnapCache.get(key);
    if (cached) { setSrc(cached); return; }
    setSrc(null);
    let cancelled = false;
    let timer = 0;
    let tries = 0;
    // docNonce re-runs this once the PDF finishes loading — the first attempt
    // can land before the viewer has a document and resolve to null; a
    // picture gives no such signal, so an empty answer is asked again.
    const attempt = () => Promise.resolve(captureArea?.(block)).then((img) => {
      if (cancelled) return;
      if (!img) {
        if (tries < SNAP_RETRIES.length) timer = setTimeout(attempt, SNAP_RETRIES[tries++]);
        return;
      }
      _areaSnapCache.set(key, img);
      while (_areaSnapCache.size > 60) _areaSnapCache.delete(_areaSnapCache.keys().next().value);
      setSrc(img);
    }).catch(() => {});
    attempt();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [key, captureArea, docNonce]);
  // Reserve the crop's aspect ratio while it renders so the card doesn't jump.
  const ratio = r && r.y2 > r.y1 ? (r.x2 - r.x1) / (r.y2 - r.y1) : null;
  return src ? (
    <img className="blockAreaSnap" src={src} alt={t("Area selection")} draggable={false}
      style={{ borderLeftColor: blockColor(block) }} />
  ) : (
    <div className="blockAreaSnap blockAreaSnapPending"
      style={{ aspectRatio: ratio || undefined, borderLeftColor: blockColor(block) }} />
  );
}

// Whether this tab's own text for block `id` is on its way (`pending`:
// collaboration/collabSession.js textPending; none, never).
// The commands a row's keys run: its editor runs the formatting ones
// (BlockCmEditor's `formatting`), as every editor of a note's text does.
const ROW_COMMANDS = BLOCK_COMMANDS.filter((cmd) => cmd.group !== GROUP_FORMAT);

const NO_PENDING = { has: () => false, subscribe: () => () => {} };
const useTextPending = (pending, id) => {
  const store = pending || NO_PENDING;
  return useSyncExternalStore(store.subscribe, () => store.has(id));
};

const BlockRow = React.memo(function BlockRow({
  block,
  depth,
  sheetNumber = 0,
  onSheet = false,
  focusedId,
  setFocusedId,
  flashingId,
  onJump,
  onShowOnPage,
  onEnterAttachMode,
  onUnlinkHighlight,
  onMoveHighlight,
  onOpenLinkTarget,
  onChangeText,
  onCaret,
  onEnterSibling,
  onNewBlock,
  onMergeAbove,
  enterNewBlock,
  onAddChild,
  onPasteBlocks,
  onIndent,
  onOutdent,
  onToggle,
  onDelete,
  onStartEdit,
  // A preview tree's (BlockTree `preview`, below): it looks as the editable
  // one does and edits nothing; a press is handed to onStartEdit.
  preview = false,
  // The press another view of this row took, for the editor that opens on
  // it: {x, y, offset, insertLine} as a press here would have taken.
  takeClickPos,
  registerRef,
  readOnly,
  // How this tree draws the page's suggestions (chat/noteReview.js):
  // "decide" with their Accept and Reject, "draw" with who made them alone
  // (a page the viewer set to Reading), null not at all (a viewer's, a
  // share's).
  review = null,
  // This tab's text on its way, by block (collaboration/collabSession.js
  // textPending: {has, subscribe}); none in a view of another page.
  textPending,
  lookupBlock, // a block of the page by id (App's tree), at event time
  refLabels = NO_LABELS, // this row's [[ref]] and Gamma-link labels (refLabels.js)
  onBlockRefClick,
  refCache,
  onFetchRefs,
  onCacheRef,
  highlightColors,
  onBlockDragOver,
  onBlockDragLeave,
  onBlockDrop,
  captureArea,
  docNonce,
  docKey,
  aiMarks,
  aiLive,
  aiScan,
  onAddToChat,
  peers,
  merges,
  onResolveMerge,
  mergeOpen,
  onMergeOpen,
  mergeNav,
  // The root of the Zotero region this row is in whose edits Gamma will not
  // write back (a block with `zotero_readonly` and its subtree, or a note
  // page's root with it and the whole page, docs/dev/zotero_sync.md), ""
  // outside one: the editor warns once.
  zoteroLock = "",
  keybindings,
  getTree, // the page's tree, at event time (the block commands' context)
  onHop,
  onMoveBlock,
  onDuplicate,
  onMoveToPage,
  onMoveObject,
  onStatus,
  pages,
  near, // where the account is (App's recents and tabs), which the pickers' page ranking weighs
  rootId,
  view,
  inlineSheets,
  onInsertSheet,
  onNewPage,
  onInvite, // the @ menu's "Invite…": the page's Share popover (absent where one may not share)
  onReminderSet, // a reminder was just written by the @ menu (App's useReminders)
  onUndo,
  // Comments (comments/useComments.js): open the block's thread popover
  // from the control (its element is where the popover hangs), fetch the
  // popover's module ahead (pointer over or focus on the control), and the
  // block's open threads, and whether its popover is open (`commentOpen`).
  // Absent where the page's comments cannot be read.
  onComment,
  onCommentPreload,
  commentCount = 0,
  commentOpen = false,
  // The Properties popover (editor/BlockProperties.jsx): open it on a
  // block, hung under `anchor` when given (the handle menu's row and the
  // palette's "Block properties").
  onProperties,
  // A selection of whole notes (editor/useBlockSelection.js): this row is
  // in it, or under a note that is. Esc in its editor selects it, and
  // Ctrl+A on its text all selected already selects every note.
  selected = false,
  onSelectBlock,
  onSelectAll,
}) {
  const ref = useRef(null);
  const clickPosRef = useRef(null);
  // Who a note can mention (App's MentionContext): the @ menu's people and
  // the editor's person chips.
  const mentions = useContext(MentionContext);
  // The viewer's state for this row (blockModel's `view`): its editor open,
  // its children folded.
  const editing = view?.editingId === block.id;
  // An editor opening without a press of this row's own (a press on the
  // same row in a view of the page, which made it live) takes that press,
  // so the caret lands where it was. Kept in the ref the row's own press
  // fills, which the editor reads as it mounts and the row then clears.
  if (editing && !readOnly && !clickPosRef.current && takeClickPos) clickPosRef.current = takeClickPos(block.id) || null;
  const collapsed = isFolded(block, view);
  // The hover line in the gap between two of the rendered view's blocks
  // (paragraphs, formulas, lists…): clicking it opens the editor on a line
  // between them. {top (its middle, px in the rendered view), half (its
  // reach up and down), below (the lower block)}.
  const [gapLine, setGapLine] = useState(null);
  // Other people on this block (collab presence): avatar chips on the row,
  // a coloured edge while one of them has its editor open, and their
  // carets — inside our editor when we have it open too, else over the
  // rendered view.
  const renderedRef = useRef(null);
  const rowPeers = peers?.length ? peers.filter((p) => p.block === block.id) : null;
  // A Zotero note Gamma cannot rebuild, another member's annotation: its
  // badge, and the warning as its region's editor first opens.
  const readonlyHere = Boolean(block.properties?.zotero_readonly);
  const lockRoot = readonlyHere ? block.id : zoteroLock;
  useEffect(() => {
    if (!editing || !lockRoot || !warnOnce(lockRoot)) return;
    const root = lockRoot === block.id ? block : lookupBlock?.(lockRoot);
    onStatus?.(zoteroReadonlyWords(root?.properties).warning);
  }, [editing, lockRoot]); // eslint-disable-line react-hooks/exhaustive-deps -- once, as the editor opens
  const peerEditing = rowPeers?.find((p) => p.anchor >= 0) || null;
  const remoteCursors = peerEditing
    ? rowPeers.filter((p) => p.anchor >= 0).map((p) => ({
      client: p.client, rev: p.rev || 0, anchor: p.anchor, head: p.head, name: p.name,
    }))
    : null;
  // The AI agent's live footprint on this row (App.handleAgentEvent): a
  // read/edit mark that lights the row up, and — while the agent is still
  // writing an edit_block call for THIS block — the streamed text so far.
  // A block the user is editing keeps its editor; the mark still shows.
  const aiMark = aiMarks?.get(block.id) || null;
  const aiText = aiLive?.tool === "edit_block" && aiLive.blockId === block.id && !editing
    ? joinBlockText(block.content || "", aiLive.content, aiLive.mode, aiLive.find, aiLive.at) : null;
  // Whole-page read: every row rings once, staggered by its position, so
  // the read visibly sweeps down the outline. A row with its own mark keeps
  // that instead.
  const scanIdx = !aiMark && aiScan ? aiScan.order.get(block.id) : undefined;
  // A change to this block (chat/noteReview.js), a person's or an agent's,
  // drawn as a diff where it landed: a suggestion (made while its author
  // reviews) until it is accepted or rejected, and the change a press on its
  // row in the chat shows, until Esc, a press outside it or its Hide hides
  // it (the store listens; the row carries shownMark). An edit as tracked
  // changes (editor/mdDiff.js); a new block's text all new, as it renders,
  // on the inserted tint; a move, a drawing, a text box, a picture, a
  // highlight or a change of a block's properties as it is, the row tinted
  // (with its text's diff when one was written in it too). Its buttons sit
  // at the row's right edge (editor/ReviewButtons.jsx), or, where the
  // viewer only reads the page (`review` "draw"), who made it; a block made
  // with the one above it in one suggestion (a paste's note, an outline
  // typed under a new note: `topId`) is tinted alone, its buttons that
  // block's, whose Reject takes them all back; a
  // block typed in since shows its text as it is, with the buttons
  // (`changedSince`), but not while this tab's own text for it is on its
  // way: the server's word on that text (its suggestion grown, or kept as
  // the person's) comes with its answer, and until then the row shows its
  // text alone. An open editor or the text being written shows instead,
  // carrying `tracked` while the account reviews (what is typed is a
  // suggestion), and a tree that draws no review (`review` null: a viewer's,
  // a share's) and a preview tree draw nothing of it. Typing in a suggested
  // block decides nothing here: the server keeps or extends it as the words
  // are written.
  const aiChange = useNoteChange(block.id);
  const content = block.content || "";
  const textual = drawsText(aiChange);
  const fits = !!aiChange && (!textual || aiChange.after === content);
  const sending = useTextPending(textPending, block.id);
  const shown = !!review && !preview && !editing && aiText == null && !!aiChange && (fits || !sending);
  const decides = review === "decide";
  const suggested = shown && decides && aiChange.state === CHANGE_STATES.OPEN;
  const diff = shown && fits && textual ? { before: aiChange.before, after: aiChange.after } : null;
  const changedSince = shown && !fits;
  const reviewMark = shown ? ` aiReview aiReview-${aiChange.type}` : "";
  const tracked = useReviewing() && !!review;
  useEffect(() => { if (suggested) guideEvents.emit("note.aiChange"); }, [suggested]);
  const reviewSource = useMemo(() => (diff?.before ? diffMarkdown(diff.before, diff.after) : null),
    [diff?.before, diff?.after]);
  // Identity-stable wrapper so the memoized BlockMarkdown never sees a fresh
  // callback (rowProps closures are rebuilt every App render) yet always
  // calls the latest one — same idiom as pdfViewer's stableCbs.
  const refClickRef = useRef(null);
  refClickRef.current = onBlockRefClick;
  const stableRefClick = useRef((id) => refClickRef.current?.(id)).current;
  // Same identity-stable idiom for task-checkbox toggles: flip the nth
  // `[ ]`/`[x]` marker in the source (list task items only — the regex mirrors
  // what remark-gfm turns into checkboxes).
  const taskToggleRef = useRef(null);
  taskToggleRef.current = (idx, checked) => {
    const newVal = toggleTaskMarker(block.content || "", idx, checked);
    if (newVal !== block.content) onChangeText(block.id, newVal);
  };
  const stableTaskToggle = useRef((idx, checked) => taskToggleRef.current?.(idx, checked)).current;
  const previewPressRef = useRef(null);
  previewPressRef.current = () => onStartEdit(block.id, true, null);
  const stablePreviewPress = useRef(() => previewPressRef.current()).current;
  // In-place edits on ![[embed]] cards write to the SOURCE block. A source on
  // the current page goes through onChangeText (state + debounced autosave —
  // a direct PUT would be reverted by the page's own autosave); a cross-page
  // source is PUT directly with `base`, the text the card's edit was made
  // from, so the server merges it into what the source says now (someone may
  // have edited it on its own page since the card read it). The ref cache
  // shows the edit at once and then takes the stored text from the answer; a
  // refused write says so and reloads the source's real text.
  const embedEditRef = useRef(null);
  embedEditRef.current = (refId, newContent, base) => {
    if (lookupBlock?.(refId)) {
      onChangeText(refId, newContent);
      return;
    }
    const seq = (_embedWrites.get(refId) || 0) + 1;
    _embedWrites.set(refId, seq);
    onCacheRef?.(refId, { content: newContent }); // merge-write keeps page_title etc.
    apiJson(`${API}/blocks/${refId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: newContent, base }),
    }).then((res) => {
      if (_embedWrites.get(refId) === seq && res?.content != null && res.content !== newContent) {
        onCacheRef?.(refId, { content: res.content });
      }
    }).catch((err) => {
      onStatus?.(t("Couldn't save the change to the embedded note: {message}", { message: err.message }));
      onFetchRefs?.([refId]);
    });
  };
  const stableEmbedEdit = useRef((id, c, b) => embedEditRef.current?.(id, c, b)).current;
  // Hover tools on rendered images/tables (mdTools): edits are text
  // transforms on the nth construct in this block's source. A null result
  // means the scan couldn't locate it — no-op rather than corrupt.
  const imageEditRef = useRef(null);
  imageEditRef.current = (idx, action, payload) => {
    const newVal = applyImageEdit(block.content || "", idx, action, payload);
    if (newVal != null && newVal !== block.content) {
      onChangeText(block.id, newVal);
    }
  };
  const stableImageEdit = useRef((i, a, p) => imageEditRef.current?.(i, a, p)).current;
  const diagramEditRef = useRef(null);
  diagramEditRef.current = (idx, width) => {
    const newVal = setDiagramWidth(block.content || "", idx, width);
    if (newVal != null && newVal !== block.content) onChangeText(block.id, newVal);
  };
  const stableDiagramEdit = useRef((i, w) => diagramEditRef.current?.(i, w)).current;
  const tableEditRef = useRef(null);
  tableEditRef.current = (idx, op) => {
    const newVal = applyTableEdit(block.content || "", idx, op);
    if (newVal != null && newVal !== block.content) {
      onChangeText(block.id, newVal);
    }
  };
  const stableTableEdit = useRef((i, o) => tableEditRef.current?.(i, o)).current;
  // A link changed through its card in the rendered view (BlockMarkdown's
  // onLinkEdit): the nth link of `key` in this block's source, rewritten
  // (linkEdit.js). One the scan can't find is left alone.
  const linkEditRef = useRef(null);
  linkEditRef.current = (key, n, change) => {
    const content = block.content || "";
    const span = nthLinkSpan(content, key, n, noteUrl);
    const newVal = span ? applyLinkChange(content, span, change) : null;
    if (newVal != null && newVal !== content) onChangeText(block.id, newVal);
  };
  const stableLinkEdit = useRef((k, n, c) => linkEditRef.current?.(k, n, c)).current;
  // The object frame's menu and drag (MdObject.jsx): the nth image / table /
  // diagram of this block as a source range. "Edit source" opens the raw
  // editor with the caret on it (the click-to-source path with a known
  // offset); a move is App's one-transition tree edit (onMoveObject); the
  // drag publishes the object for App's block drop handlers. "Copy image"
  // copies the picture the frame shows, not its source.
  const objectActionRef = useRef(null);
  objectActionRef.current = (kind, idx, action, e, picture) => {
    const content = block.content || "";
    const obj = findObject(content, kind, idx);
    if (!obj) return;
    if (action === "editRaw") {
      // One character in: the editor keeps an object whose boundary the
      // caret merely touches, so the source shows only from inside it.
      clickPosRef.current = { x: e?.clientX || 0, y: e?.clientY || 0, offset: obj.from + 1 };
      setFocusedId(block.id);
      onStartEdit(block.id, true, clickPosRef.current);
    } else if (action === "copy") {
      sourceCopied(content.slice(obj.from, obj.to));
      copyText(content.slice(obj.from, obj.to));
      onStatus?.(t("Copied as markdown"));
    } else if (action === "copyImage") {
      copyImage(picture).then((ok) => onStatus?.(ok ? t("Copied image") : t("Could not copy the image")));
    } else if (action === "delete") {
      onChangeText(block.id, cutObject(content, obj).content);
    } else if (action === "moveNewAbove" || action === "moveNewBelow") {
      onMoveObject?.({ sourceId: block.id, kind, idx, target: { type: "sibling", id: block.id, above: action === "moveNewAbove" } });
    } else if (action === "moveToPage") {
      onMoveObject?.({ sourceId: block.id, kind, idx, target: { type: "page" } });
    } else if (action === "dragStart") {
      const md = cutObject(content, obj).md;
      e.dataTransfer.setData("text/plain", md);
      e.dataTransfer.setData(OBJECT_DRAG_TYPE, kind);
      e.dataTransfer.effectAllowed = "move";
      _dragState.fragment = { blockId: block.id, kind, idx };
    } else if (action === "dragEnd") {
      _dragState.fragment = null;
      _dragState.dropTarget = null;
      window._gammaSetDropTarget?.(null);
    }
  };
  const stableObjectAction = useRef((k, i, a, e, p) => objectActionRef.current?.(k, i, a, e, p)).current;
  // The editor's picture / table widgets drag through the same action.
  const stableObjectDrag = useRef((k, i, phase, e) =>
    objectActionRef.current?.(k, i, phase === "start" ? "dragStart" : "dragEnd", e)).current;
  // An object dragged over / dropped into THIS block's open editor (the
  // editor's capture handlers): the drop line at the line boundary it would
  // land on, then App's one-transition move into this block there. A
  // boundary inside a fence or display math goes to the construct's start.
  const objectDropRef = useRef(null);
  objectDropRef.current = {
    over: ({ offset, rect }) => {
      const dt = { targetId: block.id, inside: true, offset, rect };
      _dragState.dropTarget = dt;
      window._gammaSetDropTarget?.(dt);
    },
    drop: ({ offset }) => {
      const frag = _dragState.fragment;
      _dragState.fragment = null;
      _dragState.dropTarget = null;
      window._gammaSetDropTarget?.(null);
      if (!frag) return;
      const content = block.content || "";
      const at = offset == null ? null : gapInSource(content, offset, blockSpans(content)).offset;
      onMoveObject?.({ sourceId: frag.blockId, kind: frag.kind, idx: frag.idx, target: { type: "inside", id: block.id, offset: at } });
    },
  };
  const stableObjectDragOver = useRef((p) => objectDropRef.current?.over(p)).current;
  const stableObjectDrop = useRef((p) => objectDropRef.current?.drop(p)).current;
  // The [[ref]] chip and Gamma-link card labels come resolved from App
  // (refLabels.js, once per tree change): `refLabels`.
  // The [[ link picker (useRefPicker.js): a picked row's [[id]] goes in
  // through the row's own text path, the caret after it a frame later.
  const refPicker = useRefPicker({
    editorRef: ref, excludeId: block.id, pages, rootId, near, lookupBlock, refCache, onCacheRef,
    write: (edit) => {
      const ta = ref.current;
      onChangeText(block.id, edit.value);
      requestAnimationFrame(() => {
        ta.setSelectionRange(edit.caret, edit.caret);
        ta.focus();
      });
    },
  });
  // Live LaTeX aids (preview + \command autocomplete) — the shared hook.
  const { mathUi, setMathUi, mathAcIdx, updateMathUi, acceptCompletion, acKey, tabJumpKey } = useMathUi();
  // "/" command menu (useSlashMenu.js): every command a note can run; the
  // text goes in through the row's own text path, the caret a frame later.
  const slash = useSlashMenu({
    editorRef: ref, refPicker,
    can: { newPage: !!onNewPage, sheet: !!onInsertSheet, image: true, embed: true },
    setText: (newVal, selStart, selEnd) => {
      const ta = ref.current;
      onChangeText(block.id, newVal);
      requestAnimationFrame(() => {
        try { ta.setSelectionRange(selStart, selEnd ?? selStart); } catch (_) {}
        ta.focus();
        updateMathUi(ta, false);
      });
    },
    onRun: (c, value, start) => { if (c.name === "table") noteTableMade(block.id, value, start); },
    actions: (value, start, cursor) => ({
      // "/note": the block becomes a sheet of paper when nothing else is in
      // it, else a sheet goes in after it (App's onInsertSheet).
      insertSheet: () => onInsertSheet(block.id, value.slice(0, start) + value.slice(cursor)),
      // "/page": its [[link]] is in the text already. The chip knows its
      // label before the page exists (an unknown id would be asked about,
      // and called missing); App's onNewPage makes the page and opens it.
      newPage: (id) => {
        onCacheRef?.(id, { content: t("Untitled"), page_title: t("Untitled") });
        onNewPage(id, block.id);
      },
      // The file dialog blurs the editor (which exits edit mode), so the
      // upload appends to the value captured here, with "/image" removed.
      pickImage: () => {
        const base = value.slice(0, start) + value.slice(cursor);
        pickFiles({ accept: "image/*" }, async ([file]) => {
          const url = await uploadImage(file);
          if (url) onChangeText(block.id, (base ? base + "\n" : "") + `![](${url})`);
        });
      },
    }),
  });
  // "@" mention menu (useMentionMenu.js): a picked reminder wakes the
  // reminders, "Invite…" opens the Share popover — inside the key press or
  // click, the gesture a notification prompt needs.
  const atPicker = useMentionMenu({
    editorRef: ref, people: mentions.people, me: mentions.me, pages, rootId, near, canInvite: !!onInvite, onCacheRef,
    onPicked: (row) => {
      if (row.kind === "remind") onReminderSet?.();
      if (row.kind === "invite") onInvite?.();
    },
  });
  // Notion-style "Paste as" chooser after pasting a URL: the URL text is
  // already inserted; { start, end, url, value, items, anchor }, `value` the
  // block's text with the paste in. Pasted text also has `text`, as copied
  // (`url` is what went in, placed at the line's level), and `restore`, what
  // [start, end) held before the paste. Any further edit, caret move or blur
  // keeps the URL and dismisses the menu.
  const [pasteMenu, setPasteMenu] = useState(null);
  const [pasteIdx, setPasteIdx] = useState(0);
  const [fileDragOver, setFileDragOver] = useState(false);
  const uploadingRef = useRef(false);

  // Resolve cross-note refs and Gamma link targets found in content
  useEffect(() => {
    if (!block.content || !onFetchRefs) return;
    const unknown = refIdsOf(block).filter(([id]) => !lookupBlock?.(id) && !refCache?.[id]);
    // Only a [[ref]]'s id is asked about when the search misses it (a Gamma
    // link may name another server's page).
    if (unknown.length > 0) onFetchRefs(unknown.map(([id]) => id), unknown.filter(([, ref]) => ref).map(([id]) => id));
  }, [block.content]);

  function acceptLatexAc(c) { acceptCompletion(ref.current, c); }

  // The new-block key closes this row's editor when the caret leaves it, and
  // the close would pretty-print its tables as a second undo step: they go
  // into the key's own step instead.
  const newBlockFormatted = (id, plan) => onNewBlock?.(id,
    plan.stay || plan.above ? plan : { ...plan, keep: formatTables(plan.keep) ?? plan.keep });

  // What a block command runs with (blockCommands.js): the row's keydown
  // dispatches with it, and the editing bar builds one per press.
  const commandContext = () => ({
    block, tree: getTree?.(), view, folded: collapsed, readOnly, editor: ref.current,
    row: { onHop, onMoveBlock, onDuplicate, onDelete, onEnterSibling, onNewBlock: newBlockFormatted, onIndent, onOutdent, onToggle, onAddToChat, onMoveToPage, onComment, onProperties },
  });
  // While this row's editor is open, the tree's editing bar is this row's.
  useEditBarRow(!readOnly && editing, commandContext);

  useEffect(() => {
    registerRef(block.id, ref);
  }, [block.id, registerRef]);

  // Caret-at-click placement happens inside BlockCmEditor on mount (at the
  // source offset the click mapped to, else posAtCoords); drop the captured
  // click once edit mode is entered so later re-renders don't reuse it.
  useEffect(() => {
    if (editing) clickPosRef.current = null;
  }, [editing]);
  // Leaving raw editing pretty-prints any tables in the block. Watched on the
  // editMode transition (not the editor's onBlur — switching blocks
  // preventDefaults the mousedown, so the editor unmounts without a blur).
  const wasEditingRef = useRef(false);
  useEffect(() => {
    if (wasEditingRef.current && !editing && !readOnly) {
      const formatted = formatTables(block.content || "");
      if (formatted != null) onChangeText(block.id, formatted);
    }
    wasEditingRef.current = !!editing;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  // A highlight on the PDF, a region of the picture or a range of a text
  // file: each row has the dot that jumps to the place, in its colour; a
  // region names no page, a range its lines.
  const isRegion = isRegionBlock(block);
  const isHighlight = isPlaceBlock(block);
  // Its place on the document (null for one placed by its page alone), its
  // colour and the passage it marks.
  const placeKey = placeKeyOf(block);
  const pos = blockPosition(block, placeKey), color = blockColor(block), quote = blockQuote(block);
  const lines = placeKey === POSITION_KEY.text ? textSpan(pos) : null;
  // How alike its text and the replaced file's were, for one matched roughly.
  const roughPercent = isHighlight ? roughMatchPercent(pos) : null;
  // The highlight made last: its card is the one the highlights topic's
  // Show me points at (guide/recent.js).
  const recentHighlight = useIsRecent("highlight", block.id);
  // A handwriting group (docs/dev/handwriting.md): pen marker + the strokes
  // as a card; its content is the caption. A text box
  // (docs/dev/text_boxes.md): a T marker; its content is the box's text. A
  // picture (docs/dev/pictures.md): a picture marker + the picture as placed
  // as a card; its content is the caption.
  const isInk = isInkGroup(block);
  const isBox = !isInk && isTextBox(block);
  const isPic = isPicture(block);
  // A recording (docs/dev/recording.md): a mic marker, its content the
  // title, the card under it the player. Any block written during a
  // recording carries `t0`: while that recording plays the row is shaded
  // until its moment is reached, and a glyph in the margin plays from it.
  const isRec = !isInk && !isBox && !isPic && isRecordingBlock(block);
  const recordings = useRecordings();
  const replayState = useBlockFrame(block.properties?.t0);
  const recorded = recordings?.covers(block.properties?.t0);
  // A box or a picture under a sheet is on that sheet, whatever pdf_page it
  // still carries (markup/textBox.js textBoxesBySurface, picture.js
  // picturesBySurface): it names no PDF page.
  const shownPage = (isBox || isPic) && onSheet ? null : blockPage(block);
  const hasChildren = (block.children?.length || 0) > 0;

  function trackGapLine(e) {
    const el = e.currentTarget;
    const gap = renderedGaps(el)
      .find((g) => Math.abs(e.clientY - g.y) <= g.half);
    const top = gap ? gap.y - el.getBoundingClientRect().top : null;
    setGapLine((cur) => (cur?.top === top ? cur : gap ? { top, half: gap.half, below: gap.below } : null));
  }

  function handleFileDragOver(e) {
    // a preview takes no files: the drop goes on to whatever holds the tree
    if (preview) return;
    if (!e.dataTransfer?.types || !Array.from(e.dataTransfer.types).includes("Files")) return;
    if (!e.dataTransfer?.items) return;
    // Any file lands in the block: images inline, everything else — PDFs too;
    // a page's DOCUMENT is attached from the header, never by a drop — as a
    // file chip.
    const hasFile = Array.from(e.dataTransfer.items).some((item) => item.kind === "file");
    if (!hasFile) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    // Images over the sheet this row draws are its pictures: the sheet takes
    // that drop (markup/PictureLayer.jsx), so the row shows no outline.
    setFileDragOver(readOnly || !picturesDrag(e));
  }

  function handleFileDragLeave(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) setFileDragOver(false);
  }

  async function uploadImage(file) {
    if (uploadingRef.current) return null;
    uploadingRef.current = true;
    try {
      return await uploadImageFile(file);
    } finally { uploadingRef.current = false; }
  }

  // Every dropped file lands in this block, one line each: images inline,
  // the rest as file chips (uploaded in order; a refused one is skipped).
  async function handleFileDrop(e) {
    if (preview) return;
    e.preventDefault();
    e.stopPropagation();
    setFileDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length || uploadingRef.current) return;
    uploadingRef.current = true;
    try {
      const lines = await uploadFilesAsLines(files);
      if (lines.length) onChangeText(block.id, [block.content || "", ...lines].join("\n").replace(/^\n/, ""));
    } finally { uploadingRef.current = false; }
  }

  // A gamma block link pastes as mention chip / synced embed / plain URL; a
  // page link pastes as the link card, a citation or a file's line link as
  // the citation pill; any other URL pastes as-is (the link chip) or as a
  // titled markdown link.
  function pasteAsItems(link) {
    if (link?.kind === "block") {
      const blockId = link.blockId;
      return [
        { name: "mention", icon: "link", label: T("Mention"), hint: T("inline chip"), make: () => `[[${blockId}]]` },
        { name: "synced", icon: "embed", label: T("Synced block"), hint: T("live embed"), make: () => `![[${blockId}]]` },
        { name: "url", icon: "url", label: "URL", hint: T("keep the link") },
      ];
    }
    if (link?.kind === "citation") {
      return [
        { name: "gamma", icon: "citation", label: T("Citation"), hint: t("passage on p. {page}", { page: link.page }) },
        { name: "url", icon: "url", label: "URL", hint: T("keep the link") },
      ];
    }
    if (link?.kind === "line") {
      const hint = link.to > link.line
        ? t("lines {from}–{to} of the file", { from: link.line, to: link.to })
        : t("line {n} of the file", { n: link.line });
      return [
        { name: "gamma", icon: "citation", label: T("Line link"), hint },
        { name: "url", icon: "url", label: "URL", hint: T("keep the link") },
      ];
    }
    if (link?.kind === "page") {
      return [
        { name: "gamma", icon: "pageCard", label: T("Page link"), hint: T("card with the title") },
        { name: "url", icon: "url", label: "URL", hint: T("keep the link") },
      ];
    }
    return [
      { name: "url", icon: "url", label: "URL", hint: T("link chip") },
      { name: "titled", icon: "title", label: T("Titled link"), hint: T("fetch the page title") },
    ];
  }

  // The chooser's rows for a pasted text's placements
  // (mdLines.pastePlacements), the one already in first, named by the
  // container the paste landed in; each puts its text over the paste.
  function placementItems(placed) {
    const hints = {
      here: { quote: T("in this quote"), list: T("next to this item") },
      nested: { quote: T("in a quote inside it"), list: T("under this item") },
    };
    return placed.options.map((o) => {
      const make = () => o.insert;
      if (o.name === "copied") return { name: o.name, icon: "copy", label: T("As copied"), hint: T("exactly as on the clipboard"), make };
      if (placed.kind === "none") return { name: o.name, icon: "text", label: T("Text"), hint: T("keep in this block"), make };
      const icon = o.name === "nested" ? "indent" : placed.kind === "quote" ? "quote" : "bullet";
      return { name: o.name, icon, label: o.name === "nested" ? T("Nested") : T("At this level"), hint: hints[o.name][placed.kind], make };
    });
  }

  function applyPasteAs(item) {
    const pm = pasteMenu;
    setPasteMenu(null);
    const ta = ref.current;
    if (!pm || !ta) return;
    // What the chooser makes of the paste is part of the paste: one undo
    // step takes both back (foldEdit), while the block still holds what the
    // paste left it (a title fetched late can land after more typing).
    const folds = () => ta.value === pm.value;
    // True once the text is in; false when the paste was abandoned.
    const doReplace = (text) => {
      // The pasted URL must still be where we left it (typing dismisses the
      // menu, but an async titled-link fetch can land late).
      if (!ta.view || ta.value.slice(pm.start, pm.end) !== pm.url) return false;
      ta.view.dispatch({
        changes: { from: pm.start, to: pm.end, insert: text },
        selection: { anchor: pm.start + text.length },
        userEvent: "input",
        annotations: folds() ? foldEdit.of(true) : [],
      });
      ta.focus();
      return true;
    };
    if (item.make) {
      let text = item.make();
      const val = ta.value || "";
      if (item.block) {
        // A block-level construct (a table) must start and end on its own
        // line — pad like the direct html-table paste does.
        if (pm.start > 0 && val[pm.start - 1] !== "\n") text = "\n" + text;
        if (pm.end < val.length && val[pm.end] !== "\n") text += "\n";
      }
      // Only a table that landed counts toward the tables tip.
      if (doReplace(text) && item.name === "table") noteTableMade(block.id, val, pm.start);
    } else if (item.name === "blocks") {
      // Notes this tab copied go back as they were (the clip was theirs:
      // sourceCopy.js remembers them); other text is parsed server-side (the
      // .md file import's parser). Then the pasted text leaves this block and
      // App inserts the blocks. A paste that can't be split (the server takes
      // at most 5 MB and markdown_import.MAX_BLOCKS blocks) stays text, and
      // says so.
      const own = validateBlocks(pm.gamma);
      (own ? Promise.resolve({ payload: own }) : apiJson(`${API}/markdown-blocks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: pm.text ?? pm.url }),
      }).then((d) => ({ nodes: d?.blocks || [] }))).then((source) => {
        if (source.nodes && !source.nodes.length) return;
        if (ta.value.slice(pm.start, pm.end) !== pm.url) return; // edited since
        const restore = pm.restore || "";
        const fold = folds();
        ta.view?.dispatch({
          changes: { from: pm.start, to: pm.end, insert: restore },
          selection: { anchor: pm.start + restore.length },
          userEvent: "input",
          annotations: fold ? foldEdit.of(true) : [],
        });
        // Pasted into an empty line: the blocks take this block's place.
        onPasteBlocks?.(block.id, source, { replace: !(ta.value || "").trim() && !block.children?.length, fold });
      }).catch((err) => onStatus?.(err.status === 413
        ? t("The paste is too large to split into blocks; it stays as text.")
        : t("Couldn't split the paste into blocks ({message}); it stays as text.", { message: err.message })));
    } else if (item.name === "gamma") {
      // Stored host-free: the note keeps working when this library moves to
      // another server (a desktop sidecar, the NAS, a mirror).
      const url = relativeGammaLink(pm.url, window.location.origin);
      const link = pm.link;
      const pageId = gammaLinkId(link);
      // A line link reads as the file's name and line ("method.tex:7",
      // "method.tex:3–5"), what the AI's citation rule writes.
      const lines = link.to > link.line ? `${link.line}–${link.to}` : `${link.line}`;
      const fallback = link.kind === "citation" ? `p. ${link.page}` : link.kind === "line" ? linePlace(link) : "page";
      fetch(withShare(`${API}/block-search?ids=${encodeURIComponent(pageId)}`))
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          const b = d?.blocks?.[0];
          const title = (b?.page_title || b?.content || "").replace(/[[\]\n]/g, " ").trim();
          const label = !title ? fallback
            : link.kind === "citation" ? `${title}, p. ${link.page}`
              : link.kind === "line" ? `${title}:${lines}` : title;
          doReplace(`[${label}](${url})`);
        })
        .catch(() => doReplace(`[${fallback}](${url})`));
    } else if (item.name === "titled") {
      // The title the link chip shows (webLinks, asked once per address),
      // else the site's name, also when the title could not be asked.
      loadSitePreview(pm.url).then(({ title }) => {
        const label = (title || "").replace(/[[\]\n]/g, " ").trim() || hostOf(pm.url) || pm.url;
        doReplace(`[${label}](${pm.url})`);
      });
    }
    // "url" / "text": keep the pasted text as-is
  }

  // Paste files while editing (a screenshot, a PDF or any file copied from
  // the file manager) → upload and insert the markdown at the cursor: images
  // inline, the rest as file chips. A single-URL text paste inserts the URL
  // and opens the "Paste as" chooser. Other text falls through to the
  // browser default.
  async function handleEditorPaste(e) {
    const files = clipboardFiles(e);
    if (!files.length) {
      const ta = ref.current;
      // Notes copied in Gamma (editor/blockClipboard.js): several, nested,
      // or more than their text go in as the blocks they were, beside this
      // one (in its place when it is an empty line), with no chooser, and
      // the selected text goes once they are in; one plain note's text goes
      // in at the caret below, as written.
      const own = readBlocks(e.clipboardData);
      const ownText = own ? noteText(own) : null;
      if (own && ownText === null && ta && onPasteBlocks) {
        e.preventDefault();
        const from = ta.selectionStart, to = ta.selectionEnd, val = ta.value || "";
        const empty = !(val.slice(0, from) + val.slice(to)).trim() && !block.children?.length;
        if (onPasteBlocks(block.id, { payload: own }, { replace: empty }) && to > from) {
          ta.view?.dispatch({ changes: { from, to }, selection: { anchor: from }, userEvent: "delete" });
        }
        return;
      }
      // A clipboard that IS one html table (Excel / Sheets / a copied
      // rendered table) pastes as a markdown table.
      const html = e.clipboardData?.getData("text/html") || "";
      if (ta && /<table[\s>]/i.test(html)) {
        const md = htmlTableToMarkdown(html);
        if (md) {
          e.preventDefault();
          const start = ta.selectionStart, end = ta.selectionEnd;
          const val = ta.value || "";
          const lead = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
          const trail = end < val.length && val[end] !== "\n" ? "\n" : "";
          const insert = lead + md + trail;
          ta.view?.dispatch({
            changes: { from: start, to: end, insert },
            selection: { anchor: start + lead.length + md.length },
            userEvent: "input",
          });
          noteTableMade(block.id, val, start);
          return;
        }
      }
      // CRLF must not reach a CodeMirror dispatch — the state rejects "\r",
      // which would swallow the paste after preventDefault already fired.
      const clip = (e.clipboardData?.getData("text/plain") || "").replace(/\r\n?/g, "\n");
      if (ta && /^https?:\/\/\S+$/i.test(clip.trim())) {
        const url = clip.trim();
        e.preventDefault();
        const start = ta.selectionStart;
        ta.view?.dispatch({
          changes: { from: start, to: ta.selectionEnd, insert: url },
          selection: { anchor: start + url.length },
          userEvent: "input",
        });
        const gammaLink = parseGammaLink(url, window.location.origin);
        const anchor = ta.caretCoords(start), value = ta.value;
        // After the onChange the dispatch just fired (it clears pasteMenu).
        requestAnimationFrame(() => {
          setPasteMenu({ start, end: start + url.length, url, value, link: gammaLink, items: pasteAsItems(gammaLink), anchor });
          setPasteIdx(0);
        });
        return;
      }
      // Structured text — spreadsheet cells (strict TSV) or a multi-line
      // outline — pastes and offers the chooser, same pattern as URLs.
      // Outside code and $$ math its lines move to the level of the line
      // they land on (mdLines.pastePlacements: in its quote, beside or
      // under its list item), and the chooser offers the other placements
      // and the text as copied. One line pasted onto an empty item takes
      // the item's place, with no chooser unless its math converted.
      const val = ta?.value || "";
      const from = ta?.selectionStart, to = ta?.selectionEnd;
      // Its \( \) and \[ \] math comes in as the $ and $$ a note renders
      // (pasteMath.js), and the chooser then always offers the text as copied;
      // a note's own source copied in Gamma stays as it is (sourceCopy.js).
      const mathed = ta && !(isSourceCopy(clip) || ownText !== null) ? pasteMath(val, from, clip) : clip;
      const converted = mathed !== clip;
      const text = mathed.trim();
      const tsvMd = ta ? tsvToMarkdown(text) : null;
      const multiline = text.split("\n").filter((l) => l.trim()).length >= 2;
      // Placed, the lines keep their indentation: only the blank lines
      // around them go.
      const shape = (s) => s.replace(/^\s*\n/, "").trimEnd();
      // Code and $$ take a paste as it is, each line behind their own marks
      // (a quote's, a list item's indent), so it stays in them.
      const coded = ta?.view ? codePaste(val, from, clip) : null;
      if (coded !== null) {
        e.preventDefault();
        const insert = coded;
        ta.view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          userEvent: "input",
        });
        return;
      }
      const placed = ta?.view && !tsvMd && codeMarksAt(val, from) === null
        ? pastePlacements(val, from, to, shape(mathed), shape(clip)) : null;
      if (placed && !multiline && !converted) {
        e.preventDefault();
        const insert = placed.options[0].insert;
        ta.view.dispatch({
          changes: { from: placed.from, to: placed.to, insert },
          selection: { anchor: placed.from + insert.length },
          userEvent: "input",
        });
        return;
      }
      const structured = tsvMd || multiline;
      if (ta && ta.view && (converted || ((onPasteBlocks || placed) && structured))) {
        e.preventDefault();
        // One line goes in whole at the caret, untrimmed.
        const [put, copied] = structured ? [text, clip.trim()] : [mathed, clip];
        const start = placed ? placed.from : from;
        const end = placed ? placed.to : to;
        const insert = placed ? placed.options[0].insert : put;
        ta.view.dispatch({
          changes: { from: start, to: end, insert },
          selection: { anchor: start + insert.length },
          userEvent: "input",
        });
        const items = [
          ...(tsvMd ? [{ name: "table", icon: "table", label: T("Table"), hint: T("markdown table"), block: true, make: () => tsvMd }] : []),
          ...(placed ? placementItems(placed)
            : structured ? [{ name: "text", icon: "text", label: T("Text"), hint: T("keep in this block") }]
            : [{ name: "math", icon: "math", label: T("Math"), hint: T("formulas as $ and $$") }]),
          // A placement keeps the clipboard's math in its own "As copied" row.
          ...(converted && !placed
            ? [{ name: "copied", icon: "copy", label: T("As copied"), hint: T("exactly as on the clipboard"), make: () => copied }] : []),
          ...(onPasteBlocks && structured ? [{ name: "blocks", icon: "blocks", label: T("Blocks"), hint: T("split into nested blocks") }] : []),
        ];
        const anchor = ta.caretCoords(from);
        // `restore`: the range as it was, without the paste (Blocks puts it back).
        const restore = val.slice(start, from) + val.slice(to, end);
        // `gamma`: the notes this tab copied, when that was the clip (the raw
        // clip: `text` is trimmed), which Blocks puts back as they were.
        const gamma = copiedBlocks(clip), value = ta.value;
        requestAnimationFrame(() => {
          setPasteMenu({ start, end: start + insert.length, url: insert, value, text, restore, items, anchor, gamma });
          setPasteIdx(0);
        });
      }
      return;
    }
    e.preventDefault();
    const ta = ref.current;
    // Capture the cursor now — the upload takes a beat and focus may move.
    const start = ta ? ta.selectionStart : null;
    const end = ta ? ta.selectionEnd : null;
    if (uploadingRef.current) return;
    uploadingRef.current = true;
    let md;
    try { md = (await uploadFilesAsLines(files)).join("\n"); } finally { uploadingRef.current = false; }
    if (!md) return;
    const val = (ta ? ta.value : block.content) || "";
    if (start != null) {
      onChangeText(block.id, val.slice(0, start) + md + val.slice(end));
      requestAnimationFrame(() => {
        try { ta.setSelectionRange(start + md.length, start + md.length); } catch (_) {}
      });
    } else {
      onChangeText(block.id, val + "\n" + md);
    }
  }

  return (
    <div className={`blockRowWrap${fileDragOver ? " fileDragOver" : ""}`} data-block-id={block.id}
      {...(shown ? shownMark(aiChange) : null)}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
          handleFileDragOver(e);
          return;
        }
        onBlockDragOver?.(e, block);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        handleFileDragLeave(e);
        onBlockDragLeave?.();
      }}
      onDrop={(e) => {
        if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
          handleFileDrop(e);
          return;
        }
        onBlockDrop?.(e, block);
      }}
    >
      {rowPeers?.length ? <PeerChips peers={rowPeers} /> : null}
      {readonlyHere ? <ZoteroReadonlyBadge props={block.properties} besideChip={Boolean(merges?.get(block.id))} /> : null}
      {merges?.get(block.id) ? (
        <MergeChip conflict={merges.get(block.id)} onResolve={onResolveMerge} nav={mergeNav?.(block.id)}
          open={mergeOpen === block.id} onOpenChange={(v) => onMergeOpen?.(v ? block.id : null)} />
      ) : null}
      <div
        className={`blockRow ${focusedId === block.id ? "focused" : ""}${selected ? " selected" : ""}${flashingId === block.id ? " landed" : ""}${replayState ? (replayState === "pending" ? " replayPending" : " replayReached") : ""}${aiMark ? ` ai-${aiMark.kind} aiMark${aiMark.n % 2}` : ""}${scanIdx != null ? ` ai-scan aiMark${aiScan.n % 2}` : ""}${reviewMark}${peerEditing ? ` peerOn peer-${personColor(peerEditing.name)}` : ""}`}
        style={scanIdx != null ? { animationDelay: `${Math.min(scanIdx * 45, 1600)}ms` } : undefined}
        onMouseDown={(e) => {
          if (e.button !== 0) return; // right-click is the context menu's
          // (a page drawn in the notes is written on, not a place for the caret)
          if (e.target.closest("button, textarea, input, a, .noteSheet")) return;
          setFocusedId(block.id);
          // Clicking anywhere on a highlight's card jumps the PDF to it —
          // not just the little colored dot. Ctrl+click appends the quote to
          // the chat selection, same as clicking the highlight on the PDF.
          if (isHighlight) onJump?.(block.id, e.ctrlKey || e.metaKey);
          // Ctrl on any other block: decided on click (below) — a Ctrl+drag
          // selects note text for a chip instead, so the editor must not open
          // and the selection must be allowed to start.
          else if ((e.ctrlKey || e.metaKey) && onAddToChat && !editing) return;
          if (!readOnly && !editing) {
            // The raw source lays out differently from the rendered view it
            // replaces: find the clicked character in the source by its text
            // (or, on a gap line, where the block below the gap starts).
            const content = block.content || "";
            const rendered = e.currentTarget.querySelector(".blockRendered");
            // A change drawn in place holds text the source does not:
            // the editor puts the caret at the press's point instead.
            if (rendered?.hasAttribute("data-diff")) {
              clickPosRef.current = { x: e.clientX, y: e.clientY, offset: null };
              e.preventDefault();
              onStartEdit(block.id, true, clickPosRef.current);
              return;
            }
            // A press on an object frame's margin (beside a picture or
            // table): the caret goes to the object's near end — the editor
            // keeps it rendered there, and the caret is right where the
            // press was. (Its body never gets here: the frame selects.)
            // (Frames inside an embed card belong to another block.)
            const ownFrame = (f) => f && rendered?.contains(f) && !f.closest(".blockEmbedCard") ? f : null;
            const objectOffset = (f) => {
              const o = findObject(content, f.dataset.kind, Number(f.dataset.idx));
              if (!o) return null;
              const fr = f.getBoundingClientRect();
              // Beside it (same line): left / right decide; else above / below.
              const beside = e.clientY >= fr.top && e.clientY <= fr.bottom;
              const after = beside ? e.clientX > fr.left + fr.width / 2 : e.clientY >= fr.top + fr.height / 2;
              return after ? o.to : o.from;
            };
            const frame = ownFrame(e.target.closest(".mdObject"));
            const frameOffset = frame ? objectOffset(frame) : null;
            if (frameOffset != null) {
              clickPosRef.current = { x: e.clientX, y: e.clientY, offset: frameOffset };
              setGapLine(null);
              e.preventDefault();
              onStartEdit(block.id, true, clickPosRef.current);
              return;
            }
            const below = e.target.closest(".mdGapLine") && gapLine?.below;
            const start = below ? blockStartInSource(rendered, content, below) : null;
            if (start != null) {
              const gap = gapInSource(content, start, blockSpans(content));
              clickPosRef.current = { x: e.clientX, y: e.clientY, offset: gap.offset, insertLine: gap.insert };
            } else {
              let offset = sourceOffsetAtPoint(rendered, content, e.clientX, e.clientY);
              if (offset == null && rendered) {
                // No text under the press — the blank beside a centred
                // picture, say: the object on that line, before or after it.
                const near = [...rendered.querySelectorAll(".mdObject")].map(ownFrame).find((f) => {
                  if (!f) return false;
                  const r = f.getBoundingClientRect();
                  return e.clientY >= r.top && e.clientY <= r.bottom;
                });
                if (near) offset = objectOffset(near);
              }
              clickPosRef.current = { x: e.clientX, y: e.clientY, offset };
            }
            setGapLine(null);
            e.preventDefault();
            onStartEdit(block.id, true, clickPosRef.current);
          }
        }}
        onClick={(e) => {
          // Ctrl+click attaches the block to the next chat message (a chip
          // with its id, so the agent can edit it) — unless the gesture
          // selected text, which App's mouseup turned into a note chip.
          if (!(e.ctrlKey || e.metaKey) || !onAddToChat || isHighlight || editing) return;
          if (e.target.closest("button, textarea, input, a, .noteSheet")) return;
          if (window.getSelection()?.toString().trim()) return;
          e.preventDefault();
          onAddToChat(block);
        }}
      >
        {hasChildren ? (
          <button
            className="collapseBtn"
            aria-expanded={!collapsed}
            aria-label={collapsed ? t("Expand children") : t("Collapse children")}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(block.id);
            }}
          >
            {/* one caret that turns (motion.css .turnCaret); turning the
                glyph rather than the button keeps the button's hit box */}
            <span className={`turnCaret${collapsed ? "" : " open"}`} aria-hidden="true">▸</span>
          </button>
        ) : (
          <span className="collapseSpacer" />
        )}
        {isHighlight && !editing ? (
          <>
            <button
              className="collapseBtn highlightDotBtn dotSlot"
              onClick={(e) => { e.stopPropagation(); onJump(block.id, e.ctrlKey || e.metaKey); }}
              title={
                lines
                  ? pos.lost
                    ? t("Not found in the current file — jump to where it was")
                    : roughPercent != null
                      ? t("Matched roughly ({n}%) after the file changed — jump to it", { n: roughPercent })
                      : lines.end > lines.line
                        ? t("Jump to lines {from}–{to}", { from: lines.line, to: lines.end })
                        : t("Jump to line {n}", { n: lines.line })
                : pos?.lost
                  ? t("Not found in the current PDF — jump to where it was")
                  : roughPercent != null
                    ? t("Matched roughly ({n}%) after the PDF was replaced — jump to it", { n: roughPercent })
                    : pos?.approx
                      ? t("Placed by estimate after the PDF was replaced — jump to it")
                      : isRegion
                        ? t("Jump to the region")
                      : pos
                        ? t("Jump to highlight") : block.properties?.linked_highlight_id
                          ? t("Jump to linked highlight") : t("Jump to page (no exact position)")
              }
            >
              {/* after the PDF was replaced (docs/dev/highlight_relocation.md): a
                  highlight whose text it no longer has is a hollow dot, app.css
                  .highlightDot.lost, in its colour; one to check (approx) keeps its
                  fill under a dashed ring, .highlightDot.approx, in its colour's
                  line tone, as the viewer draws it */}
              {pos?.lost ? (
                <span className="highlightDot lost" style={{ borderColor: color }} />
              ) : pos?.approx ? (
                <span className="highlightDot approx" style={{
                  backgroundColor: color,
                  borderColor: darkPageLine(color),
                }} />
              ) : pos && isLineStyle(blockStyle(block)) ? (
                // a passage marked by a line: its style in its colour, as the PDF draws it
                <MarkGlyph style={blockStyle(block)} color={color} size={14} />
              ) : (
                // backgroundColor in every branch: the one span takes each
                // look in turn, and a background shorthand would undo
                // .approx's clip
                <span className="highlightDot" style={{
                  // a linked highlight's colour: App's highlightColors, each a blockColor
                  backgroundColor: pos
                    ? color
                    : block.properties?.linked_highlight_id
                      ? (highlightColors?.[block.properties.linked_highlight_id] || DEFAULT_HIGHLIGHT)
                      : 'rgba(140,140,140,0.5)'
                }} />
              )}
            </button>
            {pos?.lost && onMoveHighlight ? (
              <button
                className="collapseBtn attachModeBtn"
                title={lines ? t("Move to a selection in the file") : t("Move to a selection on the PDF")}
                aria-label={lines ? t("Move to a selection in the file") : t("Move to a selection on the PDF")}
                onClick={(e) => { e.stopPropagation(); onMoveHighlight(block.id); }}
              ><LocateIcon size={12} /></button>
            ) : null}
            {!pos && block.properties?.linked_highlight_id && onUnlinkHighlight ? (
              <button
                className="collapseBtn attachModeBtn"
                title={t("Unlink highlight")}
                onClick={(e) => { e.stopPropagation(); onUnlinkHighlight(block.id); }}
              >⊘</button>
            ) : null}
            {!pos && !block.properties?.linked_highlight_id && onEnterAttachMode ? (
              <button
                className="collapseBtn attachModeBtn"
                title={t("Attach to a PDF highlight")}
                onClick={(e) => { e.stopPropagation(); onEnterAttachMode(block.id); }}
              >⊕</button>
            ) : null}
          </>
        ) : isRec && !editing ? (
          <span className="dotSlot" title={t("Recording")}><span className="recordingMarker"><MicIcon size={9} /></span></span>
        ) : (isInk || isBox || isPic) && !editing ? (
          <button
            className="collapseBtn highlightDotBtn dotSlot"
            onClick={(e) => { e.stopPropagation(); onShowOnPage?.(block.id); }}
            title={isInk
              ? (shownPage ? t("Handwriting on page {page} — click to show it", { page: shownPage }) : t("Handwriting"))
              : isPic ? (shownPage ? t("Picture on page {page} — click to show it", { page: shownPage }) : t("Picture — click to show it"))
              : shownPage ? t("Text box on page {page} — click to show it", { page: shownPage }) : t("Text box — click to show it")}
          >
            {isInk ? <span className="inkMarker"><PenIcon size={9} /></span>
              : isPic ? <span className="pictureMarker"><ImageIcon size={9} /></span>
              : <span className="textBoxMarker"><TypeIcon size={9} /></span>}
          </button>
        ) : (
          // A plain note draws nothing, its text is the row; the slot keeps
          // its left edge. The others come here with their editor open.
          <span className="dotSlot dotSlotEmpty">
            {isHighlight || isInk || isBox || isPic || isRec ? <span className="noteBulletDot" /> : null}
          </span>
        )}

        <div className="blockBody" data-guide={isInk ? "notes.ink" : isHighlight ? "notes.highlight" : undefined}
          data-guide-recent={isHighlight && recentHighlight ? "" : undefined}>
          {shownPage ? <div className="blockMeta">{`p.${shownPage}`}</div> : isRegion ? <div className="blockMeta">{t("Region of the picture")}</div> : null}
          {recorded && !isRec ? (
            <button type="button" className="replayGlyph" onClick={(e) => { e.stopPropagation(); recordings.playAt(block.properties.t0); }}
              title={t("Play the recording from when this was written")} aria-label={t("Play the recording from when this was written")}>
              <PlayIcon size={9} />
            </button>
          ) : null}

          {!readOnly && editing ? (
            <BlockCmEditor
              ref={ref}
              autoFocus
              formatting
              className={`blockEditor blockEditorCm${tracked ? " tracked" : ""}`}
              dataBlockId={block.id}
              clickPos={clickPosRef.current}
              refLabels={refLabels}
              mentions={mentions}
              remoteCursors={remoteCursors}
              onObjectDrag={stableObjectDrag}
              onObjectDragOver={stableObjectDragOver}
              onObjectDrop={stableObjectDrop}
              // A click on a cell of the editor's table: the editor blurs
              // and the rendered table opens on that cell (BlockMarkdown's
              // editKey).
              onTableCell={(idx, cell) => openTableCell(`${block.id}:${idx}`, cell)}
              renderTable={renderNoteTable}
              value={block.content || ""}
              onChange={(e) => {
                onChangeText(block.id, e.target.value, e.selectionBefore, { fold: e.fold });
                onCaret?.(block.id, e.target.selectionStart, e.target.selectionEnd);
                refPicker.onEdit(e);
                updateMathUi(e.target, true);
                slash.update(e.target, true);
                atPicker.update(e.target, true);
                setPasteMenu(null);
              }}
              onSelect={(e) => {
                onCaret?.(block.id, e.target.selectionStart, e.target.selectionEnd);
                updateMathUi(e.target, false); slash.update(e.target, false); atPicker.update(e.target, false);
                setPasteMenu(null);
              }}
              onBlur={() => {
                onStartEdit(block.id, false);
                setMathUi(null);
                slash.close();
                atPicker.close();
                setPasteMenu(null);
                setTimeout(refPicker.close, 120);
              }}
              onPaste={handleEditorPaste}
              onUndo={onUndo}
              onKeyDown={(e) => {
                // A key that confirms a word an input method is composing
                // is the input method's: it makes no block.
                if (composing(e)) return;
                if (pasteMenu) {
                  const n = pasteMenu.items.length;
                  if (e.key === "ArrowDown") { e.preventDefault(); setPasteIdx((i) => Math.min(i + 1, n - 1)); return; }
                  if (e.key === "ArrowUp") { e.preventDefault(); setPasteIdx((i) => Math.max(i - 1, 0)); return; }
                  if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); applyPasteAs(pasteMenu.items[pasteIdx]); return; }
                  if (e.key === "Escape") { e.preventDefault(); setPasteMenu(null); return; }
                }
                if (refPicker.keyDown(e)) return;
                if (slash.keyDown(e)) return;
                if (atPicker.keyDown(e)) return;
                // The \command completion's keys (useMathUi.js acKey).
                if (acKey(e, ref.current)) return;
                // Notion's way into a selection of whole notes
                // (useBlockSelection.js): Esc selects this note, its editor
                // closing; Ctrl+A on its text all selected selects every note.
                if (e.key === "Escape" && onSelectBlock) {
                  e.preventDefault();
                  onSelectBlock(block.id);
                  return;
                }
                if (onSelectAll && ref.current && chordFromEvent(e) === "Mod-a"
                  && ref.current.selectionStart === 0 && ref.current.selectionEnd === ref.current.value.length) {
                  e.preventDefault();
                  onSelectAll();
                  return;
                }
                // The block commands (blockCommands.js, docs/dev/hotkeys.md):
                // move / duplicate / delete the block, the hop to the
                // neighbouring block at the caret's top or bottom line…
                // A handled key stops here; the outliner's own keys follow,
                // then the editor's formatting keys (`formatting`).
                if (dispatchHotkey(ROW_COMMANDS, e, commandContext(), keybindings)) return;
                // Tab inside raw math (popup closed) hops between argument
                // groups (useMathUi.js tabJumpKey); with nowhere to go it
                // falls through to the outliner's indent.
                if (tabJumpKey(e, ref.current)) return;
                // Inside a code fence the outliner keys turn code-editor:
                // any Enter is a line break (never a new note) and Tab
                // indents with spaces instead of nesting the block. Enter
                // inside $$ display math (closed, or still open while being
                // typed) is a line break too — a multi-line \begin{array}
                // would otherwise split into a new note on every row. In a
                // quote or callout the new line keeps its quote marks.
                const inFence = (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey))
                  && ref.current && fenceInnerAt(ref.current.value, ref.current.selectionStart);
                const inDisplayMath = !inFence && e.key === "Enter" && ref.current
                  && !!findMathAtCursor(ref.current.value, ref.current.selectionStart)?.display;
                if (inFence || inDisplayMath) {
                  const ta = ref.current;
                  const selStart = ta.selectionStart, selEnd = ta.selectionEnd;
                  e.preventDefault();
                  const ins = e.key !== "Enter" ? "  " : codeBreak(ta.value, selStart, selEnd);
                  ta.view?.dispatch({
                    changes: { from: selStart, to: selEnd, insert: ins },
                    selection: { anchor: selStart + ins.length },
                    userEvent: "input",
                  });
                  return;
                }
                // Which Enter starts a new note is a preference (Settings →
                // Keyboard); the other one falls through to a plain line break.
                const newNoteKey = enterNewBlock ? !e.shiftKey : e.shiftKey;
                if (e.key === "Enter" && newNoteKey) {
                  e.preventDefault();
                  if (newBlockKey(commandContext())) guideEvents.emit("block.created");
                } else if (e.key === "Enter") {
                  // The line-break Enter continues markdown lists and quotes
                  // (Obsidian-style, mdLines.enterPlan): "> - [ ] foo⏎"
                  // starts the next line with "> - [ ] "; on an empty item
                  // the innermost marker goes (the list, then the quote).
                  // No marker → plain newline.
                  const ta = ref.current;
                  const cursor = ta?.selectionStart;
                  // A line break in a note with text in it, where Enter is
                  // not the new-note key: the guide says which key is.
                  if (!enterNewBlock && ta?.value.trim()) guideEvents.emit("note.lineBreak");
                  const plan = ta && cursor === ta.selectionEnd ? enterPlan(ta.value, cursor) : null;
                  if (plan) {
                    e.preventDefault();
                    // Atomic CM dispatch (change + caret together) — the
                    // onChangeText round-trip with a deferred caret would
                    // race with the next keystrokes.
                    ta.view?.dispatch({
                      changes: { from: plan.from, to: plan.to, insert: plan.insert },
                      selection: { anchor: plan.pos },
                      userEvent: plan.insert.startsWith("\n") ? "input" : "delete",
                    });
                  }
                } else if (e.key === "Tab" && !e.shiftKey) {
                  e.preventDefault();
                  onIndent(block.id);
                } else if (e.key === "Tab" && e.shiftKey) {
                  e.preventDefault();
                  onOutdent(block.id);
                } else if (e.key === "ArrowRight" && (block.children?.length || 0) > 0 && collapsed
                  && ref.current && ref.current.selectionEnd === ref.current.value.length) {
                  // At the text's end / start the arrows fold the children;
                  // anywhere else they move the caret (the Collapse / Expand
                  // children commands fold from anywhere).
                  e.preventDefault();
                  onToggle(block.id);
                } else if (e.key === "ArrowLeft" && (block.children?.length || 0) > 0 && !collapsed
                  && ref.current && ref.current.selectionStart === 0) {
                  e.preventDefault();
                  onToggle(block.id);
                } else if (e.key === "Backspace" && !(block.content || "").trim() && !quote.trim()) {
                  // The caret goes on to the end of the block shown above, as
                  // in any outliner (and the on-screen keyboard stays up). A
                  // plain note's children stay, where the indented lines under
                  // a deleted line would; a sheet's or a group's go with it.
                  e.preventDefault();
                  onDelete(block.id, { keepChildren: isPlainNote(block), focusAbove: true });
                } else if (e.key === "Backspace" && isPlainNote(block) && ref.current?.selectionStart === ref.current?.selectionEnd) {
                  // Right after a list marker the marker goes, in one press;
                  // at the very start the block joins the one above. Code and
                  // math are text here, whatever they look like.
                  const ta = ref.current, pos = ta.selectionStart;
                  if (!pos) {
                    e.preventDefault();
                    onMergeAbove(block.id);
                  } else if (!fenceInnerAt(ta.value, pos) && !findMathAtCursor(ta.value, pos)?.display) {
                    const plan = backspacePlan(ta.value, pos);
                    if (plan) {
                      e.preventDefault();
                      ta.view?.dispatch({
                        changes: { from: plan.from, to: plan.to },
                        selection: { anchor: plan.pos },
                        userEvent: "delete.backward",
                      });
                    }
                  }
                }
              }}
              placeholder={t("Type — '/' for commands")}
            />
          ) : aiText != null ? (
            // The AI agent is writing this block's new text right now: show
            // what it has streamed so far, with a caret, in place of the
            // stored content (the tree reloads once the edit is applied).
            <div className="blockRendered aiStreaming">
              {aiText.trim() ? <BlockMarkdown content={aiText} blockId={block.id} refLabels={refLabels} /> : null}
            </div>
          ) : diff ? (
            // The change as tracked changes; a press opens the editor on the
            // text as it is (no source offset: the view holds what went).
            <div className={`blockRendered mdDiffView${reviewSource == null ? " mdDiffNew" : ""}`} data-diff="">
              <BlockMarkdown content={reviewSource ?? diff.after} diff={reviewSource != null} blockId={block.id}
                refLabels={refLabels} onBlockRefClick={stableRefClick} />
            </div>
          ) : (
            <div className="blockRendered" ref={renderedRef} onCopy={copyNoteText}
              onMouseMove={readOnly ? undefined : trackGapLine}
              onMouseLeave={readOnly ? undefined : () => setGapLine(null)}>
              {(block.content || "").trim() ? (
                <BlockMarkdown content={block.content || ""} blockId={block.id} refLabels={refLabels} onBlockRefClick={stableRefClick}
                  onTaskToggle={readOnly ? undefined : preview ? stablePreviewPress : stableTaskToggle}
                  onEmbedEdit={readOnly || preview ? undefined : stableEmbedEdit}
                  onImageEdit={readOnly || preview ? undefined : stableImageEdit}
                  onTableEdit={readOnly || preview ? undefined : stableTableEdit}
                  onDiagramEdit={readOnly || preview ? undefined : stableDiagramEdit}
                  onObjectAction={readOnly || preview ? undefined : stableObjectAction}
                  onLinkEdit={readOnly || preview ? undefined : stableLinkEdit} />
              ) : sheetNumber ? (
                // an untitled notebook sheet reads as the page it stands for
                <div className="blockPlaceholder blockSheetLabel">{t("Page {n}", { n: sheetNumber })}</div>
              ) : (
                // An empty plain note is a gap in the text: blank until the
                // row is hovered or focused, and blank for good on a page
                // that cannot be edited. It keeps the row's height either way,
                // and a copy across it leaves the word out.
                isPlainNote(block)
                  ? <div className={`blockPlaceholder blockPlaceholderQuiet${readOnly ? " readOnly" : ""}`} data-markdown-copy-ignore="">{t("(empty)")}</div>
                  : <div className="blockPlaceholder">{t("(empty)")}</div>
              )}
              {gapLine ? <div className="mdGapLine" data-markdown-copy-ignore="" style={{ top: gapLine.top - gapLine.half, height: 2 * gapLine.half }} /> : null}
              {remoteCursors ? <RenderedCarets peers={remoteCursors} source={block.content || ""} containerRef={renderedRef} /> : null}
            </div>
          )}
          {quote.trim() ? (
            <div className="blockQuote">
              {quote}
            </div>
          ) : null}
          {(pos?.area || isRegion) && captureArea ? (
            <AreaSnapshot block={block} captureArea={captureArea} docNonce={docNonce} docKey={docKey} />
          ) : null}
          {inlineSheets && isSheet(block) ? <NoteSheet block={block} number={sheetNumber} /> : null}
          {isInk ? <InkCard block={block} onJump={onShowOnPage} /> : null}
          {isPic ? <PictureCard block={block} onJump={onShowOnPage} /> : null}
          {isRec ? <RecordingCard block={block} editable={!readOnly} /> : null}
          {isLinkBlock(block) ? (
            <button
              type="button"
              className="blockLinkChip"
              title={block.properties.link_url || t("Open linked page")}
              onClick={(e) => { e.stopPropagation(); onOpenLinkTarget?.(block); }}
            >
              <LinkIcon size={14} />
              {block.properties.link_page_id
                ? t("linked page")
                : (block.properties.link_url || "").replace(/^https?:\/\//i, "").slice(0, 48)}
            </button>
          ) : null}
        </div>
        {shown && !aiChange.topId ? <ReviewButtons change={aiChange} blockId={block.id} changedSince={changedSince} decide={decides} /> : null}
        {/* A viewer comments too: the control asks for onComment, not for
            editing rights. A button, so the row's mousedown leaves it be. */}
        {onComment && block.id !== "root" ? (
          <button
            type="button"
            className={`ctlBtn commentCtl${commentCount ? " has" : ""}${commentOpen ? " on" : ""}`}
            data-comment-for={block.id}
            aria-expanded={commentOpen}
            title={commentCount ? tn("{n} open comment", "{n} open comments", commentCount) : t("Comment on this note")}
            aria-label={commentCount ? tn("{n} open comment", "{n} open comments", commentCount) : t("Comment on this note")}
            onPointerEnter={onCommentPreload}
            onFocus={onCommentPreload}
            onClick={(e) => { e.stopPropagation(); onComment(block.id, e.currentTarget); }}
          >
            <MessageSquareIcon size={14} />
            {commentCount ? <span className="commentCtlCount">{shortCount(commentCount)}</span> : null}
          </button>
        ) : null}
        {!readOnly && block.id !== "root" ? (
          <button
            className="uiClose uiCloseSm uiCloseDanger blockDeleteBtn"
            title={t("Delete block")}
            onClick={(e) => { e.stopPropagation(); onDelete(block.id); }}
          ><XIcon size={14} /></button>
        ) : null}
      </div>
      {!readOnly && editing && mathUi ? (
        <>
          <MathLivePreview tex={mathUi.tex} display={mathUi.display} anchor={mathUi.previewAnchor} caret={mathUi.caret} />
          {mathUi.ac ? (
            <LatexAcPopup items={mathUi.ac.items} selected={mathAcIdx} anchor={mathUi.anchor} onPick={acceptLatexAc} />
          ) : null}
        </>
      ) : null}
      {!readOnly && editing && slash.popup ? (
        <SlashMenuPopup {...slash.popup} guide="editor.slashMenu" event="slash.opened" />
      ) : null}
      {!readOnly && editing && atPicker.shown ? (
        <MentionMenuPopup rows={atPicker.atMenu.rows} selected={atPicker.selected} anchor={atPicker.atMenu.anchor}
          query={atPicker.atMenu.query} onPick={atPicker.pick} />
      ) : null}
      {!readOnly && editing && pasteMenu ? (
        <SlashMenuPopup title={t("Paste as")} items={pasteMenu.items} selected={pasteIdx} anchor={pasteMenu.anchor} onPick={applyPasteAs}
          guide="editor.pasteAs" event="paste.offered" />
      ) : null}
      {refPicker.shown ? (
        <RefPickerPopup rows={refPicker.rows} selected={refPicker.selected} anchor={refPicker.refPopup.anchor}
          query={refPicker.refPopup.query} partial={refPicker.partial} onPick={refPicker.insert} />
      ) : null}
    </div>
  );
});

const SortableBlockRow = React.memo(function SortableBlockRow({ block, ...rowProps }) {
  const depth = rowProps.depth || 0;
  // Notion-style handle: drag moves the block, a plain click opens the block
  // menu (copy link / reference / embed, delete). Both select the block
  // (useBlockSelection.js), and on one of several notes selected they act
  // on all of them: the drag moves them, the menu is theirs.
  const [handleMenu, setHandleMenu] = useState(null); // {x, y, ids}
  const draggedRef = useRef(false);
  // The handle: what the Properties popover hangs under.
  const handleRef = useRef(null);

  function onDragStart(e) {
    if (rowProps.preview) { e.preventDefault(); return; }
    e.dataTransfer.setData("text/plain", block.id);
    e.dataTransfer.effectAllowed = "move";
    _dragState.draggingId = block.id;
    const ids = rowProps.dragSelection?.(block.id);
    _dragState.draggingIds = ids?.length > 1 ? ids : null;
    draggedRef.current = true;
  }

  function onDragEnd() {
    _dragState.draggingId = null;
    _dragState.draggingIds = null;
    _dragState.dropTarget = null;
    window._gammaSetDropTarget?.(null);
    // Clear AFTER any click the drop gesture might synthesize.
    setTimeout(() => { draggedRef.current = false; }, 0);
  }

  function onHandleClick(e) {
    if (draggedRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (rowProps.preview) { rowProps.onStartEdit?.(block.id, true, null); return; }
    setHandleMenu({ x: e.clientX, y: e.clientY, ids: rowProps.onHandleSelect?.(block.id) || [block.id] });
  }
  // The menu's entries for several notes: the selection's actions.
  const selectionAction = (action) => {
    setHandleMenu(null);
    rowProps.onSelectionAction?.(action);
  };
  const many = handleMenu ? handleMenu.ids.length : 0;

  const copy = (text, msg) => {
    setHandleMenu(null);
    sourceCopied(text);
    copyText(text);
    rowProps.onStatus?.(msg);
  };

  // Notion's "+": a new empty block below this one (Alt+click: above) — the
  // same path as Enter.
  function onAddClick(e) {
    e.preventDefault();
    e.stopPropagation();
    if (rowProps.preview) { rowProps.onStartEdit?.(block.id, true, null); return; }
    rowProps.onEnterSibling?.(block.id, { above: e.altKey });
    guideEvents.emit("block.created");
  }

  return (
    <div className="sortableBlockWrap" data-block-id={block.id} data-motion-key={block.id} data-depth={depth}>
      {/* Side by side on the row's first line, as in Notion: the "+" (add a
          block), then ⋮⋮ (drag / menu), shown only while the row is hovered. */}
      <span className="rowHandles">
        {block.id !== "root" && rowProps.onEnterSibling && !rowProps.readOnly ? (
          <button
            type="button"
            className="addHandle"
            data-guide="notes.addBelow"
            onClick={onAddClick}
            onMouseDown={(e) => e.preventDefault()}
            aria-label={t("Add a block below (Alt+click: above)")}
            title={t("Click to add a block below\nAlt+click to add above")}
          ><PlusIcon size={16} /></button>
        ) : null}
        <span
          ref={handleRef}
          className="dragHandle"
          data-guide="notes.handle"
          draggable={rowProps.preview ? "false" : "true"}
          onPointerEnter={rowProps.onPropertiesPreload}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onClick={onHandleClick}
          aria-label={t("Drag to move, click for menu")}
          title={t("Drag to move · click for menu")}
        ><GripIcon size={16} /></span>
      </span>
      {many > 1 ? (
        <ContextMenu x={handleMenu.x} y={handleMenu.y} onClose={() => setHandleMenu(null)}>
          <MenuItem
            icon={CopyIcon}
            title={t("Copy the {n} selected blocks with their sub-blocks: Markdown in other apps, the blocks as they are in Gamma", { n: many })}
            onClick={() => selectionAction("copy")}
          >{t("Copy")}</MenuItem>
          {rowProps.onAddToChat ? (
            <MenuItem
              icon={SparklesIcon}
              title={t("Attach the {n} selected blocks (with their sub-blocks) to your next chat message", { n: many })}
              onClick={() => selectionAction("chat")}
            >{t("Add to chat")}</MenuItem>
          ) : null}
          {rowProps.onDuplicate ? (
            <MenuItem
              icon={CopyIcon}
              title={t("Insert a copy of the {n} selected blocks below them (highlight anchors are not copied)", { n: many })}
              onClick={() => selectionAction("duplicate")}
            >{t("Duplicate")}</MenuItem>
          ) : null}
          <MenuItem
            icon={ExportIcon}
            title={t("Move the {n} selected blocks and their sub-blocks to the end of another page", { n: many })}
            onClick={() => selectionAction("move")}
          >{t("Move to page…")}</MenuItem>
          <MenuItem
            icon={Trash2Icon}
            danger
            onClick={() => selectionAction("delete")}
          >{t("Delete {n} blocks", { n: many })}</MenuItem>
        </ContextMenu>
      ) : handleMenu ? (
        <ContextMenu x={handleMenu.x} y={handleMenu.y} onClose={() => setHandleMenu(null)}>
          <MenuItem
            icon={LinkIcon}
            title={t("Paste it in a note to choose mention / synced block, or open it anywhere")}
            onClick={() => copy(
              blockLinkUrl(block.id),
              t("Block link copied — paste into a note for mention / synced block"),
            )}
          >{t("Copy link to block")}</MenuItem>
          <MenuItem
            icon={CopyIcon}
            title={t("Copy this block with its sub-blocks: Markdown in other apps, the block as it is in Gamma")}
            onClick={() => selectionAction("copy")}
          >{t("Copy")}</MenuItem>
          {block.id !== "root" && rowProps.onProperties ? (
            <MenuItem
              icon={BracesIcon}
              title={t("See what this block is and every key it stores (read-only)")}
              onClick={() => { setHandleMenu(null); rowProps.onProperties(block.id, handleRef.current); }}
            >{t("Properties")}</MenuItem>
          ) : null}
          {block.id !== "root" && rowProps.onComment ? (
            <MenuItem
              icon={MessageSquareIcon}
              title={t("Start or read this note's comment threads")}
              onClick={() => { setHandleMenu(null); rowProps.onComment(block.id); }}
            >{t("Comment")}</MenuItem>
          ) : null}
          {block.id !== "root" && rowProps.onAddToChat ? (
            <MenuItem
              icon={SparklesIcon}
              title={t("Attach this block (with its sub-blocks) to your next chat message — Ctrl+click a block does the same")}
              onClick={() => { setHandleMenu(null); rowProps.onAddToChat(block); }}
            >{t("Add to chat")}</MenuItem>
          ) : null}
          {isInkGroup(block) && rowProps.onTranscribe ? (
            <MenuItem
              icon={SparklesIcon}
              title={t("Ask the chat to read this handwriting and write it out as text in the caption")}
              onClick={() => { setHandleMenu(null); rowProps.onTranscribe(block); }}
            >{t("Transcribe with AI")}</MenuItem>
          ) : null}
          {block.id !== "root" && rowProps.onAddSheetAfter && !rowProps.readOnly ? (
            <MenuItem
              icon={SheetIcon}
              title={t("A page of paper to write on, right after this block")}
              onClick={() => { setHandleMenu(null); rowProps.onAddSheetAfter(block.id); }}
            >{t("Add page below")}</MenuItem>
          ) : null}
          {block.id !== "root" && rowProps.onDuplicate ? (
            <MenuItem
              icon={CopyIcon}
              title={t("Insert a copy below (sub-blocks included; highlight anchors are not copied)")}
              onClick={() => { setHandleMenu(null); rowProps.onDuplicate?.(block.id); }}
            >{t("Duplicate")}</MenuItem>
          ) : null}
          {block.id !== "root" ? (
            <MenuItem
              icon={ExportIcon}
              title={t("Move this block and its sub-blocks to the end of another page")}
              onClick={() => { setHandleMenu(null); rowProps.onMoveToPage?.(block.id); }}
            >{t("Move to page…")}</MenuItem>
          ) : null}
          {block.id !== "root" ? (
            <MenuItem
              icon={Trash2Icon}
              danger
              onClick={() => { setHandleMenu(null); rowProps.onDelete?.(block.id); }}
            >{t("Delete")}</MenuItem>
          ) : null}
        </ContextMenu>
      ) : null}
      <BlockRow block={block} {...rowProps} />
    </div>
  );
});

// The stored text plus an addition the agent is appending/prepending (an
// edit_block call with mode "append"/"prepend", previewed while it streams):
// mirrors backend ai_tools.join_block_text — own line, blank line when either
// side is a paragraph-level construct, but a list item, quote line or table
// row meeting its own kind continues the run. Mode "replace" is just the new text;
// "patch" swaps the one passage `find` names in place (ai_tools
// .patch_block_text — exact, else whitespace-relaxed), showing the stored
// text unchanged until the passage is found once; "selection" swaps the
// user's selected range — `find` at offset `at`, else its one occurrence
// (ai_tools.notes.replace_selection_text). The addition's \( \) math shows in
// dollars as the edit stores it (ai_tools.notes._plan_edit_block): a rewrite keeps
// the pairs the stored text holds, a passage converts unless it lands in
// code or math (pasteMath.js).
const BLOCKY_LINE = /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|\$\$|---)/;
const RUN_LINES = [["list", /^\s*([-*+]|\d+[.)])\s/], ["quote", /^\s*>/], ["table", /^\s*\|/]];
const runKind = (line) => RUN_LINES.find(([, re]) => re.test(line))?.[0] || "";
function joinBlockText(existing, addition, mode, find, at) {
  if (mode === "selection") {
    const cur = existing || "";
    if (!find) return cur;
    const start = cur.slice(at, at + find.length) === find ? at : cur.indexOf(find);
    if (start !== at && (start < 0 || cur.indexOf(find, start + 1) >= 0)) return cur;
    return cur.slice(0, start) + pasteMath(cur, start, addition || "") + cur.slice(start + find.length);
  }
  if (mode === "patch") {
    const cur = existing || "";
    if (!find) return cur;
    let at = cur.indexOf(find), len = find.length;
    if (at < 0 || cur.indexOf(find, at + 1) >= 0) {
      const parts = find.split(/\s+/).filter(Boolean);
      if (!parts.length) return cur;
      const hits = [...cur.matchAll(new RegExp(parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g"))];
      if (hits.length !== 1) return cur;
      at = hits[0].index;
      len = hits[0][0].length;
    }
    return cur.slice(0, at) + pasteMath(cur, at, addition || "") + cur.slice(at + len);
  }
  if (mode !== "append" && mode !== "prepend") return addition && dollarMath(addition, existing || "");
  const cur = (existing || "").replace(/\n+$/, "");
  // The addition lands on a line of its own, after the text or before it.
  const before = mode === "append" && cur ? cur + "\n" : "";
  const add = pasteMath(before, before.length, addition || "").replace(/^\n+|\n+$/g, "");
  if (!cur) return add;
  const [head, tail] = mode === "prepend" ? [add, cur] : [cur, add];
  const run = runKind(head.slice(head.lastIndexOf("\n") + 1));
  if (run && run === runKind(tail.split("\n", 1)[0])) return head + "\n" + tail;
  const sep = head.includes("\n") || tail.includes("\n") || BLOCKY_LINE.test(tail) || BLOCKY_LINE.test(head) ? "\n\n" : "\n";
  return head + sep + tail;
}

// A row in the outline that is no block, the agent's (below): its handle
// column an inert stand-in (hidden in CSS), no fold and no dot, `children`
// as its body and `after` at its right edge. An item of the outline's
// ListMotion by `motionKey`; the rest goes to its wrapper.
function GhostRow({ wrapClass, rowClass, motionKey, depth, children, after = null, ...rest }) {
  return (
    <div className={`sortableBlockWrap ${wrapClass}`} data-depth={depth} data-motion-key={motionKey} {...rest}>
      <span className="rowHandles" aria-hidden="true"><span className="dragHandle" /></span>
      <div className="blockRowWrap">
        <div className={`blockRow ${rowClass}`}>
          <span className="collapseSpacer" />
          <span className="dotSlot dotSlotEmpty" />
          <div className="blockBody">{children}</div>
          {after}
        </div>
      </div>
    </div>
  );
}

// A block the AI agent is creating right now (a create_block call still
// streaming): a read-only row at the position the block will take, typing
// in the markdown as it arrives. Replaced by the real block when the call
// lands and the tree reloads. An item of the outline's ListMotion (one
// call streams at a time, so its key is unique): a change the person makes
// above it glides it with the rows around it. It comes and goes with the
// call, which is no change of the tree's shape, so at once.
function AiGhostRow({ content, depth }) {
  return (
    <GhostRow wrapClass="aiGhostWrap" rowClass="ai-create aiMark0" motionKey="ai-ghost" depth={depth}>
      <div className="blockRendered aiStreaming">
        {content.trim() ? <BlockMarkdown content={content} blockId="ai-ghost" refLabels={NO_LABELS} /> : null}
      </div>
    </GhostRow>
  );
}

// A note someone deleted (chat/noteReview.js, a change of type "delete"):
// while that is a suggestion, or shown from its row in the chat, a ghost
// row at the place the note had among its parent's notes, its text struck
// through, with how many notes went with it, and its buttons (`decide`; else
// who deleted it): Accept keeps it deleted, Reject puts it back. They stand
// where a note's own stand, before stand-ins of the comment control
// (`comments`: the notes have one) and the ×, hidden in CSS. `landed`: a
// jump to it (app/App.jsx landOnChange) flashes it, as a note's row flashes
// (`flashingId`).
function DeletedRow({ change, depth, comments, landed, decide }) {
  const suggested = decide && change.state === CHANGE_STATES.OPEN;
  useEffect(() => { if (suggested) guideEvents.emit("note.aiChange"); }, [suggested]);
  return (
    <GhostRow wrapClass="aiDeletedWrap" rowClass={`aiReview aiReview-delete${landed ? " landed" : ""}`}
      motionKey={`deleted:${change.blockId}`} depth={depth} data-deleted-id={change.blockId} {...shownMark(change)}
      after={<>
        <ReviewButtons change={change} decide={decide} />
        {comments ? <span className="ctlBtn commentCtl rowToolStandIn" aria-hidden="true"><MessageSquareIcon size={14} /></span> : null}
        <span className="uiClose uiCloseSm blockDeleteBtn rowToolStandIn" aria-hidden="true" />
      </>}>
      <div className="blockRendered aiDeletedText">
        {change.before.trim() ? <BlockMarkdown content={change.before} blockId={`deleted-${change.blockId}`} refLabels={NO_LABELS} />
          : <div className="blockPlaceholder">{t("(empty)")}</div>}
      </div>
      {change.count ? (
        <div className="aiDeletedUnder">{tn("With the {n} note under it", "With the {n} notes under it", change.count)}</div>
      ) : null}
    </GhostRow>
  );
}

// `parentId` is the block whose children these are (the page root when
// omitted: rowProps.rootId) — it places the agent's ghost row (rowProps.aiLive
// for a create_block still streaming) under the right parent, after the
// sibling the call names (at the end when it names none or an unknown one).
// `onSheet`: a sheet holds these rows (notebook/notebook.js), which puts
// a text box among them on it.
// `notesLocked`: the page's notes are written elsewhere (a synced vault that
// pushes everything and does not pull, vault/vaultState.js): a note's row is
// drawn as read-only, with no editor, no handles and no drag, while a
// highlight's or a region's row keeps its own (vault/notesLock.js lockedRow),
// so a highlight is still made and its note written. Unlike `readOnly`,
// which is the whole workspace's, nothing else of the page is locked.
// A fold of more blocks than this opens and shuts at once.
const FOLD_MOVES_MOST = 60;

function BlockTree({ blocks, readOnly, rowProps, depth = 0, parentId, onSheet = false, zoteroLock = "", notesLocked = false, underSelected = false }) {
  // Every row takes its own entry of the labels map, never the map itself
  // (a new one on every tree change would re-render each memoized row).
  // So too the comment counts: each row its own number, and whether its
  // thread popover is open; and the selection of notes, whether the row is
  // in it (`underSelected`: a note above it is, which takes it along).
  const { refLabelsById, commentCounts, commentOpenFor, foldMoving, view: openView, selection, ...rest } = rowProps;
  // In a folded dock window (useDockFolded) no row's editor is open: one
  // there could take neither the focus nor a finger, and its editing bar
  // would show over the rest of the screen. The view keeps the block that
  // is open, whose editor mounts and takes the focus as the window opens.
  const folded = useDockFolded();
  const view = useMemo(() => (folded && openView?.editingId ? { ...openView, editingId: null } : openView), [folded, openView]);
  const rowRest = { ...rest, view };
  const live = rowProps.aiLive;
  const ghost = live?.tool === "create_block" && live.parentId === (parentId ?? rowProps.rootId) ? live : null;
  // The notes deleted from here as suggestions, each at the place it had by
  // its sibling key (one the tree still holds, not reloaded yet, is its own
  // row); none in a tree that draws no review, nor in a preview.
  const deletedByParent = useDeletedByParent();
  const drawsDeleted = !!rowProps.review && !rowProps.preview;
  const deleted = (drawsDeleted && deletedByParent.get(parentId ?? rowProps.rootId)) || [];
  if ((!blocks || blocks.length === 0) && !ghost && !deleted.length) return null;
  const list = blocks || [];
  const deletedAtRow = new Map(); // index among the rows → the deleted rows before it
  for (const change of deleted) {
    if (list.some((b) => b.id === change.blockId)) continue;
    const i = deletedAt(list, change);
    deletedAtRow.set(i, [...(deletedAtRow.get(i) || []), (
      <DeletedRow key={`deleted:${change.blockId}`} change={change} depth={depth} comments={!!rowProps.onComment}
        landed={rowProps.flashingId === change.blockId} decide={rowProps.review === "decide"} />
    )]);
  }
  let ghostAt = ghost ? list.length : -1;
  if (ghost && ghost.afterId === ghost.parentId) ghostAt = 0; // after its own parent: first
  else if (ghost && ghost.afterId) {
    const i = list.findIndex((b) => b.id === ghost.afterId);
    if (i >= 0) ghostAt = i + 1;
  }
  // Its \( \) math in dollars, as create_block stores it.
  const ghostRow = ghost ? <AiGhostRow key="ai-ghost" content={dollarMath(ghost.content || "")} depth={depth} /> : null;
  // Sheets (notebook/notebook.js) are numbered like the pages they are: in
  // document order across the page (rowProps.sheetNumbers), else among
  // these rows.
  let sheets = 0;
  const rows = (
    <>
      {ghostAt === 0 ? ghostRow : null}
      {deletedAtRow.get(0) || null}
      {list.map((block, idx) => {
        const refLabels = refLabelsById?.get(block.id); // undefined: the row's default, NO_LABELS
        const commentCount = commentCounts?.get(block.id) || 0;
        const commentOpen = !!commentOpenFor && commentOpenFor === block.id;
        const sheetNumber = rowProps.sheetNumbers ? rowProps.sheetNumbers.get(block.id) || 0
          : depth === 0 && isSheet(block) ? ++sheets : 0;
        const locked = notesLocked && lockedRow(block);
        const selected = underSelected || !!selection?.has(block.id); return (
        <React.Fragment key={block.id}>
          {/* place: the row's index among its siblings and their count. A
              memoized row renders again only for a changed prop, and what
              the editing bar may do (move down, indent) reads the tree's
              order: a block moved among its siblings, or one added or
              removed beside it, is the same block at another place. */}
          {!readOnly && !locked ? (
            <SortableBlockRow block={block} depth={depth} sheetNumber={sheetNumber} onSheet={onSheet} refLabels={refLabels}
              commentCount={commentCount} commentOpen={commentOpen} place={idx} siblings={list.length} zoteroLock={zoteroLock}
              selected={selected} {...rowRest} />
          ) : (
            <BlockRow block={block} depth={depth} sheetNumber={sheetNumber} onSheet={onSheet} refLabels={refLabels}
              commentCount={commentCount} commentOpen={commentOpen} place={idx} siblings={list.length} zoteroLock={zoteroLock}
              selected={selected} {...rowRest} readOnly={rowRest.readOnly || locked} />
          )}
          {/* The children fold under their row: the person's own toggle
              moves (foldMoving), anything else that folds or opens them (a
              jump revealing a block, another viewer's default) does so at
              once, as does a subtree too large to move smoothly. */}
          {block.children?.length > 0 || live?.parentId === block.id || (drawsDeleted && deletedByParent.has(block.id)) ? (
            <Collapse className="blockFold" open={!isFolded(block, rowProps.view)}
              still={foldMoving !== block.id || countBlocks(block.children, FOLD_MOVES_MOST) > FOLD_MOVES_MOST}>
              <div className="blockChildren" data-motion-key={`under:${block.id}`}>
                <BlockTree blocks={block.children} readOnly={readOnly} rowProps={rowProps} depth={depth + 1} parentId={block.id}
                  onSheet={onSheet || isSheet(block)} zoteroLock={block.properties?.zotero_readonly ? block.id : zoteroLock}
                  notesLocked={notesLocked} underSelected={selected} />
              </div>
            </Collapse>
          ) : null}
          {ghostAt === idx + 1 ? ghostRow : null}
          {deletedAtRow.get(idx + 1) || null}
        </React.Fragment>
      );})}
    </>
  );
  // The top of the tree holds the editing bar of whichever row's editor is
  // open (EditBar.jsx).
  if (parentId !== undefined) return rows;
  return <EditBarHost open={readOnly ? null : rowRest.view?.editingId} onUndo={rowRest.onUndo}>{rows}</EditBarHost>;
}

export { BlockTree, _dragState };
