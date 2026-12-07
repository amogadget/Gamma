// Settings › Maintenance: the health of the papers in the workspace open in
// the tab, which the head names (GET /api/metadata/status of that
// workspace). Four tiles count what something can be done for and filter
// the table to it: what needs attention, records to fetch, PDFs without
// text and index work (paperHealth.js); a tile with nothing to show is
// only a reading. The table has a search over the titles and a count once
// it holds more than eight papers, and a sort by any column head; in a
// narrow pane each paper takes two lines, its title over its four states.
// A state cell names what a tile counts ("not indexed", amber) and leaves
// one it knows nothing of a bare dash. The batch row is the box's foot:
// Fetch the records of the papers that need one or of the ones selected (a
// background job), and Index them, each worded with how many it acts on
// and shown only with papers to act on, the first of them primary. The ⋯
// menu on the rule rebuilds the whole search index, reloads the table and
// looks the papers shown up again. For an admin, OCR follows: how this
// server reads the words of the scans the Without text tile counts
// (SettingsOcr.jsx).
import React from "react";
import { API, apiJson, metaSourceInfo } from "../shared/lib/utils";
import { ActionMenu } from "../shared/ui/Menus";
import { MorphText } from "../shared/ui/MotionWidgets";
import { T, fmtDate, t, tn } from "../shared/i18n/i18n.js";
import { Section, Empty, FormNotice } from "./SettingsKit";
import { PaneHead, StatText } from "./SettingsPaneKit";
import { OcrSection } from "./SettingsOcr";
import { FilterField, Marked, ScrollBox } from "./ScrollBox.jsx";
import { queryWords } from "./listFilter.js";
import { useSettingsRead } from "./settingsReads.js";
import { PAPER_COLUMNS, SORT_START, fetchable, fetchedAt, needsIndex, paperCounts, shownPapers, textOk } from "./paperHealth.js";
import {
  AlertCircleIcon, ArrowDownIcon, ArrowUpIcon, FileTextIcon, HardDriveIcon, ListIcon, MoreIcon, PaperIcon, RefreshIcon, SearchIcon, SparklesIcon,
} from "../shared/ui/Icons";
import "./maintenance.css";

// Kick off a full search-index rebuild (the ⋯ menu's first row).
async function requestReindex(setStatus, scheduledSuffix, wakeTasks) {
  try {
    const result = await apiJson(`${API}/search-reindex`, { method: "POST" });
    if (result.scheduled || result.busy) wakeTasks?.();
    setStatus(result.busy
      ? t("Indexing is already running — see Background tasks.") : result.scheduled
        ? tn("Re-indexing {n} document {scheduledSuffix}", "Re-indexing {n} documents {scheduledSuffix}", result.scheduled, { scheduledSuffix })
        : t("No PDFs or text files to index."));
  } catch (err) {
    setStatus(t("Reindex failed: {message}", { message: err.message }));
  }
}

// `admin`: the account administers the server, which adds OCR.
export function MaintenancePane({ value, admin = false }) {
  const name = value.workspace?.name;
  return <>
    <PaneHead icon={HardDriveIcon} title={t("Maintenance")}>
      {name ? t("The papers of “{name}”, the workspace open in this tab", { name }) : null}
    </PaneHead>
    <PapersSection value={value} />
    {admin ? <OcrSection setStatus={value.setStatus} /> : null}
  </>;
}

