// Settings → Account & sync (pane id `account`), the pane Settings opens on:
// a profile page. Its head is the person, a card of one media row — the
// rail card's initial avatar, the name with its admin or guest tag and one
// line on how the account signs in (a guest's says when it is deleted); an
// admin gets a way to their account in Users instead of an editor here.
// Then:
// - Storage: the account's own storage, its personal workspaces together
//   (GET /api/workspaces/mine `account`, the number the quota bounds and the
//   rail card shows), split by workspace (StorageBreakdown); a workspace
//   leads to its Manage page in Workspaces. The one storage view of the
//   dialog: /api/quota answers for the open workspace's billing, which a
//   shared workspace's own quota makes another number.
// - Gamma Cloud (not for the guest): the link to a Gamma Cloud account and,
//   once linked, the settings sync (SettingsCloudSignIn.jsx).
// - Publishing (SettingsMirrors.jsx PublishingSection): the pages published
//   to Gamma Cloud, shown once the account is linked or something is
//   published, since publishing needs the link.
// The Zotero connection is the Zotero links' and sits with them in
// Workspaces › Zotero; clones and Zotero links are listed there too.
import React from "react";
import { fmtBytes } from "../shared/lib/utils";
import { Empty, FormNotice, Section } from "./SettingsKit";
import { PaneHead } from "./SettingsPaneKit";
import { CloudIdentityRow } from "./SettingsCloudSignIn";
import { PublishingSection, useMirrors } from "./SettingsMirrors";
import { isPublication } from "../collaboration/MirrorPopover";
import { useSettingsRead } from "./settingsReads.js";
import { useSettingsNav } from "./settingsNav.js";
import { guestExpiryLabel } from "../auth/guestExpiry";
import { ChevronRightIcon, HardDriveIcon, UserIcon } from "../shared/ui/Icons";
import { fmtDate, t, tn } from "../shared/i18n/i18n.js";
import "./account.css";

// `value` is App's `users` (every signed-in account, the guest too);
// `workspace` the workspace panes' value, given only to an account that is
// no guest (a guest publishes nothing, docs/dev/guests.md).
export function AccountSettings({ value, workspace }) {
  const { me, isAdmin, isGuest, guestExpiresAt, setStatus, confirm } = value;
  const cloud = useSettingsRead(isGuest ? null : "/auth/cloud/status");
  const linked = !!cloud.data?.identity;
  return (
    <>
      <PaneHead icon={UserIcon} title={t("Account & sync")} help="cloud-sync" />
      <ProfileHead me={me} isAdmin={isAdmin} isGuest={isGuest} guestExpiresAt={guestExpiresAt}
        cloud={isGuest ? null : cloud.data} />
      <StorageSection />
      {!isGuest && cloud.data ? (
        <Section title={t("Gamma Cloud")}>
          <CloudIdentityRow setStatus={setStatus} confirm={confirm} />
        </Section>
      ) : null}
      {workspace ? <Publishing workspace={workspace} linked={linked} /> : null}
    </>
  );
}

// Who is signed in, the way the rail's card shows them. An
// account linked to Gamma Cloud signs in either way, as that cloud
// account too; one that is not signs in with its password here (a cloud
// account made here without a password is always linked: Unlink is
// refused for it).
function ProfileHead({ me, isAdmin, isGuest, guestExpiresAt, cloud }) {
  const nav = useSettingsNav();
  const id = cloud?.identity;
  const line = isGuest ? guestExpiryLabel(guestExpiresAt)
    : !cloud ? ""
      : id ? t("Signs in here, or through Gamma Cloud as {name}", { name: id.username })
        : t("Signs in to {host} with a password", { host: window.location.host });
  const when = isGuest && guestExpiresAt
    ? t("Deleted at {time}", { time: fmtDate(guestExpiresAt, { dateStyle: "medium", timeStyle: "short" }) }) : undefined;
  return (
    <div className="acctProfile">
      <span className="acctAvatar" aria-hidden="true">{isGuest ? <UserIcon size={16} /> : (me || "?").slice(0, 1).toUpperCase()}</span>
      <span className="acctProfileText">
        <span className="acctName">
          <span className="acctNameText">{me}</span>
          {isAdmin ? <span className="uiTag admin">{t("admin")}</span> : null}
          {isGuest ? <span className="uiTag">{t("guest")}</span> : null}
        </span>
        {/* a line kept while the sign-in is read, so the head does not grow under the pointer */}
        <span className="settingDesc acctLine" title={when}>{line || " "}</span>
      </span>
      {isAdmin && nav?.has("users") ? (
        <button type="button" className="uiBtn sm ghost acctManage" onClick={() => nav.go("users", t("Accounts"), { query: me })}
          title={t("Your account among the others: rename, password, storage")}>
          {t("Manage in Users")}<ChevronRightIcon size={14} />
        </button>
      ) : null}
    </div>
  );
}

