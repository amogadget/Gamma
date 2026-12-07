// Settings → Server (admins only): the server itself rather than its people,
// in sections the pane's index under the head leads to, one chip each
// (PaneHead draws it; Data safety's and Log's chips count what is wrong,
// their Sections' `chip`). Overview: tiles, that each lead to what
// they sum up (the version to Latest version, the log's warnings and
// errors to the Log filtered to them, the network to Network proxy, the
// last database check to Check databases, the newest snapshot to
// Server backups). This server: the release check, where there is one to
// run or an update to take, and the public URL people, apps and
// assistants reach it at (SettingsPublicUrl.jsx). Online services: what it
// asks on the internet, its Zotero app and the search services every
// account shares (SettingsServerOptions.jsx). Network proxy: how it
// reaches the internet (SettingsProxy.jsx). On a hosted container the
// Plan its limits come from (HostedPlan). Work folders: the largest file
// a work folder keeps, where the server has them. (OCR, which reads
// scanned PDFs, is Maintenance's: SettingsOcr.jsx.) Data safety:
// the database check, the whole-data-directory snapshots and the way to
// copies off this disk in one card, the snapshots' timeline after it in a
// plain section of its own, Server snapshots, so it stands in the pane's
// rhythm (SettingsBackups.jsx useServerBackups). Log: the scrubbed server log, a
// LogBox section, filtered by level and text (serverLog.js).
// Who may come in and what they may keep — the default quota every account
// inherits, Gamma Cloud sign-in, guests and demo mode, the reports people
// made here — is the Users pane's (SettingsUsers.jsx).
// Per-workspace backups stay in Backups.
// The sections read through the dialog's store (settingsReads.js), so a
// pane's reads go out together and /api/admin/settings is read once for
// all the sections over it.
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { LOG_START, useSettingsRead } from "./settingsReads.js";
import { Empty, FormNotice, Section, Row } from "./SettingsKit";
import { PaneHead, StatText, PaneOverview } from "./SettingsPaneKit";
import { LogBox } from "./LogBox.jsx";
import { LOG_KEEP, NOTABLE_KEEP, jumpLevel, keepServerLog, logTone } from "./serverLog.js";
import { useJumpIntent, useSettingsNav } from "./settingsNav.js";
import { stampDate } from "./timelineGroups.js";
import { useServerBackups } from "./SettingsBackups";
import { serverBackupsSummary } from "./snapshotTimeline.js";
import { PublicUrlSettings } from "./SettingsPublicUrl";
import { OnlineServices, WorkFolderRow } from "./SettingsServerOptions";
import { NetworkProxySection } from "./SettingsProxy";
import { policyName } from "./SettingsCloudSignIn";
import { ActivityIcon, AlertCircleIcon, CloudDownloadIcon, CloudIcon, DatabaseIcon, ExternalLinkIcon, GlobeIcon, HistoryIcon,
  ServerIcon, UsersIcon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { nativeHost } from "../shared/lib/host.js";
import { STORE_UPDATES_URL, updateHowTo } from "../shared/lib/updates.js";
import { dayLabel, nearDay } from "../shared/lib/dayGroups.js";
import { TaskBlock } from "../tasks/TasksTray";
import { isActive } from "../tasks/taskModel.js";
import { fmtDate, t, tn } from "../shared/i18n/i18n.js";
import "./serverPane.css";

const SERVER_INFO = "/admin/server-info";

export function ServerSettings({ value }) {
  const { setStatus, confirm, tasks } = value;
  // The pane's head reads what its index and its Overview say: the build
  // and the log's counts (polled while the pane is open), the settings
  // (whether a plan or a work folders section is there) and the database
  // check, which the Overview's tile and the Data safety row share.
  const server = useSettingsRead(SERVER_INFO, { poll: 30000 });
  const options = useSettingsRead("/admin/settings").data;
  const check = useDatabaseCheck(tasks);
  const backups = useServerBackups({ setStatus, confirm, tasks });
  const counts = server.data?.log_counts;
  const errors = counts?.error || 0, warnings = counts?.warning || 0;
  const workFolders = !!options?.options?.work_folders;
  return (
    <>
      <PaneHead icon={ServerIcon} title={t("Server")} />
      <ServerOverview read={server} check={check} />
      <Section title={t("This server")}>
        <ServerUpdateRows read={server} />
        <PublicUrlSettings setStatus={setStatus} />
      </Section>
      <OnlineServices setStatus={setStatus} confirm={confirm} />
      <NetworkProxySection setStatus={setStatus} />
      <HostedPlan setStatus={setStatus} onSynced={() => value.refreshQuota?.()} />
      {workFolders ? (
        <Section title={t("Work folders")}>
          <WorkFolderRow setStatus={setStatus} />
        </Section>
      ) : null}
      <Section title={t("Data safety")} chip={{ count: check.bad.length || null, tone: "danger",
        title: check.bad.length ? tn("{n} damaged database file", "{n} damaged database files", check.bad.length) : undefined }}>
        <DatabaseCheckRows check={check} tasks={tasks} />
        {backups.rows}
      </Section>
      {backups.timeline ? <Section title={t("Server snapshots")} plain>{backups.timeline}</Section> : null}
      <ServerLogBox setStatus={setStatus} chip={{ count: errors || warnings || null, tone: errors ? "danger" : "warn",
        title: errors ? tn("{n} error since the server started", "{n} errors since the server started", errors)
          : warnings ? tn("{n} warning since the server started", "{n} warnings since the server started", warnings) : undefined }} />
    </>
  );
}

// How long the server has run, its units spelt so none reads as another
// ("1 min", not "1m", a month): "3 h 5 min", "2 d 4 h".
function fmtUptime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return t("{d} d {h} h", { d, h });
  if (h) return t("{h} h {m} min", { h, m });
  return t("{m} min", { m });
}

