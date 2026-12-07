// Settings → Workspaces' one list (docs/dev/settings.md "Settings
// primitives"): every workspace the account can open, and for an admin
// every shared one. Chips by kind with their counts (All · Personal ·
// Shared · Synced; a kind with none is left out, and the chips are left out
// while there is one kind) head it; past eight rows a search and a sort
// (Name, Size) join them, the box is bounded and its foot counts what the
// chips do not say (what a search leaves of the kind shown; with no chips,
// how many). A list of eight or fewer has no head beyond the chips and grows
// with its rows. The open workspace comes first. The rows are the caller's
// (`renderRow`), the order and the filter workspaceList.js's, and what
// shows (`view`: {kind, query, sort}) is the caller's too, so a Manage page
// and back keeps it (`onView(patch)`). A jump to `label` (useSettingsNav's
// go) hands its intent to `onIntent`: the list mounts once its rows are
// read, so the intent finds them.
import React from "react";
import { MenuSelect } from "../shared/ui/Menus";
import { ArrowUpDownIcon, FoldersIcon, SearchIcon } from "../shared/ui/Icons";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { Empty, Segmented } from "./SettingsKit";
import { FilterField, ScrollBox } from "./ScrollBox.jsx";
import { useJumpIntent } from "./settingsNav.js";
import { WORKSPACE_KINDS, kindCounts, listedWorkspaces } from "./workspaceList.js";
import "./workspaceList.css";

const KIND_WORDS = { all: T("All"), personal: T("Personal"), shared: T("Shared"), synced: T("Synced") };
const SORT_OPTIONS = [["name", T("Name")], ["size", T("Size")]];
// More rows than this, and the list offers its search and sort, and is bounded.
const SEARCH_AT = 8;

export function WorkspaceList({ label, items, renderRow, view, onView, onIntent }) {
  const { kind, query, sort } = view;
  useJumpIntent(label, (intent) => onIntent?.(intent));
  const counts = kindCounts(items);
  const kinds = WORKSPACE_KINDS.filter((k) => counts[k]);
  // a kind emptied meanwhile (its last link removed) shows every one again
  const shownKind = kind === "all" || counts[kind] ? kind : "all";
  const shown = listedWorkspaces(items, { kind: shownKind, query, sort });
  const long = items.length > SEARCH_AT;
  const searching = long || !!query;
  // The foot counts what the chips do not say: what a search leaves of the
  // kind shown ("3 of 5"), or, with no chips, how many there are.
  const kindTotal = shownKind === "all" ? items.length : counts[shownKind];
  const counted = long && (shown.length < kindTotal || kinds.length <= 1);
  const head = kinds.length > 1 || searching ? <>
    {kinds.length > 1 ? (
      <Segmented value={shownKind} onChange={(next) => onView({ kind: next })}
        options={["all", ...kinds].map((k) => [k, KIND_WORDS[k], null, null, counts[k]])} />
    ) : null}
    {searching ? (
      <span className="listTools">
        <FilterField value={query} onChange={(next) => onView({ query: next })} label={t("Filter workspaces")} placeholder={t("Filter workspaces…")} />
        <MenuSelect label={t("Sort workspaces")} value={sort} onChange={(next) => onView({ sort: next })} options={SORT_OPTIONS}
          display={<><ArrowUpDownIcon size={14} />{t(SORT_OPTIONS.find(([v]) => v === sort)[1])}</>} />
      </span>
    ) : null}
  </> : null;
  return (
    <ScrollBox className="wsList" label={label} head={head} maxHeight={long ? undefined : "none"} rows={shown.length}
      count={counted ? { shown: shown.length, total: kindTotal, label: tn("{n} workspace", "{n} workspaces", kindTotal) } : undefined}>
      {shown.length ? shown.map(renderRow) : query ? (
        <Empty icon={SearchIcon}>{t("Nothing matches “{query}”.", { query: query.trim() })}</Empty>
      ) : <Empty icon={FoldersIcon}>{t("No workspaces yet.")}</Empty>}
    </ScrollBox>
  );
}
