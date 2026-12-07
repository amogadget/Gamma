// Settings → Backups › Backup destinations › Bucket (admins only): an
// S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, …) that backup tasks
// copy their snapshots to (BackupTasks.jsx, "Copy off this server"). The
// bucket has no schedule of its own: it holds what the tasks send it, and
// Saved snapshots shows what it holds (SnapshotBrowser.jsx). Once saved its
// row says where it is and what it holds, with Test and Edit…, which opens
// the editor dialog; before that the button on the row that adds
// destinations opens it (BackupDestinations.jsx). GET/PUT /api/admin/offsite (the
// secret is write-only: `secret_set` says one is stored, and a PUT without
// `secret_key` keeps it), POST /api/admin/offsite/test with the unsaved
// fields (none: the settings in force). When the server's environment sets the bucket (GAMMA_S3_BUCKET,
// `from_env`), the summary is read-only, its Test tries the environment's
// bucket, and the environment's own rounds (whole databases and files,
// gamma/offsite.py) show their status with Copy now (POST
// /api/admin/offsite/run). The prefix's Browse… chooses it among the
// bucket's folders (explorer/FolderBrowser.jsx), listed with the dialog's
// settings, saved or not (POST /api/admin/offsite/browse).
// docs/dev/settings.md.
import React from "react";
import { API, apiJson, jsonInit } from "../shared/lib/utils";
import { FormNotice, PasswordInput, Row } from "./SettingsKit";
import { DialogButtons, Field, SubDialog } from "./DialogKit";
import { TestResult } from "./SettingsPaneKit";
import { FolderBrowserDialog } from "../explorer/FolderBrowser.jsx";
import { fmtWhen } from "./snapshotTimeline.js";
import { useSettingsRead } from "./settingsReads.js";
import { offsiteProgressText } from "./offsiteRound.js";
import { STORE, bucketWhere, holdingsText, storeText } from "./backupStores.js";
import { ArchiveIcon, CloudIcon, RefreshIcon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { t, tn } from "../shared/i18n/i18n.js";

const BUCKET_READ = STORE.bucket.read;
const ENDPOINT = `${API}${BUCKET_READ}`;
// What a bucket is, before one is set up (its button's title).
export const BUCKET_IDLE = () => t("AWS S3, Cloudflare R2, MinIO or another S3-compatible store");

// The dialog's copy of the saved settings. The secret starts empty: empty
// keeps the stored one.
const fromSaved = (s) => ({
  bucket: s.bucket || "", endpoint: s.endpoint || "", region: s.region || "",
  access_key: s.access_key || "", secret_key: "", prefix: s.prefix || "",
});

// What a save and a test send: the fields, the secret only when typed.
function payload(draft) {
  const { secret_key: secret, ...rest } = draft;
  const out = {};
  for (const key of ["bucket", "endpoint", "region", "access_key", "prefix"]) out[key] = rest[key].trim();
  if (secret) out.secret_key = secret;
  return out;
}

// The prefix as the server keeps it: no / at either end.
const prefixPath = (prefix) => prefix.trim().replace(/^\/+|\/+$/g, "");

// The bucket as the folder browser reads it, from its top, with the
// dialog's settings (`fields`, payload's): its prefix left out, which is
// what the browser chooses.
function bucketSource({ prefix: _prefix, ...fields }) {
  return { name: fields.bucket, icon: CloudIcon, list: (path) => apiJson(`${ENDPOINT}/browse`, jsonInit("POST", { ...fields, path })) };
}

// One listing of the bucket: `body` the unsaved fields, null the settings in
// force (saved, or the environment's). Never throws: {ok, message}.
async function tryBucket(body) {
  try {
    const value = await apiJson(`${ENDPOINT}/test`, jsonInit("POST", body));
    return { ok: !!value.ok, message: value.message || (value.ok ? t("Connected") : t("Could not connect")) };
  } catch (err) { return { ok: false, message: err.message }; }
}

// The environment's rounds: how often, how many copies are kept, the round
// running and how far it is, how the last round went, and when the next
// one is due.
function roundHint(status) {
  const every = status.interval_s % 3600 === 0 ? t("every {n} h", { n: status.interval_s / 3600 })
    : t("every {n} min", { n: Math.round(status.interval_s / 60) });
  const parts = [every, t("{n} kept", { n: status.keep })];
  if (status.running) parts.push(...[t("copying now…"), offsiteProgressText(status.progress)].filter(Boolean));
  if (status.last_round_at) {
    parts.push(t("last round {time}", { time: fmtWhen(status.last_round_at) }),
      tn("{n} database", "{n} databases", status.copied || 0),
      tn("{n} upload", "{n} uploads", status.uploads_copied || 0),
      t("{n} failed", { n: status.failed || 0 }));
  } else if (!status.running) parts.push(t("no round yet"));
  if (status.next_round_at && !status.running) parts.push(t("next round {time}", { time: fmtWhen(status.next_round_at) }));
  return parts.join(" · ");
}

function BucketDialog({ settings, onClose, onSaved }) {
  const first = !settings.bucket;
  const [draft, setDraft] = React.useState(() => fromSaved(settings));
  const [test, setTest] = React.useState(null); // {busy} | {ok, message}
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [browsing, setBrowsing] = React.useState(null); // the folder browser's source while it is open
  // A test result is about the values it tested.
  const set = (key) => (value) => { setDraft((d) => ({ ...d, [key]: value })); setTest(null); };
  const text = (key, label) => ({
    "aria-label": label, value: draft[key], spellCheck: false, autoComplete: "off", name: `gamma-offsite-${key}`,
    onChange: (event) => set(key)(event.target.value),
  });

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      onSaved(await apiJson(ENDPOINT, jsonInit("PUT", payload(draft))));
    } catch (err) { setError(err.message); setBusy(false); }
  }
  async function runTest() {
    setTest({ busy: true });
    setTest(await tryBucket(payload(draft)));
  }

  return <>
    <SubDialog title={first ? t("Set up a bucket") : t("Edit the bucket")} onClose={onClose} draft={draft}>
      {/* noValidate: the server says what is wrong with an endpoint, in its words. */}
      <form className="settingsForm" noValidate onSubmit={save}>
        <Field label={t("Bucket")} hint={BUCKET_IDLE()}>
          <input className="aiKeyInput" placeholder="gamma-backups" {...text("bucket", t("Bucket"))} />
        </Field>
        <Field label={t("Endpoint")} hint={t("Empty for AWS S3")}>
          <input className="aiKeyInput" type="url" placeholder="https://<account>.r2.cloudflarestorage.com" {...text("endpoint", t("Endpoint"))} />
        </Field>
        <Field label={t("Region")} hint={t("auto for Cloudflare R2; the bucket's region on AWS")}>
          <input className="aiKeyInput" placeholder="auto" {...text("region", t("Region"))} />
        </Field>
        <Field label={t("Access key ID")} hint={t("A key pair that may read and write the bucket")}>
          <input className="aiKeyInput" {...text("access_key", t("Access key ID"))} />
        </Field>
        <Field label={t("Secret key")} hint={t("Stored on the server, never shown to the browser again.")}>
          <PasswordInput {...text("secret_key", t("Secret key"))} autoComplete="new-password"
            placeholder={settings.secret_set ? t("secret set — type to replace") : undefined} />
        </Field>
        <Field group label={t("Prefix")} hint={t("Put before every name, so the bucket can hold other things")}>
          <span className="setFieldWithButton">
            <input className="aiKeyInput" placeholder="gamma" {...text("prefix", t("Prefix"))} />
            <button type="button" className="uiBtn sm" disabled={!draft.bucket.trim()}
              title={t("Choose the prefix among the bucket's folders, reached with the settings above")}
              onClick={() => setBrowsing(bucketSource(payload(draft)))}>{t("Browse…")}</button>
          </span>
        </Field>
        <p className="settingsPaneHint">{t("The bucket has no schedule of its own: choose it under “Copy off this server” in a backup task to send it that task’s snapshots.")}</p>
        <div className="reportModalBtns settingsAlignStart">
          <button type="button" className="uiBtn sm" disabled={!!test?.busy}
            title={t("Reach the bucket with the settings above, saved or not")} onClick={runTest}>{t("Test connection")}</button>
          <TestResult test={test} />
        </div>
        {error ? <FormNotice>{error}</FormNotice> : null}
        <DialogButtons>
          <button type="button" className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button type="submit" className="uiBtn primary" disabled={busy}><MorphText>{busy ? t("Saving…") : t("Save")}</MorphText></button>
        </DialogButtons>
      </form>
    </SubDialog>
    {/* beside the dialog, not in it: a press in it is no press in this one */}
    {browsing ? (
      <FolderBrowserDialog title={t("Choose the prefix")} source={browsing} value={prefixPath(draft.prefix)}
        hint={t("Copies go under the folder you choose. A bucket makes a folder with the first copy saved in it.")}
        onChoose={(path) => { set("prefix")(path); setBrowsing(null); }} onClose={() => setBrowsing(null)} />
    ) : null}
  </>;
}