// What the update row says: newer / current / unknown, in that order of use.
// A -dev build (Docker, built from a branch) also counts its branch's newer
// commits as an update. A server whose check is off (`update_check` false,
// GAMMA_UPDATE_CHECK) asks nothing, and the row says so.
function updateHint(info) {
  if (info.updates === "mas") return t("Installed from the Mac App Store, which delivers its updates");
  if (info.updates === "app") return t("Part of the Gamma app on this device, which brings its updates");
  if (info.update_check === false) return t("Update checks are off on this server");
  const latest = info.latest?.version;
  if (info.update_available) return t("v{latest} is out — this server runs v{version}", { latest: info.update.version, version: info.version });
  if (info.update_available === false && info.latest_build) {
    return latest ? t("Up to date with {branch} · latest release v{latest}", { branch: info.latest_build.branch, latest })
      : t("Up to date with {branch}", { branch: info.latest_build.branch });
  }
  if (info.update_available === false) return t("Up to date · latest release v{latest}", { latest });
  if (latest) return t("Latest release v{latest} · this build carries no version to compare", { latest });
  if (info.latest_error) return t("Could not check: {message}", { message: info.latest_error });
  return t("Checking…");
}

// Whether the app or its store brings this install's updates (nothing to
// check or pull here), whether it asks for releases at all, and so
// whether This server has a Latest version row: a check to run, or an
// update known. Without one, the Version tile says why, and leads nowhere.
const bundledUpdates = (info) => info.updates === "mas" || info.updates === "app";
const checksUpdates = (info) => !bundledUpdates(info) && info.update_check !== false;
const updateRowShown = (info) => checksUpdates(info) || !!info.update;
function updatesNote(info) {
  if (info.updates === "mas") return t("Updated by the Mac App Store");
  if (info.updates === "app") return t("Updated with the app");
  return t("Update checks off");
}

// A moment in a tile: "Today, 3:05 PM", "Yesterday, 9:12 AM", else the day
// ("Nov 24"; the year when it is not this one's).
function whenShort(at) {
  const d = stampDate(at);
  const near = nearDay(d);
  return near ? t("{day}, {time}", { day: near, time: fmtDate(d, { hour: "numeric", minute: "2-digit" }) }) : dayLabel(d);
}

