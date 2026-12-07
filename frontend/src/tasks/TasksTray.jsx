// Background tasks in the topbar (docs/dev/tasks.md): the button with its
// state drawn on it; the panel it opens, listing every task, is
// TasksPanel.jsx, a chunk of its own App fetches when the pointer or focus
// reaches the button. TaskProgress is the same progress block the export
// and import dialogs show; TaskBlock the one a Settings row shows, with its
// title and Stop.
import React from "react";
import { ActivityIcon } from "../shared/ui/Icons";
import { t, tn } from "../shared/i18n/i18n.js";
import { elapsed, fmtElapsed, progressFraction } from "./taskModel.js";
import { progressText, taskTime, taskTitle } from "./taskKinds.js";
import "./tasks.css";

// A clock that ticks while `live` (the elapsed times of running tasks).
export function useNow(live) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return now;
}

// `onPreload` fetches the panel, on hover or focus.
export function TasksButton({ tasks, open, onToggle, onPreload }) {
  const { badge, running } = tasks;
  return (
    <button
      type="button"
      className={`iconBtn transferBtn ${open ? "activeIcon" : ""}`}
      onClick={onToggle}
      onPointerEnter={onPreload}
      onFocus={onPreload}
      data-guide="header.tasks"
      aria-expanded={open}
      title={running ? tn("Background tasks — {n} running", "Background tasks — {n} running", running)
        : t("Background tasks — exports, backups, imports, downloads and uploads")}
      aria-label={t("Background tasks")}
    >
      <ActivityIcon size={16} />
      <TaskBadge badge={badge} />
    </button>
  );
}

// The button's mark: a spinner while anything runs, a red dot for a failure
// worth a look, an accent dot for a task waiting for the person or a file
// waiting to be downloaded.
export function TaskBadge({ badge, inline = false }) {
  if (badge === "running") return <span className={`transferSpin${inline ? " inline" : ""}`} aria-hidden="true" />;
  if (badge === "failed" || badge === "ready") {
    return <span className={`${inline ? "noticeDot inline" : "transferDot"}${badge === "ready" ? " info" : ""}`} aria-hidden="true" />;
  }
  return null;
}

// A thin bar: how far the task got, or a sweep while it cannot tell.
export function TaskBar({ task, label }) {
  const fraction = progressFraction(task);
  const pct = fraction === undefined ? undefined : Math.round(fraction * 100);
  return (
    <span className={`taskBar${pct === undefined ? " indeterminate" : ""}`} role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span style={pct === undefined ? undefined : { width: `${pct}%` }} />
    </span>
  );
}

// A job's progress as a dialog shows it: the bar, what it is doing, how
// long it has run. A row of this tab's (a folder upload) says what its
// own line says.
export function TaskProgress({ task, label }) {
  const now = useNow(task?.state === "running");
  if (!task) return null;
  const when = task.local ? (task.state === "running" ? fmtElapsed(elapsed(task, now)) : "") : taskTime(task, now);
  const text = task.state === "queued" ? t("Waiting for its turn…") : task.local ? task.info : progressText(task);
  return (
    <div className="taskProgress" role="status">
      <div className="taskProgressLine">
        <strong>{text}</strong>
        {when ? <span>{when}</span> : null}
      </div>
      <TaskBar task={task} label={label} />
    </div>
  );
}

// A job's progress beside what it works on (a Settings row: a workspace's
// snapshot, a workspace or an account being deleted): its title over the
// progress block, and Stop while it can still stop.
export function TaskBlock({ task, tasks }) {
  const title = taskTitle(task);
  return (
    <div className="taskBlock">
      <div className="taskBlockHead">
        <span>{title}</span>
        {task.stoppable ? (
          <button type="button" className="uiBtn sm" aria-label={t("Stop {name}", { name: title })}
            onClick={() => tasks.cancel(task).catch(() => {})}>{t("Stop")}</button>
        ) : null}
      </div>
      <TaskProgress task={task} label={title} />
    </div>
  );
}