// The settings and the rounds' status are the Backups pane's read
// (settingsReads.js). While an environment's round runs it is read again
// every few seconds, else twice a minute. The row shows once the bucket is
// set up (`shown`); `asked` opens the editor from the row that adds
// destinations (then `onAsked`); `held` is what the bucket holds (its
// listing read), `onReload` reads it again.
export function BucketRow({ shown, asked, onAsked, held, onReload, setStatus }) {
  const [running, setRunning] = React.useState(false);
  const offsite = useSettingsRead(BUCKET_READ, { poll: running ? 3000 : 30000 });
  const saved = offsite.data; // GET's {settings, from_env, status}
  const round = saved?.status || null;
  if (!!round?.running !== running) setRunning(!!round?.running);
  const [editing, setEditing] = React.useState(false);
  const [test, setTest] = React.useState(null);   // the row's Test, of the settings in force
  const [ownError, setError] = React.useState("");
  const error = ownError || (!saved ? offsite.error : "");
  const [starting, setStarting] = React.useState(false);
  const setRound = (next) => offsite.set((value) => ({ ...value, status: next(value?.status) }));
  React.useEffect(() => {
    if (!asked) return;
    setEditing(true);
    onAsked();
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const settings = saved?.settings;
  const managed = !!saved?.from_env;
  async function copyNow() {
    setStarting(true); setError("");
    try {
      const value = await apiJson(`${ENDPOINT}/run`, jsonInit("POST"));
      if (value.started) { setRound((r) => ({ ...r, running: true })); setStatus?.(t("Copying to the bucket now.")); }
      else setError(value.message || t("No round started."));
    } catch (err) { setError(err.message); }
    finally { setStarting(false); }
  }
  async function testSaved() {
    setTest({ busy: true });
    setTest(await tryBucket(null));
  }

  // A failed read offers to read again; a refused Copy now says why.
  const errorLine = error ? (
    <FormNotice>
      {error}
      {!saved ? <>{" "}<button type="button" className="uiBtn sm" onClick={() => offsite.reload().catch(() => {})}>{t("Try again")}</button></> : null}
    </FormNotice>
  ) : null;
  // The row's hint: where the bucket is (for the environment's, and the
  // variable that sets it), then what it holds. Its Test answers beside the
  // button, as the dialog's does.
  const summaryHint = !saved ? null : [managed
    ? t("{where} · set by {name}", { where: bucketWhere(settings), name: "GAMMA_S3_BUCKET" })
    : bucketWhere(settings), holdingsText(held)].filter(Boolean).join(" · ");
  return <>
      {!saved ? (shown ? errorLine : null) : shown ? <>
        <Row icon={ArchiveIcon} label={STORE.bucket.title()} hint={summaryHint}
          title={managed ? t("Set by {name} in the server's environment", { name: "GAMMA_S3_BUCKET" }) : undefined}>
          <span className="setRowControls">
            <TestResult test={test} />
            <button className="uiBtn sm" disabled={!!test?.busy} onClick={testSaved}>{t("Test")}</button>
            {managed ? null : <button className="uiBtn sm" onClick={() => { setError(""); setEditing(true); }}>{t("Edit…")}</button>}
          </span>
        </Row>
        {held?.error ? (
          <FormNotice>
            {storeText.unreadable("bucket", held.error)}{" "}
            <button type="button" className="uiBtn sm" onClick={onReload}>{t("Try again")}</button>
          </FormNotice>
        ) : null}
        {managed && (round?.enabled || round?.last_round_at) ? <>
          <div className="setSubRows">
            <Row icon={RefreshIcon} label={t("Off-site rounds")} hint={roundHint(round)}
              title={t("Set by the server's environment: every database and uploaded file, copied each round.")}>
              <button className="uiBtn sm" disabled={running || starting || !round.enabled} onClick={copyNow}>
                <MorphText>{running ? t("Copying…") : t("Copy now")}</MorphText>
              </button>
            </Row>
          </div>
          {/* a note of the card's, on its S1 as every note in a card is */}
          {round.error ? <FormNotice>{round.error}</FormNotice> : null}
        </> : null}
        {errorLine}
      </> : null}
    {editing ? (
      <BucketDialog settings={settings} onClose={() => setEditing(false)}
        onSaved={(value) => { offsite.set(value); setEditing(false); setTest(null); setStatus?.(t("Bucket saved.")); }} />
    ) : null}
  </>;
}