// Since when a tile counts: the day and the time ("Nov 28, 12:15 AM"),
// the year too when it is not this one's.
function sinceShort(at) {
  const d = stampDate(at);
  const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  return fmtDate(d, { month: "short", day: "numeric", ...year, hour: "numeric", minute: "2-digit" });
}

const hostOf = (url) => { try { return new URL(url.includes("://") ? url : `http://${url}`).host; } catch { return url || ""; } };

// What the Network tile says of GET /api/admin/proxy (SettingsProxy.jsx):
// the way this server's traffic goes and, under it, through what. A
// system proxy the server cannot use (a socks:// one, an unreadable
// entry) is named, as the Network proxy section names it.
function networkWords(proxy) {
  const system = proxy.system || {};
  const unusable = system.unsupported?.includes("://") ? hostOf(system.unsupported) : system.unsupported;
  const via = proxy.mode === "manual" ? [t("Manual proxy"), hostOf(proxy.server)]
    : proxy.mode === "none" ? [t("Direct"), t("No proxy")]
      : system.proxy ? [t("System proxy"), hostOf(system.proxy)]
        : system.http ? [t("System proxy"), t("{proxy}, http:// only", { proxy: hostOf(system.http) })]
          : unusable ? [t("Direct"), t("{proxy} can't be used", { proxy: unusable })]
            : [t("Direct"), t("No system proxy found")];
  return proxy.managed ? [via[0], t("Managed by Gamma Cloud")] : via;
}

