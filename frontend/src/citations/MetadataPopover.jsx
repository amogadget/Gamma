// The page header's Paper metadata popover (docs/dev/paper_metadata.md):
// the record's fields to edit (the item type, title, authors, the type's
// own rows, DOI and arXiv id), the pinned citation key, where the record
// came from with its Verify, whether the PDF has a text layer and is
// indexed (with a preview of what the AI reads), the source file, the
// Reference line, and Save while something changed. It owns its drafts,
// its text check and its requests; the record is App's, which takes a saved
// or verified one (`onSaved(blockId, data)`, `onVerified(blockId, data)`,
// false when another page opened meanwhile). A chunk of its own (App's
// lazySurface), fetched when the pointer or focus reaches its button.
//
// `anchorRef` is its opener, the header's button or that button's
// zero-width anchor while it is in the page's ⋯; `pageCiteKey` the key
// pinned on the page (properties.cite_key), `metaError` that a lookup
// found nothing, `metaBusy` that a fetch runs, `metaSrc` the record's
// provenance (utils.js metaSourceInfo); `docId` the PDF whose text it
// checks ("" in a share), read again when `textRevision` changes (a
// recognition ended, pdf/ocrState.js), and `ocrRow` the Document menu's
// Run OCR row, which `onRecognize()` runs from beside the text cell; `sourceUrl`
// the page's source file ("" with none); `copiedKey`/`copyFlash` App's copy
// tick, which the share popover shares; `aiTitleBusy`/`aiFillTitle` the
// title row's AI; `onRefresh()` fetches the record again (arXiv → DOI → AI).
import { useEffect, useLayoutEffect, useState } from "react";
import { API, apiJson } from "../shared/lib/utils";
import { authorsFromRow, citationKeyOf, friendlyApiError, metadataToDraft } from "../library/libraryUtils";
import { ITEM_TYPES, itemTypeFields } from "../shared/lib/itemTypes.js";
import * as ocrState from "../pdf/ocrState.js";
import { composing } from "../shared/lib/hotkeys.js";
import { backdropPress } from "../shared/ui/press.js";
import { DialogOverlay, Popover } from "../shared/ui/Surfaces";
import { MenuSelect } from "../shared/ui/Menus";
import { IconSwap, MorphText } from "../shared/ui/MotionWidgets";
import { CheckIcon, CopyIcon, ExternalLinkIcon, EyeIcon, PinIcon, ScanTextIcon, SparklesIcon } from "../shared/ui/Icons";
import { fmtDate, t, T } from "../shared/i18n/i18n.js";
import { ReferenceLine } from "./ReferenceLine";

// Fixed under its opener, so it floats above the window stack instead of
// being clipped by the notes window or drawn under the chat below it: its
// right edge under the button, moved right as far as its widest (app.css
// .metaPopover: 420px, the screen less 8px each side) needs to stay on
// screen: a phone's spans it.
function placeUnder(anchor) {
  const r = anchor?.getBoundingClientRect();
  if (!r) return { top: 0, right: 0 };
  const widest = Math.min(420, window.innerWidth - 16);
  return { top: r.bottom + 6, right: Math.max(8, Math.min(window.innerWidth - r.right, window.innerWidth - 8 - widest)) };
}

