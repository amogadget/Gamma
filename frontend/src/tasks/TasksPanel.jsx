// The background tasks panel under the topbar's button (docs/dev/tasks.md;
// the button is TasksTray.jsx): every task, what runs and waits, then what
// finished, each with its progress and what can be done with it (stop,
// download, start again, remove). A click on a task that has a window of
// its own (an export, an import) opens it again; other kinds open where
// they are managed (Settings → Backups). A chunk of its own (App's
// lazySurface), fetched when the pointer or focus reaches the button.
import React from "react";
import { Empty } from "../settings/SettingsKit";
import ListMotion from "../shared/ui/ListMotion";
import {
  ActivityIcon, AlertCircleIcon, CheckIcon, ClockIcon, CloudDownloadIcon, CopyIcon, DatabaseIcon, DownloadIcon,
  ExportIcon, FileIcon, HardDriveIcon, ImportIcon, RefreshIcon, ScanTextIcon, SearchIcon, SparklesIcon, StopIcon,
  ShieldIcon, TerminalIcon, Trash2Icon, UploadIcon, XIcon,
} from "../shared/ui/Icons";
import { t } from "../shared/i18n/i18n.js";
import { Popover } from "../shared/ui/Surfaces";
import { isActive, waitsForYou } from "./taskModel.js";
import { canOpen, kindOf, taskActions, taskInfo, taskTime, taskTitle } from "./taskKinds.js";
import { TaskBar, useNow } from "./TasksTray";

const ICONS = {
  activity: ActivityIcon, cloudDownload: CloudDownloadIcon, copy: CopyIcon, database: DatabaseIcon, download: DownloadIcon,
  export: ExportIcon, file: FileIcon, hardDrive: HardDriveIcon, import: ImportIcon, scanText: ScanTextIcon, search: SearchIcon,
  sparkles: SparklesIcon, terminal: TerminalIcon, trash: Trash2Icon, upload: UploadIcon,
};

// The row's state, at its left: a task waiting for the person (taskModel
// waitsForYou) the shield, still, as an approval card heads its ask.
function StatusGlyph({ state }) {
  const glyph = state === "waiting" ? <ShieldIcon size={14} />
    : state === "running" ? <span className="transferSpin inline" />
    : state === "queued" ? <ClockIcon size={14} />
      : state === "done" ? <CheckIcon size={14} />
        : state === "failed" ? <AlertCircleIcon size={14} /> : <XIcon size={14} />;
  return <span className={`taskStatus ${state}`} aria-hidden="true">{glyph}</span>;
}

// A row's buttons; `on` holds the panel's onStop (what stopping a kind
// also undoes beyond its job, else the store's cancel) and onRetry.
const ACTION = {
  stop: { icon: StopIcon, label: (title) => t("Stop {name}", { name: title }),
    run: (tasks, task, on) => (on.onStop ? on.onStop(task) : tasks.cancel(task)) },
  download: { icon: DownloadIcon, label: (title) => t("Download {name}", { name: title }), run: (tasks, task) => tasks.download(task) },
  retry: { icon: RefreshIcon, label: (title) => t("Start {name} again", { name: title }), run: (tasks, task, on) => on.onRetry(task) },
};

function TaskRow({ task, tasks, now, onOpen, onRetry, onStop }) {
  const title = taskTitle(task);
  const info = taskInfo(task);
  const when = taskTime(task, now);
  const Icon = ICONS[kindOf(task).icon] || ActivityIcon;
  const openable = onOpen && canOpen(task);
  const waiting = waitsForYou(task);
  const body = (
    <>
      <span className="taskTitleLine">
        <span className="taskName">{title}</span>
        {when ? <span className="taskTime">{when}</span> : null}
      </span>
      {isActive(task) && !waiting ? <TaskBar task={task} label={t("{name} progress", { name: title })} /> : null}
      {info ? <span className={`taskInfo${task.state === "failed" ? " error" : ""}`}>{info}</span> : null}
    </>
  );
  return (
    <div className={`taskRow ${task.state}`} data-motion-key={task.id} data-guide="tasks.row" title={info ? `${title} — ${info}` : title}>
      <StatusGlyph state={waiting ? "waiting" : task.state} />
      <span className="taskKind" aria-hidden="true"><Icon size={14} /></span>
      {openable ? (
        <button type="button" className="taskMain" onClick={() => onOpen(task)} aria-label={t("Open {name}", { name: title })}>{body}</button>
      ) : <div className="taskMain">{body}</div>}
      <span className="ctlBtnRow taskActions">
        {taskActions(task).map((id) => {
          if (id === "dismiss") {
            return (
              <button key={id} type="button" className="uiClose uiCloseSm" title={t("Remove from the list")}
                aria-label={t("Remove {name}", { name: title })} onClick={() => tasks.dismiss(task).catch(() => {})}>
                <XIcon size={14} />
              </button>
            );
          }
          const action = ACTION[id];
          const ActionIcon = action.icon;
          return (
            <button key={id} type="button" className="ctlBtn" title={action.label(title)} aria-label={action.label(title)}
              onClick={() => Promise.resolve(action.run(tasks, task, { onRetry, onStop })).catch(() => {})}>
              <ActionIcon size={16} />
            </button>
          );
        })}
      </span>
    </div>
  );
}

// The panel under the button. `onOpen(task)`: bring back the window of a
// task that has one; `onRetry(task)`: start the same work again;
// `onStop(task)`: stop it, with what its kind undoes beside. Its list
// moves as it changes (ListMotion): a task that finishes glides past the
// header to the top of Finished, one that comes fades in, one removed
// leaves from where it stood while the rest close up, and a header goes
// with its last row.
export function TasksPanel({ tasks, onOpen, onRetry, onStop }) {
  const { watch } = tasks;
  React.useEffect(() => watch(), [watch]); // fresh progress while it is open
  const rows = tasks.tasks;
  const active = rows.filter(isActive);
  const finished = rows.filter((task) => !isActive(task));
  const now = useNow(active.length > 0);
  // Clear finished takes them all at once: leaving one by one, all
  // together, they would say nothing.
  const cleared = React.useRef(false);
  React.useEffect(() => { cleared.current = false; });
  const row = (task) => <TaskRow key={task.id} task={task} tasks={tasks} now={now} onOpen={onOpen} onRetry={onRetry} onStop={onStop} />;
  // the list's items in order: each header, then its rows
  const keys = [
    ...(rows.length ? [] : ["empty"]),
    ...(active.length ? ["head:active", ...active.map((task) => task.id)] : []),
    ...(finished.length ? ["head:finished", ...finished.map((task) => task.id)] : []),
  ];
  return (
    <Popover className="tasksPopover" role="region" data-guide="tasks.panel" aria-label={t("Background tasks")}>
      <div className="popoverTitle tasksHead">
        <span>{t("Background tasks")}</span>
        {finished.length ? (
          <button type="button" className="uiBtn ghost sm" data-guide="tasks.clear"
            onClick={() => { cleared.current = true; tasks.clear().catch(() => {}); }}>{t("Clear finished")}</button>
        ) : null}
      </div>
      <ListMotion keys={keys} leave="row" still={cleared.current}>
        {!rows.length ? <div data-motion-key="empty"><Empty icon={ActivityIcon}>{t("Nothing running")}</Empty></div> : null}
        {active.length ? <div className="popoverSection" data-motion-key="head:active">{t("In progress")}</div> : null}
        {active.map(row)}
        {finished.length ? <div className="popoverSection" data-motion-key="head:finished">{t("Finished")}</div> : null}
        {finished.map(row)}
      </ListMotion>
    </Popover>
  );
}