// Server › Overview: one tile per thing an admin comes to look at, each a
// button to its section — the version to Latest version
// (amber when one is out; a reading only where there is no check to run),
// the log's warnings and errors to the Log filtered to them (the errors
// the log holds if any, else its warnings and errors: serverLog.js
// jumpLevel), the network to Network proxy, the last database check to
// Check databases, the newest snapshot to Server backups. Uptime only
// reads. The pane's Overview (PaneOverview), its heading kept through
// loading and error, so the pane's index starts at it. A count
// in the Log tile is one unit ("2 warnings"),
// broken only at its " · " (serverPane.css).
function ServerOverview({ read, check }) {
  const nav = useSettingsNav();
  const proxy = useSettingsRead("/admin/proxy");
  const backups = useSettingsRead("/admin/backups");
  const logRead = useSettingsRead(LOG_START);
  const info = read.data;
  if (!info) {
    return (
      <PaneOverview title={t("Overview")} status={read.error ? (
        <FormNotice>{t("Server status unavailable: {error}", { error: read.error })}{" "}
          <button type="button" className="uiBtn sm" onClick={() => read.reload().catch(() => {})}>{t("Try again")}</button>
        </FormNotice>
      ) : <Empty icon={ServerIcon} loading>{t("Loading…")}</Empty>} />
    );
  }
  // A tile's click: the section `label` of this pane, handed `intent`.
  const to = (label, intent) => (nav ? () => nav.go("server", label, intent) : undefined);
  const counts = info.log_counts || {};
  const warnings = counts.warning || 0, errors = counts.error || 0;
  const level = jumpLevel(logRead.data?.entries || null, counts);
  const outdated = info.update_available && info.updates !== "store";
  const updateRow = updateRowShown(info);
  const net = proxy.data ? networkWords(proxy.data) : [proxy.error ? t("Unknown") : "…", proxy.error || null];
  const snapshots = serverBackupsSummary(backups.data?.backups || []);
  const { job, result, bad } = check;
  const build = t("Gamma {label} · Python {python} · {platform} · data schema {schema_version}",
    { label: info.label, python: info.python, platform: info.platform, schema_version: info.schema_version });
  return (
    <PaneOverview title={t("Overview")} className="serverOverview">
      <StatText icon={ServerIcon} label={t("Version")} value={info.version ? `v${info.version}` : t("dev build")} tone={outdated ? "warn" : ""}
        hint={[info.update_available ? t("v{latest} is out", { latest: info.update.version }) : null,
          info.commit ? t("Build {commit}", { commit: info.commit }) : info.frozen ? t("Desktop app")
            : info.updates === "app" ? t("Inside the Gamma app") : t("Run from a checkout"),
          updateRow ? null : updatesNote(info)]}
        title={updateRow ? build : `${build}\n${updateHint(info)}`}
        onClick={updateRow ? to(t("Latest version")) : undefined} actionLabel={t("Show updates")} />
      <StatText icon={ActivityIcon} label={t("Uptime")} value={fmtUptime(info.uptime_seconds)}
        hint={t("Since {started}", { started: sinceShort(info.started_at) })}
        title={fmtDate(info.started_at, { dateStyle: "full", timeStyle: "long" })} />
      <StatText icon={AlertCircleIcon} label={t("Log")} tone={errors ? "error" : warnings ? "warn" : ""}
        value={[{ text: tn("{n} warning", "{n} warnings", warnings) }, " · ",
          { text: tn("{n} error", "{n} errors", errors), tone: errors ? "danger" : "muted" }]}
        hint={t("Since the server started")}
        title={t("Lines logged since the server started, by level. The log below keeps the latest {n} lines, and before them the latest {m} warnings and {m} errors.",
          { n: LOG_KEEP, m: NOTABLE_KEEP })}
        onClick={to(t("Log"), { level })}
        actionLabel={level === "error" ? t("Show the errors in the log")
          : level === "warn" ? t("Show the warnings and errors in the log") : t("Show the log")} />
      <StatText icon={GlobeIcon} label={t("Network")} value={net[0]} hint={net[1]}
        title={t("How this server reaches the internet")}
        onClick={to(t("Network proxy"))} actionLabel={t("Show the network proxy")} />
      <StatText icon={DatabaseIcon} label={t("Databases")} tone={bad.length ? "error" : check.error ? "warn" : ""}
        value={job ? t("Checking…") : !result ? (check.error ? t("Check failed") : t("Not checked")) : bad.length
          ? tn("{n} damaged", "{n} damaged", bad.length) : t("All passed")}
        hint={job ? null : result ? tn("{n} file · {when}", "{n} files · {when}", result.files?.length || 0, { when: whenShort(result.checked_at) })
          : t("Every account and workspace database")}
        onClick={to(t("Check databases"))} actionLabel={t("Show the database check")} />
      <StatText icon={HistoryIcon} label={t("Backups")} tone={snapshots.damaged ? "error" : ""}
        value={snapshots.latest ? whenShort(snapshots.latest) : backups.error ? t("Unknown") : backups.data ? t("None yet") : "…"}
        hint={!backups.data ? null : !snapshots.count ? t("One before every data upgrade")
          : [tn("{n} snapshot", "{n} snapshots", snapshots.count),
            snapshots.damaged ? tn("{n} damaged", "{n} damaged", snapshots.damaged) : null].filter(Boolean).join(" · ")}
        onClick={to(t("Server backups"))} actionLabel={t("Show the server backups")} />
    </PaneOverview>
  );
}