export function MetadataPopover({
  anchorRef, pageId, pageMeta, pageBibtex, pageCiteKey, metaError, metaBusy, metaSrc, readOnly, cite,
  docId, textRevision, ocrRow, onRecognize, sourceUrl, copiedKey, copyFlash, aiTitleBusy, aiFillTitle,
  onRefresh, onSaved, onVerified, onStatus,
}) {
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => { setPos(placeUnder(anchorRef?.current)); }, [anchorRef]);
  // Editable copy of the metadata fields. Kept as flat strings (authors
  // comma-joined); rebuilt whenever a fetch lands, so a refresh replaces any
  // half-typed edits with the result. The citation key pinned on the page is
  // edited beside the record but stored apart from it: a pin outranks the
  // generated key and survives a refetch, because the user's .tex files cite it.
  const [metaDraft, setMetaDraft] = useState(() => metadataToDraft(pageMeta));
  const [citeKeyDraft, setCiteKeyDraft] = useState(pageCiteKey);
  useEffect(() => {
    setMetaDraft(metadataToDraft(pageMeta));
    setCiteKeyDraft(pageCiteKey);
  }, [pageMeta, pageCiteKey]);
  // Unsaved edits, which Save and Enter save. A draft whose every field but
  // the type is blank is no record: the server keeps none, nor a pinned key
  // without one (POST /metadata/update). So with no record yet it has
  // nothing to save (a type or a key alone waits for a field), and over a
  // record its save clears it, which the button says.
  const blank = !Object.entries(metaDraft).some(([key, value]) => key !== "kind" && String(value).trim());
  const metaDirty = (JSON.stringify(metaDraft) !== JSON.stringify(metadataToDraft(pageMeta))
    || citeKeyDraft.trim() !== pageCiteKey) && !(blank && !pageMeta);

  // PDF-text health: a scanned/image-only PDF is why metadata lookups fail
  // and AI chat answers blind — surface it. One fetch serves the check as
  // the popover opens and the ↻ recheck button.
  const [pdfTextInfo, setPdfTextInfo] = useState(null); // null | {checking} | {error} | {found, ok, chars}
  async function checkPdfText(retryMeta = false) {
    setPdfTextInfo({ checking: true });
    try {
      const d = await apiJson(`${API}/pdf-text-status?doc_id=${encodeURIComponent(docId)}`);
      setPdfTextInfo(d);
      // Text became available (e.g. the source file was replaced) and there's
      // still no metadata — retry the lookup right away.
      if (retryMeta && d.ok && !pageMeta) onRefresh();
    } catch (err) {
      setPdfTextInfo({ error: friendlyApiError(err) });
      if (retryMeta) onStatus(t("Text check failed: {message}", { message: err.message }));
    }
  }
  // Read again when the PDF's recognized text changes while it is open
  // (pdf/ocrState.js: a recognition or a forget ended, here or elsewhere).
  useEffect(() => {
    if (!docId) { setPdfTextInfo(null); return; }
    checkPdfText();
  }, [docId, textRevision]);

  // Modal preview of what the AI actually gets to read.
  const [pdfTextPreview, setPdfTextPreview] = useState(null); // null | {loading} | {text}
  async function openPdfTextPreview() {
    if (!docId) return;
    setPdfTextPreview({ loading: true });
    try {
      const d = await apiJson(`${API}/pdf-text-status?doc_id=${encodeURIComponent(docId)}&preview=12000`);
      setPdfTextPreview({ text: d.text || t("(no text)") });
    } catch (err) {
      setPdfTextPreview({ text: t("Preview failed: {err}", { err: friendlyApiError(err) }) });
    }
  }

  // A DOI or arXiv id typed in place of the stored one is looked up by the
  // save (the registry's record replaces the fields), which takes seconds.
  const [metaSaving, setMetaSaving] = useState(false);
  async function saveMetaEdits() {
    const blockId = pageId;
    if (!blockId || !metaDirty || metaSaving) return;
    setMetaSaving(true);
    try {
      const data = await apiJson(`${API}/metadata/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ block_id: blockId, meta: { ...metaDraft, authors: authorsFromRow(metaDraft.authors) },
          cite_key: citeKeyDraft.trim() }),
      });
      const had = !!pageMeta;
      if (!(await onSaved(blockId, data))) return;
      const site = data.lookup?.registry === "arxiv" ? "arXiv" : "doi.org";
      // what the server kept, which may be no record (the fields it reads empty)
      onStatus(!data.meta ? (had ? t("Metadata cleared.") : t("Nothing was saved: every field is empty."))
        : !data.lookup ? t("Metadata saved.")
        : data.lookup.found ? t("Metadata filled in from {site} ({id}).", { site, id: data.lookup.id })
          : t("{site} has no record of {id}; saved as typed.", { site, id: data.lookup.id }));
    } catch (err) {
      onStatus(t("Metadata save failed: {message}", { message: err.message }));
    } finally {
      setMetaSaving(false);
    }
  }
  // The Source row's Verify: the user vouches for the record as it stands,
  // which clears the red "!" everywhere. Unsaved edits are saved instead — a
  // hand edit already counts as vouched for.
  async function verifyMeta() {
    if (metaDirty) { saveMetaEdits(); return; }
    const blockId = pageId;
    if (!blockId) return;
    try {
      const data = await apiJson(`${API}/metadata/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ block_id: blockId }),
      });
      if (onVerified(blockId, data)) onStatus(t("Metadata marked as verified."));
    } catch (err) {
      onStatus(t("Verify failed: {message}", { message: err.message }));
    }
  }

  const textCell = ocrState.textStatus(pdfTextInfo, ocrRow);
  if (!pos) return null;
  return (
    <Popover
      className="sourcePopover metaPopover"
      style={{
        position: "fixed",
        top: pos.top,
        right: pos.right,
        left: "auto",
        zIndex: 1400,
        maxHeight: `calc(100vh - ${pos.top + 12}px)`,
        overflowY: "auto",
      }}
    >
      <div className="popoverTitle citeSectionRow">
        <span>{t("Paper metadata")}</span>
        <button
          className="searchToggle"
          title={t("Refresh metadata (arXiv → DOI → AI)")}
          disabled={metaBusy}
          onClick={onRefresh}
        >{metaBusy ? "…" : "↻"}</button>
      </div>
      <div className="metaTable">
        {/* The item type (Zotero's names) picks the BibTeX
            entry type and the rows below it: a chapter's
            venue is its book, a thesis's publisher its
            university. */}
        <div className="metaRow metaTypeRow">
          <span className="metaKey">{t("Type")}</span>
          <span className="metaVal metaValEdit">
            <MenuSelect
              value={metaDraft.kind}
              options={ITEM_TYPES}
              label={t("Item type")}
              onChange={(kind) => setMetaDraft((d) => ({ ...d, kind }))}
            />
          </span>
        </div>
        {[
          [T("Title"), "title"],
          [T("Authors"), "authors"],
          ...itemTypeFields(metaDraft.kind, metaDraft),
          ["DOI", "doi"],
          ["arXiv", "arxiv_id"],
        ].map(([label, key]) => (
          <div className="metaRow" key={key}>
            <span className="metaKey">{t(label)}</span>
            <span className="metaVal metaValEdit">
              <input
                className="metaInput"
                value={metaDraft[key] ?? ""}
                onChange={(e) => setMetaDraft((d) => ({ ...d, [key]: e.target.value }))}
                onKeyDown={(e) => {
                  if (composing(e)) return;
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  // Enter = Save (only when something actually changed)
                  if (metaDirty) saveMetaEdits();
                }}
                placeholder="—"
                title={key === "authors" ? t("One name per author, separated by semicolons") : undefined}
              />
              {/* Identifier rows: open the registry page, or copy its URL. */}
              {(key === "doi" || key === "arxiv_id") && metaDraft[key]?.trim() ? (() => {
                const id = metaDraft[key].trim();
                const url = key === "doi" ? `https://doi.org/${id}` : `https://arxiv.org/abs/${id}`;
                const site = key === "doi" ? "doi.org" : "arXiv";
                return (
                  <>
                    <a className="metaLink" href={url} target="_blank" rel="noreferrer" title={t("Open on {site}", { site: site })}>
                      <ExternalLinkIcon size={14} />
                    </a>
                    <button
                      className="chatMsgActionBtn metaRowBtn"
                      title={t("Copy the {site} link", { site: site })}
                      aria-label={t("Copy {site} link", { site: site })}
                      onClick={() => copyFlash(key, url)}
                    >
                      <IconSwap swap={copiedKey === key} from={<CopyIcon size={14} />} to={<CheckIcon size={14} />} />
                    </button>
                  </>
                );
              })() : null}
              {key === "title" ? (
                <button
                  className="searchToggle metaRowBtn"
                  title={t("AI: read the PDF and fill in the paper's title")}
                  aria-label={t("Fill in title with AI")}
                  disabled={aiTitleBusy}
                  onClick={aiFillTitle}
                >{aiTitleBusy ? "…" : <SparklesIcon size={14} />}</button>
              ) : null}
            </span>
          </div>
        ))}
        {/* The citation key the bibliography export will
            use. Empty = generated from the record (shown as
            the placeholder); typed = pinned, and a refetch
            leaves it alone. */}
        <div className="metaRow">
          <span className="metaKey">{t("Cite key")}</span>
          <span className="metaVal metaValEdit">
            <input
              className="metaInput metaCiteKey"
              value={citeKeyDraft}
              onChange={(e) => setCiteKeyDraft(e.target.value)}
              onKeyDown={(e) => {
                if (composing(e)) return;
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (metaDirty) saveMetaEdits();
              }}
              placeholder={citationKeyOf(pageBibtex) || "—"}
              title={t("The key your LaTeX document cites this paper by. Leave it empty to generate it from the authors and year; type one to pin it, and a metadata refresh will keep it.")}
              aria-label={t("Citation key")}
            />
            {pageCiteKey ? (
              <button
                className="chatMsgActionBtn metaRowBtn"
                title={t("Unpin: go back to the generated key")}
                aria-label={t("Unpin the citation key")}
                onClick={() => setCiteKeyDraft("")}
              >
                <PinIcon size={14} />
              </button>
            ) : null}
          </span>
        </div>
        {metaSrc ? (
          <div className="metaRow">
            <span className="metaKey">{t("Source")}</span>
            <span className="metaVal metaValEdit">
              <span className={metaSrc.warn ? "metaValWarn" : undefined} title={t(metaSrc.hint)}>
                {t(metaSrc.label)}
              </span>
              {metaSrc.warn && !readOnly ? (
                <button
                  className="uiBtn sm metaVerifyBtn"
                  title={t("I checked these fields against the paper — mark the record as correct")}
                  onClick={verifyMeta}
                >
                  <CheckIcon size={12} />{t("Verify")}
                </button>
              ) : null}
            </span>
          </div>
        ) : null}
        {pageMeta?.at ? (
          <div className="metaRow">
            <span className="metaKey">{pageMeta.source === "manual" ? t("Edited") : t("Fetched")}</span>
            <span className="metaVal">{fmtDate(pageMeta.at, { dateStyle: "medium", timeStyle: "short" })}</span>
          </div>
        ) : null}
        <div className="metaRow">
          <span className="metaKey">{t("Status")}</span>
          <span className="metaVal metaStatus">
            <span className={`metaCell ${textCell.tone}`} title={textCell.title}><i className="setDot" />{textCell.label}</span>
            <span className={`metaCell ${!pdfTextInfo || pdfTextInfo.checking || pdfTextInfo.error || pdfTextInfo.indexed === undefined ? "muted" : pdfTextInfo.indexed ? "ok" : "muted"}`}
              title={t("Whether library-wide search can find text in this paper. Papers index automatically in the background; Settings → Maintenance → ⋯ → Rebuild the whole index forces a full re-index.")}>
              <i className="setDot" />{!pdfTextInfo || pdfTextInfo.checking ? "…" : pdfTextInfo.error || pdfTextInfo.indexed === undefined ? t("index ?")
                : pdfTextInfo.indexed ? t("indexed") : pdfTextInfo.index_stale ? t("stale index") : t("not indexed")}
            </span>
            <span className="metaStatusEnd">
              {/* the Document menu's Run OCR row, where it has one, here too:
                  the text cell is where a scan shows that it has none */}
              {ocrRow && !ocrRow.busy && onRecognize ? (
                <button className="uiBtn sm metaRecognizeBtn" title={ocrRow.title} data-ocr="recognize" onClick={onRecognize}>
                  <ScanTextIcon size={14} />{t("Run OCR")}
                </button>
              ) : null}
              {pdfTextInfo?.ok ? (
                <button className="searchToggle metaRowBtn" title={t("Preview the extracted text (what the AI reads)")}
                  onClick={openPdfTextPreview}><EyeIcon size={14} /></button>
              ) : null}
              {pdfTextInfo && !pdfTextInfo.checking && !pdfTextInfo.ok ? (
                <button className="searchToggle metaRowBtn"
                  title={t("Re-check text extraction (e.g. after replacing the source file) — retries the metadata lookup if text appears")}
                  onClick={() => checkPdfText(true)}>↻</button>
              ) : null}
            </span>
          </span>
        </div>
        {sourceUrl ? (
          <div className="metaRow">
            <span className="metaKey">{t("Source file")}</span>
            <span className="metaVal metaValEdit">
              <span className="metaPath" title={sourceUrl}>{sourceUrl}</span>
              <button
                className="chatMsgActionBtn metaRowBtn"
                title={t("Copy the source URL")}
                aria-label={t("Copy source URL")}
                onClick={() => copyFlash("source", sourceUrl)}
              >
                <IconSwap swap={copiedKey === "source"} from={<CopyIcon size={14} />} to={<CheckIcon size={14} />} />
              </button>
            </span>
          </div>
        ) : null}
        {pdfTextPreview ? (
          <DialogOverlay {...backdropPress(() => setPdfTextPreview(null))}>
            <div className="reportModal" style={{ width: "min(640px, calc(100vw - 32px))" }} onClick={(e) => e.stopPropagation()}>
              <div className="reportModalTitle">{t("Extracted PDF text")}</div>
              <div className="reportPageList" style={{ maxHeight: "60vh", whiteSpace: "pre-wrap", fontSize: "calc(12px * var(--ui-font-scale, 1))", color: "var(--text-secondary)", padding: 10 }}>
                {pdfTextPreview.loading ? t("Extracting…") : pdfTextPreview.text}
              </div>
              {!pdfTextPreview.loading ? <div className="reportModalHint">{t("First 12,000 characters — the AI context is drawn from this.")}</div> : null}
              <div className="reportModalBtns">
                <button className="uiBtn" onClick={() => setPdfTextPreview(null)}>{t("Close")}</button>
              </div>
            </div>
          </DialogOverlay>
        ) : null}
      </div>
      {/* the saved record as the default style cites it, under the table */}
      <ReferenceLine cite={cite} pageId={pageId} pageBibtex={pageBibtex} meta={pageMeta} />
      {!pageMeta ? (
        <div className="popoverHint">{metaBusy
          ? t("Fetching metadata…")
          : metaError
            ? t("A previous lookup found nothing — it won't retry automatically. Fill the fields in by hand, or hit ↻ to retry.")
            : t("No metadata found — fill the fields in by hand, or hit ↻ to retry.")}</div>
      ) : null}
      {metaDirty ? (
        <div className="reportModalBtns">
          <button className={`uiBtn ${blank ? "danger" : "primary"}`} disabled={metaSaving} onClick={saveMetaEdits}
            title={blank ? t("Every field is empty: the paper's record and its pinned citation key go") : undefined}>
            <MorphText>{metaSaving ? t("Saving…") : blank ? t("Clear metadata") : t("Save metadata")}</MorphText>
          </button>
        </div>
      ) : null}
    </Popover>
  );
}