// The account's storage (GET /api/workspaces/mine: `account` its quota and
// the usage of its personal workspaces together, `workspaces` each with its
// own usage). The personal ones the account owns make the breakdown; a
// shared workspace counts against a quota of its own, which the note says.
function StorageSection() {
  const nav = useSettingsNav();
  const { data, error, reload } = useSettingsRead("/workspaces/mine");
  if (!data) {
    return (
      <Section title={t("Storage")}>
        {error ? (
          <FormNotice>
            {t("Storage unavailable: {error}", { error })}{" "}
            <button type="button" className="uiBtn sm" onClick={() => reload().catch(() => {})}>{t("Try again")}</button>
          </FormNotice>
        ) : <Empty icon={HardDriveIcon} loading>{t("Loading…")}</Empty>}
      </Section>
    );
  }
  const all = data.workspaces || [];
  // a workspace leads to the Workspaces list and its Manage page there
  // (`manage`; the list knows the workspace's kind: a clone or a Zotero
  // link is listed as synced)
  const manage = nav?.has("workspaces") ? (id) => () => nav.go("workspaces", t("Your workspaces"), { manage: id }) : null;
  const parts = all.filter((w) => w.personal && w.role === "owner")
    .sort((a, b) => (b.used_bytes || 0) - (a.used_bytes || 0) || a.name.localeCompare(b.name))
    .map((w) => ({ key: w.id, label: w.name, bytes: w.used_bytes || 0, onOpen: manage?.(w.id) }));
  const shared = all.filter((w) => !w.personal).length;
  return (
    <Section title={t("Storage")}>
      <StorageBreakdown usedBytes={data.account?.used_bytes || 0} quotaMb={data.account?.quota_mb} parts={parts}
        note={shared ? tn("{n} shared workspace counts against a quota of its own.",
          "{n} shared workspaces count against quotas of their own.", shared) : ""} />
    </Section>
  );
}

// The slices the bar draws one by one; past them the rest are one "N more".
const SLICES = 5;

// Storage split by what holds it: a bar, then a legend of the parts,
// largest first, each a button where it leads somewhere (`onOpen`). With
// a quota the bar is a meter, a slice per part over the quota's whole
// (QuotaMeter's warn and full thresholds); with none it is drawn only
// where it splits something, two parts or more over what is used, since
// one part over its own size would read as a full meter. A swatch keys a
// part to its slice, so it is drawn only beside the bar and only for a
// part that has a slice: a list of squares with nothing to key would read
// as checkboxes. `parts`: [{key, label, bytes, onOpen}].
function StorageBreakdown({ usedBytes, quotaMb, parts, note }) {
  const quotaBytes = (quotaMb || 0) * 1024 * 1024;
  const pct = quotaBytes ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
  const state = pct >= 95 ? "full" : pct >= 80 ? "warn" : "";
  const named = parts.length > SLICES + 1 ? parts.slice(0, SLICES) : parts;
  const rest = parts.slice(named.length);
  const restBytes = rest.reduce((sum, part) => sum + part.bytes, 0);
  const slices = [
    ...named.map((part, i) => ({ ...part, tone: part.bytes > 0 ? String(i) : "empty" })),
    ...(rest.length ? [{ key: "rest", tone: restBytes > 0 ? "rest" : "empty", label: tn("{n} more", "{n} more", rest.length),
      bytes: restBytes }] : []),
  ];
  const filled = slices.filter((s) => s.bytes > 0);
  const bar = quotaBytes > 0 || filled.length > 1;
  const whole = quotaBytes || usedBytes || 1;
  const headline = quotaBytes ? t("{used} of {quota}", { used: fmtBytes(usedBytes), quota: fmtBytes(quotaBytes) })
    : t("{used} used", { used: fmtBytes(usedBytes) });
  return (
    <div className={["storageBreakdown", state, bar ? "" : "noBar"].filter(Boolean).join(" ")}>
      <div className="storageHead">
        <span className="storageUsed">{headline}</span>
        <span className="storagePct">{quotaBytes ? t("{pct}% used", { pct: Math.round(pct) }) : t("Unlimited")}</span>
      </div>
      {bar ? (
        <div className="storageBar" role="img" aria-label={[headline, ...filled.map((s) => `${s.label} ${fmtBytes(s.bytes)}`)].join(" · ")}>
          {filled.map((s) => (
            <span key={s.key} className="storageSeg" data-tone={s.tone} style={{ width: `${(s.bytes / whole) * 100}%` }}
              title={`${s.label} · ${fmtBytes(s.bytes)}`} />
          ))}
        </div>
      ) : null}
      {slices.length ? (
        <ul className="storageLegend">
          {slices.map((s) => {
            // beside the bar every row keeps the swatch's column (an empty
            // part's stays blank), so the names line up
            const body = <>
              {bar ? <i className="storageSwatch" data-tone={s.tone} aria-hidden="true" /> : null}
              <span className="storageName">{s.label}</span>
              <span className="storageSize">{s.bytes ? fmtBytes(s.bytes) : t("Empty")}</span>
            </>;
            return (
              <li key={s.key}>
                {s.onOpen ? (
                  <button type="button" className="storageItem" onClick={s.onOpen} title={t("Manage {name}", { name: s.label })}>
                    {body}<ChevronRightIcon size={14} className="storageGo" aria-hidden="true" />
                  </button>
                ) : <span className="storageItem">{body}</span>}
              </li>
            );
          })}
        </ul>
      ) : null}
      {note ? <p className="settingDesc storageNote">{note}</p> : null}
    </div>
  );
}

// Publishing needs the Gamma Cloud link: the section shows once the
// account is linked, or while something it published is still out there.
function Publishing({ workspace, linked }) {
  const { workspace: open, setStatus, confirm, closeSettings } = workspace;
  const [mirrors, refreshMirrors] = useMirrors();
  const published = (mirrors || []).some((m) => isPublication(m) && (m.page_filter || []).length);
  if (!linked && !published) return null;
  return (
    <PublishingSection mirrors={mirrors} refresh={refreshMirrors} currentId={open?.id}
      closeSettings={closeSettings} confirm={confirm} setStatus={setStatus} />
  );
}