// Server › This server's first row, Latest version: whether a newer Gamma
// is out, its notes, and how this install gets it; none where there is no
// check to run and no update known (updateRowShown: the Version tile then
// says why). GET /api/admin/server-info (the Overview's read): the
// build, uptime, log counts by level and the GitHub release check (cached
// server-side; "Check now" refreshes). How the install updates is its
// `channel` (shared/lib/updates.js, which the page of a server that cannot
// open its library words its advice from too): a Docker server cannot
// update itself, so an available update is a hint to pull the image. The
// desktop app updates itself, or in a Microsoft Store install the Store
// does, which has a release only once Microsoft certifies it — no warning
// tone there, and Open Store leads to the Store's updates page. A Mac App
// Store install may point at no other way to update, so its server asks
// GitHub nothing (GAMMA_UPDATE_CHECK off); the server inside the iPad or
// Android app (`app`) updates with the app and asks nothing either: no row
// for them.
function ServerUpdateRows({ read }) {
  const info = read.data;
  const [checkError, setCheckError] = React.useState("");
  const [checking, setChecking] = React.useState(false);
  if (!info || !updateRowShown(info)) return null;
  async function checkNow() {
    setChecking(true);
    try {
      read.set(await apiJson(`${API}${SERVER_INFO}?refresh=1`));
      setCheckError("");
    } catch (err) {
      setCheckError(t("Could not check: {message}", { message: err.message }));
    } finally {
      setChecking(false);
    }
  }
  const fromStore = info.updates === "store";
  // the app or its store brings the updates: no check to run, nothing to pull
  const bundled = bundledUpdates(info);
  // a check switched off in the environment answers the same every time
  const checks = checksUpdates(info);
  const outdated = info.update_available && !fromStore;
  return (
    <>
      <Row icon={CloudDownloadIcon} label={t("Latest version")} hint={updateHint(info)}
        title={!bundled && !checks ? t("GAMMA_UPDATE_CHECK is off in the server's environment, so it asks GitHub for no release.")
          : info.branch && info.version.includes("-dev.")
            ? t("Compared against the newest GitHub release and the newest commit on {branch}. Checked at most every six hours; Check now asks again.", { branch: info.branch })
            : t("Compared against the newest GitHub release. Checked at most every six hours; Check now asks again.")}>
        <span className="setRowControls">
          {info.update?.kind === "build" && info.update.url ? (
            <button className="uiBtn sm" onClick={() => window.open(info.update.url, "_blank", "noopener")}>{t("What's new")}</button>
          ) : info.latest?.url ? (
            <button className="uiBtn sm" onClick={() => window.open(info.latest.url, "_blank", "noopener")}>{t("Release notes")}</button>
          ) : null}
          {fromStore && info.update?.kind === "release" ? (
            <button className="uiBtn sm" onClick={() => window.open(STORE_UPDATES_URL, "_blank", "noopener")}>{t("Open Store")}</button>
          ) : null}
          {checks ? (
            <button className={`uiBtn sm ${outdated ? "primary" : ""}`} disabled={checking} onClick={checkNow}>
              <MorphText>{checking ? t("Checking…") : t("Check now")}</MorphText>
            </button>
          ) : null}
        </span>
      </Row>
      {!bundled && info.update ? <FormNotice tone="info">{updateHowTo(info, info.update)}</FormNotice> : null}
      {checkError ? <FormNotice>{checkError}</FormNotice> : null}
    </>
  );
}

const PLAN_STATUS = {
  active: [t("active"), "ok"],
  grace: [t("grace period"), "warn"],
  read_only: [t("read-only"), "failed"],
  stopped: [t("stopped"), "failed"],
};

