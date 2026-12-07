// Settings → Backups › Automatic backups: the tasks that take snapshots on
// a schedule, one row each (its run's state as a dot, its one mark; its
// name; when it runs, in your time with its UTC form, and what it backs
// up, keeps and copies where; its next and last run, the last one's
// snapshots leading to the newest in Saved snapshots; an Enabled switch
// and a menu), a failed run's reason under its row, and the editor
// (TaskEditor) that adds and changes them. Times are said as the pane says
// them everywhere (snapshotTimeline.js fmtWhen, fmtTimeOfDay).
// GET/POST/PUT/DELETE /api/backup-tasks (gamma/backup_schedule.py).
// docs/dev/settings.md "Automatic backups".
import React from "react";
import { API, apiJson, jsonInit, fmtBytes } from "../shared/lib/utils";
import { ActionMenu, MenuSelect } from "../shared/ui/Menus";
import { ClockIcon, CloudUploadIcon, DuplicateIcon, MoreIcon, PencilIcon, PlayIcon, PlusIcon, Trash2Icon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { Empty, FormNotice, Row, Section, Segmented } from "./SettingsKit";
import { DialogButtons, Field, SubDialog } from "./DialogKit";
import { ToggleGroup } from "./SettingsPaneKit";
import { WorkspacePicker } from "./WorkspacePicker";
import { fmtNext, fmtTimeOfDay, fmtWhen } from "./snapshotTimeline.js";
import { useSettingsRead } from "./settingsReads.js";
import { fromUtcCron, localOffset, observesDst, parseCron, shiftTime, toUtcCron } from "./backupSchedule.js";
import { STORE, STORES, storeText } from "./backupStores.js";
import "./backupTasks.css";
import { T, localeTag, t, tn } from "../shared/i18n/i18n.js";

const endpoint = `${API}/backup-tasks`;
const date = (value) => fmtWhen(value, t("Not yet"));
const pad = (n) => String(n).padStart(2, "0");
const days = [[1, t("Mon")], [2, t("Tue")], [3, t("Wed")], [4, t("Thu")], [5, t("Fri")], [6, t("Sat")], [0, t("Sun")]];
const CONTENTS = [["full", t("Everything")], ["db", t("Databases only")]];
const FREQUENCIES = [["hourly", t("Hourly")], ["daily", t("Daily")], ["weekly", t("Weekly")], ["monthly", t("Monthly")], ["custom", t("Custom schedule (cron)")]];
const UNITS = [["days", t("Days")], ["weeks", t("Weeks")], ["months", t("Months (30 days)")], ["count", t("Snapshots per workspace")]];
// The server's bounds (backup_schedule.py): a task's retention, in days or
// snapshots (MAX_RETENTION), and the tasks one account keeps (MAX_TASKS).
const MAX_RETENTION = 90;
const MAX_TASKS = 5;

// This browser's offset from UTC and its zone's short name ("PDT"), named
// in the interface language as snapshotTimeline.js fmtWhen names it: what a
// daily, weekly or hourly schedule is entered and shown in (backupSchedule.js).
const OFFSET = localOffset();
const ZONE = (() => {
  try { return new Intl.DateTimeFormat(localeTag(), { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value || "UTC"; } catch { return "UTC"; }
})();
const clock = (p) => `${pad(p.hour)}:${pad(p.minute)}`;
const dayNames = (list) => days.filter(([n]) => list.includes(n)).map(([, name]) => name).join(", ");

// A time of day as the pane says one: "3:00 AM PST", "10:00 AM UTC".
const timeOf = (p) => fmtTimeOfDay(p.hour, p.minute);
const timeOfUtc = (p) => fmtTimeOfDay(p.hour, p.minute, { utc: true });

// A task's schedule for its row: [in your time, the same in UTC or null]
// ("Daily at 3:00 AM PST", "11:00 AM UTC") — monthly and custom schedules
// are UTC already, and a browser on UTC needs no second form.
function frequency(cron) {
  const utc = parseCron(cron);
  if (!utc) return [cron, "UTC"];
  const local = fromUtcCron(cron, OFFSET);
  if (utc.preset === "hourly") return [t("Hourly at :{minute}", { minute: pad(local.minute) }), OFFSET % 60 ? t(":{minute} UTC", { minute: pad(utc.minute) }) : null];
  if (utc.preset === "daily") return [t("Daily at {time}", { time: timeOf(local) }), OFFSET ? timeOfUtc(utc) : null];
  if (utc.preset === "weekly") {
    const sameDays = dayNames(utc.weekdays) === dayNames(local.weekdays);
    return [t("{days} at {time}", { days: dayNames(local.weekdays), time: timeOf(local) }),
      !OFFSET ? null : sameDays ? timeOfUtc(utc) : t("{days} at {time}", { days: dayNames(utc.weekdays), time: timeOfUtc(utc) })];
  }
  return [t("Day {day} at {time}", { day: utc.monthday, time: timeOfUtc(utc) }), null];
}

// The run state as a dot and a word.
const STATES = {
  pending: ["muted", T("Not run yet")], queued: ["busy", T("Queued")], running: ["busy", T("Running")],
  finished: ["ok", T("Finished")], failed: ["bad", T("Failed")],
};
const took = (s) => (s < 60 ? t("{n}s", { n: s < 10 ? s.toFixed(1) : Math.round(s) }) : t("{n} min", { n: Math.round(s / 60) }));

// A row's Last run: the state as a word in its colour (the row's dot is its
// mark), when that run started (a queued run has not yet), and what a
// finished one made (last_result, backup_schedule.py) — "2 snapshots ·
// 14.2 MB · 3.1s · in the bucket", a run under a second without its time,
// its snapshots leading to the newest of them (`onShow`).
function LastRun({ task, onShow }) {
  const [tone, word] = STATES[task.state] || ["muted", task.state];
  const result = task.state === "finished" ? task.last_result : null;
  const when = task.last_run && task.state !== "queued" ? ` ${date(task.last_run)}` : "";
  const made = result ? tn("{n} snapshot", "{n} snapshots", result.snapshots) : "";
  return <>
    <span className={`metaCell ${tone}`} title={task.last_error || (task.last_success ? t("Last successful: {last_success}", { last_success: date(task.last_success) }) : t("No runs yet"))}>
      {t(word)}{when}</span>
    {result ? <>
      {" · "}
      {result.snapshots && onShow ? (
        <button type="button" className="crumbBtn backupTaskLink" title={t("Show the newest in Saved snapshots")} onClick={() => onShow(task)}>{made}</button>
      ) : made}
      {[fmtBytes(result.bytes), result.seconds >= 1 ? took(result.seconds) : "",
        ...STORES.filter((store) => result[store] != null).map((store) => storeText.held(store))].filter(Boolean).map((part) => ` · ${part}`).join("")}
    </> : null}
  </>;
}

// The task row a snapshot's detail leads to ("Automatic · Nightly"),
// brought into view and focused.
export function focusTask(id) {
  const row = document.querySelector(`.settingsPane .backupTask[data-task="${CSS.escape(String(id))}"]`);
  if (!row) return;
  row.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  row.focus({ preventScroll: true });
}

// Where else each snapshot goes: one chip per backup destination set up
// (and one the task still copies to that is no longer set up), each naming
// the place it puts the copies on hover. Nothing while no destination is
// set up (and for an account that is no admin).
function CopiesOff({ stores, draft, patch }) {
  const shown = STORES.filter((store) => stores[store] || draft[store]);
  if (!shown.length) return null;
  const on = shown.filter((store) => draft[store]);
  const lost = on.find((store) => !stores[store]);
  const hint = lost ? storeText.notSetUp(lost)
    : on.length ? t("Each snapshot also goes to the destinations chosen, and this task’s retention applies there too.")
      : t("Snapshots stay on this server. Choose a backup destination to keep a copy elsewhere too.");
  return (
    <Row icon={CloudUploadIcon} label={t("Copy off this server")} hint={hint} wide>
      <ToggleGroup selected={on} onToggle={(store, value) => patch({ [store]: value })}
        options={shown.map((store) => [store, STORE[store].title(), null, stores[store] || storeText.notSetUp(store)])} />
    </Row>
  );
}

// `stores`: where each store a task may copy to is ({drive, onedrive,
// bucket}, backupStores.js `where`; BackupDestinations' useStores),
// "" while it is not set up or for an account that is no admin. A new task
// copies to each there is.
function TaskEditor({ initial, workspaces, stores, onClose, onSaved }) {
  const [draft, setDraft] = React.useState(() => initial || ({
    name: "", enabled: true, scope: "all_owned", workspaces: [], cron: "0 3 * * *", uploads: true,
    ...Object.fromEntries(STORES.map((store) => [store, !!stores[store]])), retention_mode: "days", retention_value: 30,
  }));
  // Daily, weekly and hourly times are the browser's; monthly stays UTC.
  const [parsed] = React.useState(() => (initial?.cron ? fromUtcCron(initial.cron, OFFSET)
    : { preset: "daily", hour: 3, minute: 0, weekdays: [1], monthday: 1 }));
  const [preset, setPreset] = React.useState(parsed?.preset || "custom");
  const [time, setTime] = React.useState(parsed ? clock(parsed) : "03:00");
  const [weekdays, setWeekdays] = React.useState(parsed?.weekdays || [1]);
  const [monthday, setMonthday] = React.useState(parsed?.monthday || 1);
  const [unit, setUnit] = React.useState(draft.retention_mode === "count" ? "count" : "days");
  const [amount, setAmount] = React.useState(draft.retention_value);
  const [preview, setPreview] = React.useState(null);
  const [previewError, setPreviewError] = React.useState("");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const owned = workspaces.filter((w) => w.role === "owner");
  const patch = (values) => setDraft((prev) => ({ ...prev, ...values }));
  const [hour, minute] = time.split(":").map(Number);
  const cron = preset === "custom" ? draft.cron
    : toUtcCron({ preset, hour, minute, weekdays, monthday: Number(monthday) }, OFFSET);
  const local = preset === "daily" || preset === "weekly";
  const utcAt = shiftTime(hour, minute, -OFFSET);
  const retention = Number(amount) * ({ days: 1, weeks: 7, months: 30, count: 1 }[unit]);
  React.useEffect(() => {
    let active = true;
    setPreview(null);
    setPreviewError("");
    const timer = setTimeout(() => {
      apiJson(`${endpoint}/preview`, jsonInit("POST", { cron })).then((data) => {
        if (active) setPreview(data.runs);
      }).catch((e) => { if (active) setPreviewError(e.message); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [cron]);

  // Monthly is entered in UTC, daily and weekly in your time: moving
  // between them keeps the moment and shows it in the new field's zone.
  function choosePreset(value) {
    if (value === "custom") patch({ cron });
    const zoned = (p) => (p === "daily" || p === "weekly" ? "local" : p === "monthly" ? "utc" : null);
    if (zoned(preset) && zoned(value) && zoned(preset) !== zoned(value)) {
      setTime(clock(shiftTime(hour, minute, zoned(value) === "local" ? OFFSET : -OFFSET)));
    }
    setPreset(value);
  }

  async function submit(event) {
    event.preventDefault();
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiJson(initial?.id ? `${endpoint}/${initial.id}` : endpoint, jsonInit(initial?.id ? "PUT" : "POST", {
        ...draft, cron, retention_mode: unit === "count" ? "count" : "days", retention_value: retention,
      }));
      onSaved();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return <SubDialog title={initial?.id ? t("Edit backup task") : t("Add backup task")} onClose={onClose}
    draft={{ draft, preset, time, weekdays, monthday, unit, amount }} className="backupTaskDialog">
    <form onSubmit={submit}>
      <fieldset className="backupTaskFields" disabled={busy}>
        <Field label={t("Task name")}><input autoFocus className="aiKeyInput" required maxLength={80} value={draft.name}
          placeholder={t("e.g. Nightly research backup")} onChange={(e) => patch({ name: e.target.value })} /></Field>
        <Section title={t("What to back up")} />
        {/* A workspace no longer owned stays listed until it is unticked: the server refuses it. */}
        <Field group label={t("Workspaces")} hint={t("Each workspace gets its own restorable snapshot.")}>
          <WorkspacePicker label={t("Workspaces")} allLabel={t("All I own, and those made later")}
            workspaces={[...owned, ...draft.workspaces.filter((id) => !owned.some((w) => w.id === id)).map((id) => ({ id, name: t("Unavailable workspace") }))]}
            value={{ all: draft.scope === "all_owned", ids: draft.workspaces }}
            onChange={(next) => patch({ scope: next.all ? "all_owned" : "selected", workspaces: next.ids })} />
        </Field>
        <Field group label={t("Contents")}>
          <Segmented value={draft.uploads ? "full" : "db"} onChange={(value) => patch({ uploads: value === "full" })} options={CONTENTS} />
        </Field>
        <CopiesOff stores={stores} draft={draft} patch={patch} />
        <Section title={t("When to run")} />
        <div className="backupTaskGrid">
          <Field label={t("Frequency")}><MenuSelect block label={t("Frequency")} value={preset} onChange={choosePreset} options={FREQUENCIES} /></Field>
          {preset !== "custom" ? <Field label={preset === "hourly" ? t("Minute past the hour")
            : local ? t("Time (your time, {zone})", { zone: ZONE }) : t("Time (UTC)")}>
            {preset === "hourly" ? <input className="aiKeyInput" type="number" min="0" max="59" required value={minute}
              onChange={(e) => setTime(`00:${e.target.value.padStart(2, "0")}`)} /> :
              <input className="aiKeyInput" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />}
            {local && OFFSET !== 0 && Number.isFinite(utcAt.hour) ? <span className="settingDesc backupTaskUtc">
              {utcAt.days > 0 ? t("= {time}, the next day", { time: timeOfUtc(utcAt) })
                : utcAt.days < 0 ? t("= {time}, the day before", { time: timeOfUtc(utcAt) }) : t("= {time}", { time: timeOfUtc(utcAt) })}
            </span> : null}
            {preset === "hourly" && OFFSET % 60 !== 0 && Number.isFinite(minute) ? <span className="settingDesc backupTaskUtc">
              {t("= :{minute} past the hour in UTC", { minute: pad(parseCron(cron)?.minute ?? 0) })}
            </span> : null}
          </Field> : null}
        </div>
        {preset === "weekly" ? <Field label={t("Days of the week")}>
          <ToggleGroup selected={weekdays} options={days}
            onToggle={(day, on) => setWeekdays((prev) => on ? [...prev, day] : prev.filter((d) => d !== day))} />
        </Field> : null}
        {preset === "monthly" ? <Field label={t("Day of the month")} hint={t("Dates absent from a month are skipped.")}>
          <input className="aiKeyInput" type="number" min="1" max="31" required value={monthday} onChange={(e) => setMonthday(e.target.value)} />
        </Field> : null}
        {preset === "custom" ? <Field label={t("Cron expression")} hint={t("Minute · hour · day of month · month · weekday")}>
          <input className="aiKeyInput backupCron" required value={draft.cron} onChange={(e) => patch({ cron: e.target.value })} placeholder="0 3 * * *" />
        </Field> : null}
        {preset === "monthly" || preset === "custom" ? <p className="settingsPaneHint">{t("Schedules use UTC. Preview times below use your local timezone.")}
          {preset === "custom" ? t(" Supports * (any), commas, ranges, and steps. Example: 0 9,17 * * 1-5 runs weekdays at 09:00 and 17:00 UTC.") : null}</p>
          : observesDst() ? <p className="settingsPaneHint">{t("Saved in UTC, so the run moves by an hour when daylight saving time starts or ends.")}</p> : null}
        <div className="backupTaskPreview" aria-live="polite">
          <span className="settingLabel"><ClockIcon size={14} /> {t("Next three runs")}</span>
          {previewError ? <span className="aiKeysError">{previewError}</span> : preview ?
            <ol>{preview.map((value) => <li key={value}>{date(value)}</li>)}</ol> : <span className="settingDesc">{t("Checking schedule…")}</span>}
        </div>
        <Section title={t("Retention")} />
        <div className="backupTaskGrid">
          <Field label={unit === "count" ? t("Keep latest") : t("Keep for")}><input className="aiKeyInput" type="number" required min="1"
            max={Math.floor(MAX_RETENTION / ({ weeks: 7, months: 30 }[unit] || 1))} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label={t("Retention unit")}><MenuSelect block label={t("Retention unit")} value={unit} onChange={setUnit} options={UNITS} /></Field>
        </div>
        <p className="settingsPaneHint">{t("Only this task’s snapshots expire, after a successful run. The newest snapshot is always kept. Deleting a task keeps its snapshots.")}</p>
        {error ? <FormNotice>{error}</FormNotice> : null}
        <DialogButtons footnote={!draft.name.trim() ? t("Name the task to continue.")
          : draft.scope === "selected" && !draft.workspaces.length ? t("Pick at least one workspace to continue.") : null}>
          <button type="button" className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button type="submit" className="uiBtn primary" disabled={!preview || !draft.name.trim() || (draft.scope === "selected" && !draft.workspaces.length)}>
            <MorphText>{busy ? t("Saving…") : initial?.id ? t("Save changes") : t("Create task")}</MorphText>
          </button>
        </DialogButtons>
      </fieldset>
    </form>
  </SubDialog>;
}

// The tasks are the Backups pane's read (settingsReads.js), read again
// every 5 s while the pane is open; a task that succeeded since the last
// read reloads the snapshot lists.
// `onRan`, when given, hears it once too (the stores' copies are read
// again); `onShowRun(task)` shows the newest snapshot a task's last run
// took. `stores` as TaskEditor's.
export function BackupTasks({ workspaces, stores = {}, confirm, onRefresh, onRan, onShowRun }) {
  const { data, error: readError, reload } = useSettingsRead("/backup-tasks", { poll: 5000 });
  const tasks = data?.tasks ?? null;
  const [editor, setEditor] = React.useState(null);
  const [busy, setBusy] = React.useState(null);
  const [ownError, setError] = React.useState("");
  const error = ownError || readError;
  const load = React.useCallback(() => reload().catch((e) => setError(e.message)), [reload]);
  const previous = React.useRef("");
  React.useEffect(() => {
    if (!tasks) return;
    const signature = JSON.stringify(tasks.map((task) => [task.id, task.last_success]));
    if (previous.current && previous.current !== signature) {
      workspaces.forEach((w) => onRefresh(w.id));
      onRan?.();
    }
    previous.current = signature;
  }, [tasks]); // eslint-disable-line react-hooks/exhaustive-deps

  async function action(task, kind) {
    setBusy(task.id);
    setError("");
    try {
      if (kind === "toggle") await apiJson(`${endpoint}/${task.id}`, jsonInit("PUT", { ...task, enabled: !task.enabled }));
      else await apiJson(`${endpoint}/${task.id}${kind === "run" ? "/run" : ""}`, { method: kind === "run" ? "POST" : "DELETE" });
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(null); }
  }

  const owned = workspaces.filter((w) => w.role === "owner");
  const full = (tasks?.length || 0) >= MAX_TASKS;
  const limitHint = t("You can keep up to {n} backup tasks. Delete one to add another.", { n: MAX_TASKS });
  // One row per task: the last run's state as a dot, the name, what it
  // does on which schedule, then its next and last run; the switch and the
  // menu at the end; a failed run's reason under it.
  const row = (task) => {
    const [tone, word] = STATES[task.state] || ["muted", task.state];
    const names = task.scope === "all_owned" ? t("All workspaces I own")
      : task.workspaces.map((id) => workspaces.find((w) => w.id === id)?.name || t("Unavailable workspace")).join(", ");
    const running = task.state === "running" || task.state === "queued";
    const [when, whenUtc] = frequency(task.cron);
    const keeps = task.retention_mode === "count"
      ? tn("keeps {n} snapshot", "keeps {n} snapshots", task.retention_value)
      : tn("keeps {n} day", "keeps {n} days", task.retention_value);
    const what = [whenUtc ? t("{local} ({utc})", { local: when, utc: whenUtc }) : when, names, task.uploads ? t("Everything") : t("Databases only"), keeps,
      ...STORES.filter((store) => task[store]).map((store) => storeText.copiesTo(store))].join(" · ");
    // the next run's day named as the timeline above names it (today, tomorrow)
    const next = task.requested ? t("Queued") : !task.enabled ? t("Paused") : fmtNext(task.next_run);
    return (
      <React.Fragment key={task.id}>
        <div className="aiProvRow backupTask" data-task={task.id} tabIndex={-1}>
          <span className={`backupTaskState metaCell ${tone}`} role="img" aria-label={t(word)} title={t(word)}><i className="setDot" /></span>
          <span className="aiProvMeta">
            <span className="aiProvName">{task.name}</span>
            <span className="aiProvDesc" title={names}>{what}</span>
            <span className="aiProvDesc backupTaskRuns">{next ? `${next} · ` : null}<LastRun task={task} onShow={onShowRun} /></span>
          </span>
          <span className="aiProvActions">
            <label className="switch" title={t("Paused tasks can still be run manually.")}>
              <input type="checkbox" aria-label={t("Enable {name}", { name: task.name })} checked={task.enabled}
                disabled={running || busy === task.id} onChange={() => action(task, "toggle")} /><span className="switchTrack" />
            </label>
            <ActionMenu label={t("Actions for {name}", { name: task.name })} icon={MoreIcon} iconOnly disabled={running || busy === task.id} items={[
              { label: T("Run now"), icon: PlayIcon, onClick: () => action(task, "run") },
              { label: T("Edit task"), icon: PencilIcon, onClick: () => setEditor(task) },
              { label: T("Duplicate task"), icon: DuplicateIcon, disabled: full, title: full ? limitHint : undefined, onClick: () => setEditor({ ...task, id: undefined, name: t("{name} copy", { name: task.name }) }) },
              { label: T("Delete task"), icon: Trash2Icon, danger: true, onClick: () => confirm({ title: T("Delete backup task"), message: t("Delete “{name}”? Existing snapshots are kept.", { name: task.name }), confirmLabel: t("Delete task"), danger: true, onConfirm: () => action(task, "delete") }) },
            ]} />
          </span>
        </div>
        {task.last_error ? (
          <FormNotice><strong>{task.name}:</strong> {task.last_error}{task.enabled ? t(" Next attempt: {next_run}.", { next_run: date(task.next_run) }) : ""}</FormNotice>
        ) : null}
      </React.Fragment>
    );
  };
  // When tasks run is said on Add task's hover, not as a line in the card.
  return <>
    <Section title={t("Automatic backups")} action={<button type="button" className="uiBtn sm" disabled={!owned.length || full} onClick={() => setEditor({})}
      title={full ? limitHint : t("Runs while the server is on. Missed runs catch up once; failed tasks retry after an hour.")}>
      <PlusIcon size={14} />{t("Add task")}</button>}>
      {error ? (
        <FormNotice>
          {error}{" "}
          <button type="button" className="uiBtn sm" onClick={() => { setError(""); load(); }}>{t("Try again")}</button>
        </FormNotice>
      ) : null}
      {tasks === null && !error ? <Empty icon={ClockIcon} loading>{t("Loading tasks…")}</Empty> : null}
      {tasks?.length === 0 ? <Empty icon={ClockIcon}>{t("No tasks yet. Add one for a nightly backup, or a schedule of your own.")}</Empty> : null}
      {(tasks || []).map(row)}
      {full ? <p className="settingsPaneHint">{limitHint}</p> : null}
    </Section>
    {editor !== null ? <TaskEditor initial={editor.name !== undefined ? editor : null} workspaces={workspaces} stores={stores} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); load(); }} /> : null}
  </>;
}
