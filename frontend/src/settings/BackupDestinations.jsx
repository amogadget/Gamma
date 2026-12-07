// Settings → Backups › Backup destinations (admins only): every place off
// this server that backup tasks can copy their snapshots to
// (backupStores.js STORES): Google Drive and OneDrive (BackupCloud.jsx,
// signed in to) and an S3-compatible bucket (BackupBucket.jsx). A store set
// up has a row of its own saying where it is and what it holds ("someone@
// gmail.com › Gamma backups · 12 copies · 4 workspaces · 1.2 GB"), with
// Test and Edit…, and the reason under it when its copies could not be
// read; the stores not set up are buttons on one row that sets them up
// (Keep copies off this server, then Add a destination), and one this
// build cannot use is said there rather than given a dead row. A task then
// picks among those set up (BackupTasks.jsx, "Copy off this server"), and
// Saved snapshots shows what they hold (SnapshotBrowser.jsx). `useStores`
// is the pane's view of them all: where each is and what each holds.
// docs/dev/settings.md.
import React from "react";
import { Row, Section } from "./SettingsKit";
import { CloudRow, cloudIdle } from "./BackupCloud";
import { BUCKET_IDLE, BucketRow } from "./BackupBucket";
import { STORE, STORES, copiesOf, mergeCopies } from "./backupStores.js";
import { useSettingsReads } from "./settingsReads.js";
import { ArchiveIcon, CloudIcon, CloudUploadIcon } from "../shared/ui/Icons";
import { t } from "../shared/i18n/i18n.js";

const NONE = { data: null, error: "" };

// Each store's glyph: its row's, its button's and the mark on a snapshot
// it holds a copy of (SnapshotBrowser.jsx).
export const STORE_ICON = { drive: CloudIcon, onedrive: CloudIcon, bucket: ArchiveIcon };

// Every store as the pane needs it (admins; for anyone else nothing is
// read and every store is ""): `at`, where each puts its copies ("" while
// it is not set up, backupStores.js `where`); `held`, each one's listing
// read ({data: {groups}, error}); `groups`, the copies of all, by
// workspace (mergeCopies); `reload`, the listings read again (after a run,
// a restore, a delete). The rows read the same paths, so a store set up
// there is listed here at once.
export function useStores(isAdmin) {
  const reads = useSettingsReads();
  React.useEffect(() => {
    if (isAdmin) for (const store of STORES) reads.read(STORE[store].read).catch(() => {});
  }, [reads, isAdmin]);
  const at = Object.fromEntries(STORES.map((store) => [store, isAdmin ? STORE[store].where(reads.get(STORE[store].read).data) : ""]));
  const places = STORES.map((store) => at[store]).join("\n");
  React.useEffect(() => {
    for (const store of STORES) if (at[store]) reads.read(copiesOf(store)).catch(() => {});
  }, [reads, places]); // eslint-disable-line react-hooks/exhaustive-deps
  const held = Object.fromEntries(STORES.map((store) => {
    const entry = at[store] ? reads.get(copiesOf(store)) : NONE;
    return [store, { data: entry.data ?? null, error: entry.error }];
  }));
  const lists = STORES.map((store) => (at[store] ? held[store].data?.groups : null));
  const groups = React.useMemo(() => mergeCopies(Object.fromEntries(STORES.map((store, i) => [store, lists[i]]))),
    lists); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = React.useCallback(() => {
    for (const store of STORES) if (at[store]) reads.read(copiesOf(store), { force: true }).catch(() => {});
  }, [reads, places]); // eslint-disable-line react-hooks/exhaustive-deps
  return { at, held, groups, reload };
}

const ROWS = { drive: CloudRow, onedrive: CloudRow, bucket: BucketRow };
const IDLE = { drive: () => cloudIdle("drive"), onedrive: () => cloudIdle("onedrive"), bucket: () => BUCKET_IDLE() };

// `held` and `onReload`: useStores', what each store holds and the
// listings read again.
export function BackupDestinations({ setStatus, confirm, held, onReload }) {
  const reads = useSettingsReads();
  // The store whose setup the row of buttons opened: its own row (mounted
  // all along, so the dialog stays open as the store becomes set up) opens it.
  const [asked, setAsked] = React.useState("");
  const read = (store) => reads.get(STORE[store].read);
  // A store has a row of its own once set up, or when its state could not
  // be read (with Try again); else, if this build can set it up, a button.
  const own = (store) => (read(store).data ? STORE[store].setUp(read(store).data) : !!read(store).error);
  const unusable = STORES.filter((store) => read(store).data && !own(store) && !STORE[store].usable(read(store).data));
  const offered = STORES.filter((store) => !own(store) && !unusable.includes(store));
  const anyOwn = STORES.some(own);
  // A store this build cannot set up is named where it says so, the name
  // carrying the store's data-setting: the search's Google Drive lands there.
  const named = (store) => <span data-setting={STORE[store].title()}>{STORE[store].title()}</span>;
  const lacking = unusable.length > 1
    ? t("{first} and {second} need this build's sign-in app", { first: named(unusable[0]), second: named(unusable[1]) })
    : unusable.length ? t("{store} needs this build's sign-in app", { store: named(unusable[0]) }) : "";
  const hint = anyOwn ? lacking : lacking ? <>{t("A cloud account or an S3-compatible bucket")}{" · "}{lacking}</>
    : t("A cloud account or an S3-compatible bucket");
  return (
    <Section title={t("Backup destinations")} tag={<span className="uiTag admin">{t("admin")}</span>}>
      {STORES.map((store) => {
        const StoreRow = ROWS[store];
        return <StoreRow key={store} store={store} shown={own(store)} asked={asked === store} onAsked={() => setAsked("")}
          held={held[store]} onReload={onReload} setStatus={setStatus} confirm={confirm} />;
      })}
      {offered.length ? (
        <Row icon={CloudUploadIcon} label={anyOwn ? t("Add a destination") : t("Keep copies off this server")} hint={hint || null}
          title={t("Places off this server that backup tasks can copy their snapshots to. Set up one or more, then choose them in a task.")}>
          <span className="setRowControls">
            {offered.map((store) => {
              const Icon = STORE_ICON[store];
              return (
                <button key={store} type="button" className="uiBtn sm" data-setting={STORE[store].title()}
                  disabled={!read(store).data} title={read(store).data ? IDLE[store]() : t("Loading…")} onClick={() => setAsked(store)}>
                  <Icon size={14} />{STORE[store].title()}
                </button>
              );
            })}
          </span>
        </Row>
      ) : lacking ? <p className="settingsPaneHint">{lacking}</p> : null}
    </Section>
  );
}