// Settings → Server → Plan, on a hosted container only (gamma/hosted.py,
// the `hosted` block of /api/admin/settings): the account server's last
// answer — plan and status, the accounts, storage and sign-in it allows —
// and when it came. Read-only: the plan changes on Gamma Cloud's /plan page
// (Manage plan); Sync now (POST /api/admin/hosted/sync) asks for the
// answer again instead of waiting for the hourly sync. Inside the apps
// (a native host) Manage plan is left out: a store's app may not send its
// people to buy outside the store (docs/dev/android.md "Publishing on Google Play").
function HostedPlan({ setStatus, onSynced }) {
  const { data: settings, set: setSettings, reload } = useSettingsRead("/admin/settings");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const pane = settings?.hosted || null;
  if (!pane) return null;
  async function sync() {
    setBusy(true); setError("");
    try {
      const d = await apiJson(`${API}/admin/hosted/sync`, { method: "POST" });
      setSettings((s) => ({ ...s, hosted: d.hosted })); // a failed sync shows as the pane's last_failure
      // the plan caps Users' default quota: the settings are read again
      if (d.ok) { setStatus(t("The plan was synced with Gamma Cloud.")); reload().catch(() => {}); onSynced?.(); }
    } catch (err) { setError(t("Could not sync: {message}", { message: err.message })); }
    finally { setBusy(false); }
  }
  const plan = pane.limits;
  const [statusLabel, tone] = PLAN_STATUS[plan?.status] || [plan?.status || "", ""];
  const synced = plan?.synced_at ? t("last synced {time}", { time: fmtDate(plan.synced_at, { dateStyle: "medium", timeStyle: "short" }) })
    : t("not synced yet");
  const failed = pane.last_failure?.error;
  return (
    <Section title={t("Plan")}>
      <Row icon={CloudIcon} label={t("Plan")}
        hint={plan ? `${plan.plan} · ${synced}` : t("Not synced yet")}
        title={t("This server is hosted by Gamma Cloud: its plan sets the storage, the accounts and who may sign in. The limits are fetched every hour.")}>
        <span className="setRowControls">
          {plan ? <span className={`uiTag ${tone}`}>{statusLabel}</span> : null}
          {pane.issuer && !nativeHost() ? (
            <a className="uiBtn sm" href={`${pane.issuer}/plan`} target="_blank" rel="noopener">
              <ExternalLinkIcon size={14} /> {t("Manage plan")}
            </a>) : null}
          <button className="uiBtn sm" disabled={busy} onClick={sync}><MorphText>{busy ? t("Syncing…") : t("Sync now")}</MorphText></button>
        </span>
      </Row>
      {plan ? (
        <Row icon={UsersIcon} label={t("Plan limits")}
          hint={[
            plan.max_accounts ? t("{n} of {max} accounts", { n: pane.accounts, max: plan.max_accounts })
              : tn("{n} account", "{n} accounts", pane.accounts),
            plan.quota_mb ? t("{n} MB per account", { n: plan.quota_mb }) : null,
            plan.policy ? t("sign-in: {policy}", { policy: policyName(plan.policy) }) : null,
          ].filter(Boolean).join(" · ")}
          title={t("The default quota in Users may be set lower than the plan's cap, never higher.")} />
      ) : null}
      {plan?.status === "grace" ? (
        <FormNotice tone="warn" role="status">
          {plan.grace_until
            ? t("Payment for this server failed: it becomes read-only on {date}", { date: fmtDate(plan.grace_until, { dateStyle: "long" }) })
            : t("Payment for this server failed: it becomes read-only soon")}
          {plan.message ? <><br />{plan.message}</> : null}
        </FormNotice>
      ) : plan?.read_only ? (
        <FormNotice>
          {t("This server is read-only: people can sign in, read and export, but nothing can be changed.")}
          {plan.message ? <><br />{plan.message}</> : null}
        </FormNotice>
      ) : null}
      {failed ? <FormNotice>{t("The last sync failed: {error}", { error: failed })}</FormNotice> : null}
      {error && !failed ? <FormNotice>{error}</FormNotice> : null}
    </Section>
  );
}

// SQLite's quick check of users.db and of every workspace's pages.db and
// data.db, on demand: a background job (db-check), since a server of many
// big workspaces reads for minutes; its progress shows under the row, and
// App says how it ended (useAppJobs). Snapshots check their copies the same
// way; damage found either way is also a notice for admins
// (gamma/integrity.py). The row says how the newest check came out (jobs
// come newest first), also when the pane opens after it ended, and each
// damaged file what SQLite found; the Overview's Databases tile and the
// index's Data safety chip say it too, so the pane holds it
// (useDatabaseCheck) and hands it to both.
function useDatabaseCheck(tasks) {
  const [result, setResult] = React.useState(null);
  const [startError, setStartError] = React.useState("");
  const latest = tasks.jobs.find((j) => j.kind === "db-check") || null;
  const job = latest && isActive(latest) ? latest : null;
  const doneId = latest?.state === "done" ? latest.id : null;
  const { fetchJob } = tasks;
  React.useEffect(() => {
    if (!doneId) return undefined;
    let live = true;
    fetchJob(doneId).then((full) => { if (live) setResult(full.result); }).catch(() => {});
    return () => { live = false; };
  }, [doneId, fetchJob]);
  const error = startError || (latest?.state === "failed" ? t("Could not check: {message}", { message: t(latest.error) }) : "");
  async function run() {
    setStartError("");
    try {
      await tasks.start("db-check", {});
    } catch (err) {
      setStartError(t("Could not check: {message}", { message: err.message }));
    }
  }
  const bad = (result?.files || []).filter((f) => !f.ok);
  return { job, result, bad, error, run };
}

