// Settings → Users → Reports (admins; backend gamma/reports.py,
// /api/admin/reports): the comments, shared pages and AI replies people
// reported here (support/ReportContentDialog.jsx), as a queue. The rule
// switches between the open ones and the resolved ones, each with its
// count; a row says why and what (a glyph for the kind), quoting the text,
// who wrote it, the page, who reported it and when, and whether it went on
// to Gamma Cloud too; Open (the page, in a new tab, where this admin can
// open its workspace, or a published page's address), Resolve (or Reopen)
// and Delete. A notice tells an admin a new one came (gamma/notices.py
// "reports"); it and the Users pane's Open reports tile land here, on the
// open ones.
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { Empty, FormNotice, PersonRow, Section, Segmented } from "./SettingsKit";
import { ScrollBox } from "./ScrollBox.jsx";
import { useSettingsRead } from "./settingsReads.js";
import { useJumpIntent } from "./settingsNav.js";
import { formatRelativeTime } from "../library/libraryUtils";
import { CheckIcon, ExternalLinkIcon, FileTextIcon, FlagIcon, MessageSquareIcon, RefreshIcon, SparklesIcon, Trash2Icon } from "../shared/ui/Icons";
import ListMotion from "../shared/ui/ListMotion.jsx";
import { REPORT_REASONS } from "../support/reportContent.js";
import { T, t } from "../shared/i18n/i18n.js";

const KIND = { comment: T("Comment"), page: T("Page"), ai: T("AI reply") };
const KIND_ICON = { comment: MessageSquareIcon, page: FileTextIcon, ai: SparklesIcon };
const REASON = Object.fromEntries(REPORT_REASONS);

// What a report is about and who made it, the line under its reason.
function reportLine(r, forwards, now) {
  const about = [
    r.author ? (r.kind === "ai" ? t("written by {model}", { model: r.author }) : t("by {name}", { name: r.author })) : "",
    r.title ? t("on “{title}”", { title: r.title }) : "",
  ].filter(Boolean).join(" ");
  const who = r.reporter ? t("reported by {name}", { name: r.reporter }) : t("reported by a visitor without an account");
  const sent = !forwards ? "" : r.sent_at ? t("sent to Gamma Cloud") : t("not yet sent to Gamma Cloud");
  return [about, who, formatRelativeTime(r.created_at, now), sent].filter(Boolean).join(" · ");
}

// Where Open leads: the page in its workspace, when this admin can open it
// (`openable`, the workspace ids the session lists), or the address a
// reported published page was read at. An AI reply has no page.
function openHref(r, openable) {
  if (r.page_id && r.workspace_id && openable.has(r.workspace_id)) {
    return `/?${new URLSearchParams({ ws: r.workspace_id, page: r.page_id })}`;
  }
  return r.link || "";
}