// A stamp in a narrow column: the time today, else the day, with the year
// when it is not this one.
function fmtStoredAt(stamp, now = new Date()) {
  const at = new Date(stamp);
  if (Number.isNaN(at.getTime())) return "";
  if (at.toDateString() === now.toDateString()) return fmtDate(at, { hour: "numeric", minute: "2-digit" });
  return fmtDate(at, at.getFullYear() === now.getFullYear()
    ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
}

const COLUMN_WORDS = { paper: T("Paper"), meta: T("Metadata"), fetched: T("Fetched"), text: T("Text"), index: T("Index") };
// More papers than this, and the table offers its search and counts them.
const SEARCH_AT = 8;
// The tiles, each named by what it counts, which is what it shows pressed
// (paperHealth.js PAPER_FILTERS): [filter, icon, label, title, what a press does].
// The label leads the tile, over its count, so it is worded as a label.
const TILES = [
  ["attention", AlertCircleIcon, T("Need attention"),
    T("Papers missing metadata or holding an unverified record, without a text layer, or not in the search index"), T("Show them")],
  ["meta", PaperIcon, T("To fetch"),
    T("Papers with no metadata, or a record nothing confirmed (an AI guess, an unconfirmed identifier): Fetch, under the table, looks them up"),
    T("Show the papers without a verified record")],
  ["text", FileTextIcon, T("Without text"),
    T("PDFs that yielded no text, scanned or image-only: choose Run OCR on this PDF in the Document menu"),
    T("Show the papers without a text layer")],
  ["index", SearchIcon, T("To index"),
    T("Papers the search index is missing, holds at an older extractor version or has not read yet: Index, under the table, reads them"),
    T("Show the papers not in the index")],
];

// Per paper, whether metadata resolved, whether the PDF yielded extractable
// text, and whether the search index covers it, with batch retry for the
// metadata lookups. Text and index state come from the FTS index, so
// "unknown" means not visited yet, not broken; Reindex fills it in. The
// table is the pane's read of /api/metadata/status (settingsReads.js),
// kept while the dialog is open.
function PapersSection({ value }) {
  const status = useSettingsRead("/metadata/status");
  const papers = status.data ? status.data.papers || [] : status.error ? [] : null; // null = loading
  const error = status.error;
  const [selected, setSelected] = React.useState(() => new Set());
  const [starting, setStarting] = React.useState(false);
  const [filter, setFilter] = React.useState("all"); // a pressed tile: attention | meta | text | index
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState({ by: "meta", dir: SORT_START.meta });
  // The batch lookup is a background job (kind metadata) that outlives this
  // pane: while one runs in this workspace, its progress is the batch row's,
  // and the table reads itself again as each paper is done and once it ends.
  const job = value.metadataJob;
  const busy = !!job || starting;
  const jobDone = job ? job.progress?.done ?? 0 : null;
  React.useEffect(() => { if (jobDone) refresh(); }, [jobDone]); // eslint-disable-line react-hooks/exhaustive-deps
  const wasRunning = React.useRef(false);
  React.useEffect(() => {
    if (wasRunning.current && !job) refresh();
    wasRunning.current = !!job;
  }, [job]); // eslint-disable-line react-hooks/exhaustive-deps

  function refresh() {
    status.reload().catch(() => {});
  }
  // A selected paper that is gone from the table is no longer selected.
  React.useEffect(() => {
    if (!status.data) return;
    const ids = new Set((status.data.papers || []).map((p) => p.id));
    setSelected((prev) => (prev.size ? new Set([...prev].filter((id) => ids.has(id))) : prev));
  }, [status.data]);

  // Indexing runs in a background thread server-side, so after scheduling we
  // re-poll the table a few times to let the dots fill in. A newer poll (or
  // unmount) cancels the older one.
  const pollRef = React.useRef(0);
  React.useEffect(() => () => { pollRef.current++; }, []);
  function pollRefresh() {
    const id = ++pollRef.current;
    [1500, 4000, 8000, 15000].forEach((ms) =>
      setTimeout(() => { if (pollRef.current === id) refresh(); }, ms));
  }

  // Index specific papers (the per-row button) without touching the rest.
  async function indexDocs(docIds) {
    try {
      const r = await apiJson(`${API}/search-reindex`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc_ids: docIds }),
      });
      value.setStatus(r.busy
        ? t("Indexing is already running—try again when it finishes.")
        : tn("Indexing {n} paper in the background.", "Indexing {n} papers in the background.", docIds.length));
      value.wakeTasks?.();
      pollRefresh();
    } catch (err) {
      value.setStatus(t("Indexing failed: {message}", { message: err.message }));
    }
  }

  const list = papers || [];
  const counts = paperCounts(list);
  const needsWork = list.filter(fetchable);
  const toIndex = list.filter(needsIndex);
  // a tile whose papers are all done meanwhile (a fetch that ran) lets go: every paper shows again
  const emptied = filter !== "all" && papers !== null && !counts[filter];
  React.useEffect(() => { if (emptied) setFilter("all"); }, [emptied]);
  const shownFilter = emptied ? "all" : filter;
  const shown = React.useMemo(() => shownPapers(papers || [], { filter: shownFilter, query, sort: sort.by, dir: sort.dir }),
    [papers, shownFilter, query, sort]);
  const words = queryWords(query);
  const everything = shownFilter === "all" && !words.length;
  // a tile pressed again shows every paper
  const pick = (next) => setFilter((now) => (now === next ? "all" : next));
  // a column's head sorts by it, from its own start; pressed again, the other way
  const sortBy = (by) => setSort((now) => (now.by === by ? { by, dir: now.dir === "asc" ? "desc" : "asc" } : { by, dir: SORT_START[by] }));

  // Look the papers up again on the server (POST /api/jobs/metadata); how it
  // ended is said by App's onJobFinished (tasks/useAppJobs.js).
  async function retry(targets) {
    if (!targets.length || busy) return;
    setStarting(true);
    try {
      await value.tasks.start("metadata", {
        block_ids: targets.map((p) => p.id),
        prompt: value.metaPrompt || "",
        context_char_limit: value.metaContextChars || 6000,
        cite_prompt: value.citePrompt || "",
      });
    } catch (err) {
      value.setStatus(t("Metadata lookup failed: {message}", { message: err.message }));
    } finally {
      setStarting(false);
    }
  }
  // Every paper shown, records it has too: registry or AI calls for each,
  // so it says how many first.
  function lookUpAgain() {
    const targets = shown;
    if (!value.confirm) { retry(targets); return; }
    value.confirm({
      title: T("Look up again"),
      message: tn("Look up {n} paper's metadata again, also where it has a record? It runs in Background tasks and may ask the registries or the AI for each.",
        "Look up {n} papers' metadata again, also those that have a record? It runs in Background tasks and may ask the registries or the AI for each.", targets.length),
      confirmLabel: t("Look up again"),
      onConfirm: () => retry(targets),
    });
  }

  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  // Select-all works on the filtered view, so "press a tile → select all →
  // fetch" is three clicks.
  const allSelected = shown.length > 0 && shown.every((p) => selected.has(p.id));
  // One adaptive primary action instead of three near-identical buttons: a
  // selection wins, otherwise it offers exactly the papers a fetch can fix
  // (missing metadata + unverified records).
  const targets = selected.size ? list.filter((p) => selected.has(p.id)) : needsWork;
  // Same rule for the index button: the selection's indexable papers, else
  // everything the index is missing or holds stale.
  const indexTargets = selected.size ? list.filter((p) => selected.has(p.id) && p.doc_id && p.has_file) : toIndex;
  const indexing = !!value.indexing;

  // A state cell: a dot whose colour carries the verdict, the word (cut with
  // an ellipsis in a narrow column) qualifying it, and `col`, its column,
  // which the narrow layout places by (maintenance.css). A cell with nothing
  // to say (no lookup yet, no file to read) is a bare dash, alike in every
  // column, its title saying why.
  const cell = (col, tone, text, title) => (
    <span role="cell" data-col={col} className={`metaCell ${tone}`} title={title}><i className="setDot" /><span className="metaCellText">{text}</span></span>
  );
  const blank = (col, title) => <span role="cell" data-col={col} className="metaCell muted" title={title}>—</span>;
  const metaCell = (p) => {
    if (!p.has_meta) {
      return p.meta_error ? cell("meta", "bad", t("failed"), p.meta_error) : cell("meta", "muted", t("none"), t("No metadata yet"));
    }
    const src = metaSourceInfo({ source: p.meta_source, kind: p.meta_kind, unverified: p.meta_unverified,
      user_verified: p.meta_user_verified, match: p.meta_match });
    if (!src) return cell("meta", "ok", t("yes"), t("Metadata resolved"));
    return cell("meta", src.warn ? "bad" : p.meta_source === "ai" && !p.meta_user_verified ? "muted" : "ok", t(src.short),
      `${t(src.short)}: ${t(src.hint)}`);
  };
  // Text and index are separate columns: extraction state is only known once
  // the indexer has visited the doc, so an unindexed paper's text is a dash
  // (its Index cell says why).
  const textCell = (p) => (
    p.text_chars === null
      ? blank("text", t("Unknown until the paper is indexed — Index to find out"))
      : textOk(p)
        ? cell("text", "ok", p.text_chars >= 1000 ? `${Math.round(p.text_chars / 1000)}k` : String(p.text_chars),
          t("{text_chars} characters extracted", { text_chars: p.text_chars.toLocaleString() }))
        : cell("text", "bad", t("no text"), p.has_file ? t("No text layer — scanned or image-only?") : t("PDF file not on the server"))
  );
  // When the record was looked up or edited — or when a lookup that found
  // nothing ran. Records from before the stamp (and imported ones) have none.
  const fetchedCell = (p) => {
    const at = fetchedAt(p);
    if (!at) return blank("fetched", p.has_meta ? t("The record carries no time of its lookup") : t("Not looked up yet"));
    const when = fmtDate(at, { dateStyle: "medium", timeStyle: "short" });
    const title = !p.has_meta ? t("Lookup found nothing · {when}", { when })
      : p.meta_source === "manual" ? t("Edited {when}", { when }) : t("Fetched {when}", { when });
    return <span role="cell" data-col="fetched" className="metaCell muted" title={title}><span className="metaCellText">{fmtStoredAt(at)}</span></span>;
  };
  // What the "to index" tile counts (needsIndex), said in amber; a paper
  // with no file to read is a dash.
  const indexCell = (p) => (
    p.indexed
      ? cell("index", "ok", t("indexed"), t("In the search index"))
      : p.index_stale
        ? cell("index", "warn", t("stale"), t("Indexed with an older extractor version — Index refreshes it"))
        : needsIndex(p)
          ? cell("index", "warn", t("not indexed"), t("Not in the search index yet — Index reads it"))
          : blank("index", t("No file to index"))
  );

  const more = [
    { icon: RefreshIcon, label: indexing ? T("Indexing…") : T("Rebuild the whole index"), disabled: indexing,
      title: T("Re-extract every PDF and text file into the search index; the Text column fills in as it runs"),
      onClick: () => { requestReindex(value.setStatus, t("— text status fills in as it runs."), value.wakeTasks); pollRefresh(); } },
    { icon: ListIcon, label: T("Reload the table"), title: T("Read every paper's state again"), disabled: busy, onClick: refresh },
    { icon: SparklesIcon, disabled: busy || !shown.length, onClick: lookUpAgain,
      label: everything ? T("Look up every paper again…")
        : tn("Look up the {n} shown paper again…", "Look up the {n} shown papers again…", shown.length),
      title: T("Fetch the metadata again, for papers that have it too") },
  ];

  // The batch row, the box's foot: while a lookup runs its progress and
  // Stop; else the selection or that nothing is left, then Fetch and Index,
  // each saying how many papers it acts on (the tiles count the same ones).
  const batchRow = (
    <span className="metaStatBatch">
      {busy ? <>
        <span className="metaStatProgress" title={t("Runs in the background — closing Settings or the tab does not stop it")}>
          {job?.stopping ? t("Stopping…") : job?.state === "queued" ? t("Waiting for its turn…")
            : !job?.progress?.total ? t("Starting…")
              : t("Fetching {done}/{total} — {title}", { done: Math.min(job.progress.done + 1, job.progress.total),
                total: job.progress.total, title: job.progress.item || "" })}
        </span>
        <button className="uiBtn sm" disabled={!job?.stoppable} onClick={() => value.tasks.cancel(job)}>{t("Stop")}</button>
      </> : <>
        <span className="metaStatProgress">
          {selected.size ? t("{n} selected", { n: selected.size })
            : !targets.length && !indexTargets.length ? t("Everything is verified and indexed") : null}
        </span>
        {targets.length ? (
          <button className="uiBtn sm primary" onClick={() => retry(targets)}
            title={selected.size ? t("Fetch metadata for the selected papers") : t("Fetch metadata for papers that are missing it or have an unverified record")}>
            <SparklesIcon size={14} />{selected.size ? tn("Fetch {n} selected", "Fetch {n} selected", targets.length)
              : tn("Fetch {n} record", "Fetch {n} records", targets.length)}
          </button>
        ) : null}
        {indexTargets.length ? (
          <button className={`uiBtn sm${targets.length || indexing ? "" : " primary"}`} disabled={indexing}
            onClick={() => indexDocs(indexTargets.map((p) => p.doc_id))}
            title={indexing ? t("Indexing is already running — progress in the tasks popover") : selected.size ? t("Extract the selected papers' text into the search index") : t("Extract only the papers the search index is missing or holds at an older extractor version")}>
            <RefreshIcon size={14} /><MorphText>{indexing ? t("Indexing…") : selected.size
              ? tn("Index {n} selected", "Index {n} selected", indexTargets.length)
              : tn("Index {n} paper", "Index {n} papers", indexTargets.length)}</MorphText>
          </button>
        ) : null}
      </>}
    </span>
  );

  // With papers the tiles and the table are the section's own surfaces
  // (plain); until then its card holds the loading, failed or empty line,
  // which reads as a row there rather than a centred note in the pane.
  return (
    <Section title={t("Papers")} plain={!!list.length} action={<ActionMenu label={T("More")} icon={MoreIcon} iconOnly items={more} />}>
      {papers === null ? <Empty icon={ListIcon} loading>{t("Loading…")}</Empty> : null}
      {error ? (
        <FormNotice>
          {t("Status unavailable — {error}", { error })}{" "}
          <button className="uiBtn sm" onClick={refresh}>{t("Try again")}</button>
        </FormNotice>
      ) : null}
      {papers !== null && !list.length && !error ? <Empty icon={PaperIcon}>{t("No papers yet — open a PDF first.")}</Empty> : null}
      {list.length ? (
        <>
          {/* each tile "n / total", named by what it counts; with none, only a reading */}
          <div className="setStats">
            {TILES.map(([key, Icon, label, title, action]) => {
              const n = counts[key];
              const on = shownFilter === key;
              return (
                // the papers needing attention tint their count, not the frame: an edge says pressed alone
                <StatText key={key} icon={Icon} label={t(label)} title={t(title)}
                  value={[n ? { text: String(n), tone: key === "attention" ? "warn" : "" } : { text: "0", tone: "muted" },
                    { text: ` / ${counts.total}`, tone: "muted" }]}
                  {...(n || on ? { pressed: on, onClick: () => pick(key), actionLabel: t(action) } : {})} />
              );
            })}
          </div>
          {/* bounded past eight papers (`rows`: its one child is the table) */}
          <ScrollBox className="metaStatBox" label={t("Papers")} fade="end" maxHeight={360} rows={shown.length} foot={batchRow}
            head={list.length > SEARCH_AT || query ? (
              <FilterField value={query} onChange={setQuery} label={t("Filter papers")} placeholder={t("Filter papers by title…")} />
            ) : null}
            count={list.length > SEARCH_AT ? { shown: shown.length, total: list.length, label: tn("{n} paper", "{n} papers", list.length) } : undefined}>
            <div className="metaStatTable" role="table" aria-label={t("Papers")}>
              <div className="metaStatRow metaStatHeader" role="row">
                <span role="columnheader" data-col="check">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => setSelected((prev) => {
                      const next = new Set(prev);
                      shown.forEach((p) => (allSelected ? next.delete(p.id) : next.add(p.id)));
                      return next;
                    })}
                    aria-label={allSelected ? t("Clear the shown papers from the selection") : t("Select all shown papers")}
                    title={allSelected ? t("Clear the shown papers from the selection") : t("Select all shown papers")}
                  />
                </span>
                {PAPER_COLUMNS.map((column) => {
                  const on = sort.by === column;
                  return (
                    <span key={column} role="columnheader" data-col={column} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                      <button type="button" className={`metaSortBtn${on ? " on" : ""}`} onClick={() => sortBy(column)}
                        title={t("Sort by {column}", { column: t(COLUMN_WORDS[column]) })}>
                        {t(COLUMN_WORDS[column])}
                        {on ? (sort.dir === "asc" ? <ArrowUpIcon size={14} /> : <ArrowDownIcon size={14} />) : null}
                      </button>
                    </span>
                  );
                })}
                <span role="columnheader" data-col="act"><span className="srOnly">{t("Index now")}</span></span>
              </div>
              {!shown.length ? (
                <div className="metaStatEmpty" role="row">
                  <span role="cell">{words.length ? t("Nothing matches “{query}”.", { query: query.trim() }) : t("Nothing matches this filter.")}</span>
                </div>
              ) : null}
              {shown.map((p) => (
                <div key={p.id} className="metaStatRow" role="row">
                  <span role="cell" data-col="check">
                    <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={t("Select {title}", { title: p.title })} />
                  </span>
                  <span role="cell" data-col="paper" className="metaStatTitleCell">
                    {value.openPaper ? (
                      <button type="button" className="metaStatTitle" title={t("{title} — click to open", { title: p.title })}
                        onClick={() => value.openPaper(p.id)}>
                        <Marked text={p.title} words={words} />
                      </button>
                    ) : <span className="metaStatTitle" title={p.title}><Marked text={p.title} words={words} /></span>}
                  </span>
                  {metaCell(p)}
                  {fetchedCell(p)}
                  {textCell(p)}
                  {indexCell(p)}
                  <span role="cell" data-col="act">
                    {needsIndex(p) ? (
                      <button
                        className="searchToggle" aria-label={t("Index {title}", { title: p.title })}
                        title={t("Extract this paper's text into the search index now")}
                        onClick={() => indexDocs([p.doc_id])}
                      >
                        <RefreshIcon size={14} />
                      </button>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          </ScrollBox>
        </>
      ) : null}
    </Section>
  );
}