// Server › Data safety's first row: the check, its job while it runs, and
// each damaged file it found.
function DatabaseCheckRows({ check, tasks }) {
  const { job, result, bad, error, run } = check;
  const files = result?.files || [];
  const hint = !result ? t("A quick check of every account and workspace database")
    : bad.length ? tn("{n} damaged database file (of {total})", "{n} damaged database files (of {total})", bad.length, { total: files.length })
      : tn("{n} database file passed · {time}", "All {n} database files passed · {time}", files.length,
        { time: fmtDate(result.checked_at, { dateStyle: "medium", timeStyle: "short" }) });
  return <>
    <Row icon={DatabaseIcon} label={t("Check databases")} hint={hint}
      title={t("Runs SQLite's quick_check on users.db and on every workspace's pages.db and data.db. Nothing is changed; a damaged file is best replaced from a backup.")}>
      <button className="uiBtn sm" disabled={!!job} onClick={run}><MorphText>{job ? t("Checking…") : t("Check now")}</MorphText></button>
    </Row>
    {job ? <TaskBlock task={job} tasks={tasks} /> : null}
    {bad.map((f) => (
      <FormNotice key={f.file}>
        {t("{name} {file}: {result}", { name: f.name ? `${f.name} ·` : "", file: <code>{f.file}</code>, result: f.result })}
      </FormNotice>
    ))}
    {error ? <FormNotice>{error}</FormNotice> : null}
  </>;
}

// The backend's in-memory log (GET /api/admin/logs): its latest lines,
// after the latest warnings and errors from before them (gamma/logbuf.py
// keeps those in rings of their own). The pane's read takes it from the
// start (LOG_START, kept in the dialog's store, so a second visit shows
// what the first had while it reads again); then it polls with a seq
// cursor while the pane is open, keeping the last 500 lines and the
// latest warnings and errors before them (serverLog.js keepServerLog), so
// the level the Overview's Log tile counts has lines here to show.
// Secrets are scrubbed server-side before entries ever reach the buffer.
// LogBox filters them by level and by text; a jump to the Log (the
// Overview's tile, the log-errors notice's server-log entry point) sets
// the level (useJumpIntent).
function ServerLogBox({ setStatus, chip }) {
  const { data, error: readError, set } = useSettingsRead(LOG_START);
  const [pollError, setPollError] = React.useState("");
  const [level, setLevel] = React.useState("all");
  useJumpIntent(t("Log"), (intent) => { if (intent?.level) setLevel(intent.level); });
  // null = first read pending
  const entries = React.useMemo(() => (data ? keepServerLog(data.entries || []) : readError ? [] : null), [data, readError]);
  const error = pollError || readError;
  const latest = React.useRef(data);
  latest.current = data;
  const loaded = !!data;
  React.useEffect(() => {
    if (!loaded) return undefined;
    let alive = true;
    const timer = setInterval(async () => {
      const after = latest.current?.entries?.at(-1)?.seq || 0;
      try {
        const fresh = (await apiJson(`${API}/admin/logs?after=${after}`)).entries || [];
        if (!alive) return;
        setPollError("");
        if (!fresh.length) return;
        // only what is newer than the last line held: the pane's read again may have brought some
        set((d) => {
          const last = d?.entries?.at(-1)?.seq || 0;
          return { ...d, entries: keepServerLog([...(d?.entries || []), ...fresh.filter((entry) => entry.seq > last)]) };
        });
      } catch (err) {
        if (alive) setPollError(err.message);
      }
    }, 2000);
    return () => { alive = false; clearInterval(timer); };
  }, [loaded, set]);
  const lines = React.useMemo(() => (entries || [])
    .map((entry) => ({ key: entry.seq, timeMs: entry.t * 1000, text: entry.msg, tone: logTone(entry.level) })), [entries]);
  return (
    <LogBox
      title={t("Log")}
      chip={chip}
      description={t("Backend events since startup · secrets masked")}
      entries={lines}
      emptyText={error ? t("Server log unavailable: {error}", { error })
        : !entries ? t("Loading…") : t("Nothing logged since the server started.")}
      loading={!entries && !error}
      copyStatus={t("Server log copied.")}
      setStatus={setStatus}
      level={level}
      onLevelChange={setLevel}
    />
  );
}