export function ContentReports({ setStatus, confirm, openable = new Set() }) {
  const reports = useSettingsRead("/admin/reports");
  const [shown, setShown] = React.useState("open");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  // the Open reports tile and the notice: the open ones
  useJumpIntent(t("Reports"), (intent) => { if (intent?.shown) setShown(intent.shown); });
  const data = reports.data;
  const all = data?.reports || [];
  const list = all.filter((r) => r.state === shown);
  const resolved = all.filter((r) => r.state === "resolved").length;
  async function act(r, state) {
    setBusy(true); setError("");
    try {
      if (state) {
        await apiJson(`${API}/admin/reports/${encodeURIComponent(r.id)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }) });
      } else {
        await apiJson(`${API}/admin/reports/${encodeURIComponent(r.id)}`, { method: "DELETE" });
      }
      await reports.reload();
      setStatus?.(state === "resolved" ? t("Report resolved.") : state === "open" ? t("Report reopened.") : t("Report deleted."));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  const remove = (r) => confirm({
    title: T("Delete report"), message: t("Delete this report? It cannot be brought back."),
    confirmLabel: t("Delete"), danger: true, onConfirm: () => act(r, ""),
  });
  // A refused Resolve or Delete says why; a failed read offers to read again.
  const errorLine = (error || (!data && reports.error)) ? (
    <FormNotice>
      {error || reports.error}
      {!error ? <>{" "}<button type="button" className="uiBtn sm" onClick={() => reports.reload().catch(() => {})}>{t("Try again")}</button></> : null}
    </FormNotice>
  ) : null;
  const forwarded = data?.forwards ? (
    <span className="uiTag" title={t("This server also sends each report to Gamma Cloud, which tells Gamma's developer.")}>
      {t("sent to Gamma Cloud")}
    </span>
  ) : null;
  const switcher = all.length ? (
    <Segmented value={shown} onChange={setShown}
      options={[["open", T("Open"), null, null, data.open], ["resolved", T("Resolved"), null, null, resolved]]} />
  ) : null;
  const now = Date.now();
  // Read, the list is the section's own card (plain); until then the
  // section's card holds the loading or failed line, as a row.
  return (
    <Section title={t("Reports")} tag={forwarded} action={switcher} plain={!!data}>
      {errorLine}
      {!data ? (errorLine ? null : <Empty icon={FlagIcon} loading>{t("Loading…")}</Empty>) : (
        // (no count in the foot: the Open / Resolved switch on the rule says how many)
        <ScrollBox label={t("Reports")} rows={list.length}>
          {!all.length ? (
            <Empty icon={FlagIcon}>
              <span>{t("Nothing reported here yet.")}</span>
              <span className="settingDesc">{t("Comments, shared pages and AI replies that people report from their ⋯ menus show up here.")}</span>
            </Empty>
          ) : !list.length ? (
            <Empty icon={FlagIcon}>{shown === "open" ? t("No open reports") : t("No resolved reports")}</Empty>
          ) : (
            <ListMotion keys={list.map((r) => r.id)} scope={shown} enter="rise" leave="row" strip={["data-report"]}>
              {list.map((r) => {
                const href = openHref(r, openable);
                return (
                  <PersonRow key={r.id} data-report={r.id} data-motion-key={r.id} icon={KIND_ICON[r.kind] || FlagIcon}
                    name={t(REASON[r.reason] || T("Something else"))} tag={t(KIND[r.kind] || KIND.page)}
                    sub={[
                      r.content ? `“${r.content.slice(0, 400)}”` : "",
                      r.details ? t("Their words: {details}", { details: r.details }) : "",
                      reportLine(r, data.forwards, now),
                      r.state === "resolved" && r.resolved_at ? t("resolved {time}", { time: formatRelativeTime(r.resolved_at, now) }) : "",
                    ]}>
                    {href ? (
                      <a className="uiBtn sm" href={href} target="_blank" rel="noopener" title={t("Open what was reported, in a new tab")}>
                        <ExternalLinkIcon size={14} /> {t("Open")}
                      </a>
                    ) : null}
                    {r.state === "open" ? (
                      <button type="button" className="uiBtn sm" disabled={busy} onClick={() => act(r, "resolved")}
                        title={t("Resolve: dealt with, or nothing to do")}>
                        <CheckIcon size={14} /> {t("Resolve")}
                      </button>
                    ) : (
                      <button type="button" className="uiBtn sm" disabled={busy} onClick={() => act(r, "open")} title={t("Reopen")}>
                        <RefreshIcon size={14} /> {t("Reopen")}
                      </button>
                    )}
                    <button type="button" className="uiBtn sm iconSq danger" disabled={busy} onClick={() => remove(r)}
                      title={t("Delete the report")} aria-label={t("Delete the report from {time}", { time: formatRelativeTime(r.created_at, now) })}>
                      <Trash2Icon size={16} />
                    </button>
                  </PersonRow>
                );
              })}
            </ListMotion>
          )}
        </ScrollBox>
      )}
    </Section>
  );
}
