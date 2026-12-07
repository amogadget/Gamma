import { fmtMoment, t } from "../shared/i18n/i18n.js";
// How the account-scoped settings' sync reads in the Settings dialog: the
// section tag (Section's `scope` + `prefs`) and the Account pane's Gamma
// Cloud row. Pure, so node can test it (tests/syncState.test.mjs).
//
// `local` is useProfileSync's answer (app/prefs.js): {state, error} with
// state "signed-out" | "loading" | "loaded" | "pending" | "pushing" |
// "failed", plus Sets of preference names — `pending`, `inflight`, `failed`,
// `awaitingCloud`. `cloud` is GET /api/auth/cloud/sync-status — {profile:
// {state, at, error}, identity: {linked, username}} — or null until it has
// answered; it is account-wide, so it only colours the sections holding a
// name that is still on its way to the cloud.

// An error message as a sentence, so the next one can follow it.
const sentence = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);

// The server's last push of the profile to Gamma Cloud failed (a pending
// push that carries an error is being retried after one).
const cloudFailed = (profile) => profile.state === "error" || (profile.state === "pending" && !!profile.error);

// "Synced with Gamma Cloud at 14:37", or without the time when `at` is unknown.
const syncedLine = (at, clock) => {
  const when = clock(at);
  return when ? t("Synced with Gamma Cloud at {when}", { when }) : t("Synced with Gamma Cloud");
};

// The word a tag shows beside its icon: where the section's settings live
// ("browser", "account"), or what is happening to them.
const WORDS = {
  browser: () => t("browser"), account: () => t("account"), saved: () => t("account"), synced: () => t("account"),
  syncing: () => t("saving"), choose: () => t("not synced"),
};
const tag = (state, icon, title, extra = {}) => ({
  state, icon, title, label: WORDS[state]?.() || "", tone: "", spin: false, ...extra,
});
// An account section at rest says where its settings live, as a browser
// section does: "account", with a person while they are saved on this
// server (before the first answer too), a cloud once synced with Gamma
// Cloud, so every section of preferences says whose they are.
const atRest = (state, title) => tag(state, state === "synced" ? "cloud" : "account", title);

// The tag of a section in scope "browser" — and of an account section for
// the signed out, the guest account and share views.
export const BROWSER_TAG = tag("browser", "monitor", t("Kept in this browser only."));

// A save under way: the tag spins and says so.
const saving = () => tag("syncing", "refresh", t("Saving these settings to your account."), { spin: true });

// A save shown spinning a little longer than it took (SettingsKit's
// ScopeTag holds the spinner at least 700 ms): the tag it reads meanwhile.
export const spinningTag = (read) => ({ ...read, ...saving() });

// The tag of an account section holding the preferences `names`:
// {state, icon, label, title, tone, spin}; `icon` names a glyph (monitor,
// account, cloud, refresh, alert), `label` is the word shown beside it
// ("account" at rest: account, saved, synced).
// - one of `names` settling or on its way to this server → syncing;
// - one of them failed to save here → not synced;
// - the server's first sync with Gamma Cloud waits for the person's choice
//   (two different copies) → saved here, not synced;
// - one of them pushed since Gamma Cloud last said synced and the cloud
//   reports an error → not synced;
// - else synced with Gamma Cloud when the account is linked, saved here
//   when not. The server's acceptance is the commit: it delivers the change
//   to the cloud on its own schedule (coalesced, retried), so the tag never
//   waits on that hop — only a failure of it is shown.
export function profileSyncState(local, cloud, names = []) {
  const at = local?.state || "loading";
  if (at === "signed-out") return BROWSER_TAG;
  const holds = (set) => !!set && names.some((name) => set.has(name));
  if (holds(local?.pending) || holds(local?.inflight)) return saving();
  if (holds(local?.failed)) {
    return tag("error", "alert",
      t("Not saved on this server: {answer} Tried again with your next change.", { answer: sentence(local?.error || t("the server did not answer")) }),
      { tone: "error", label: t("not saved") });
  }
  if (at === "loading" || !cloud) return atRest("account", t("Saved to your account."));
  const profile = cloud.profile || {};
  const linked = Boolean(cloud.identity?.linked);
  if (!linked || profile.state === "off" || !profile.state) return atRest("saved", t("Saved to your account on this server."));
  if (profile.state === "choose") {
    return tag("choose", "alert",
      t("Saved on this server. Not synced with Gamma Cloud until you choose which settings to keep, in Account & sync."));
  }
  if (holds(local?.awaitingCloud) && cloudFailed(profile)) {
    return tag("error", "alert",
      t("Saved on this server, not synced with Gamma Cloud: {error} Tried again at the next check.", { error: sentence(profile.error || t("unknown error")) }),
      { tone: "error", label: t("not synced") });
  }
  return atRest("synced", syncedLine(profile.at, fmtMoment));
}

// The Account pane's Settings sync row hint when an identity is linked:
// "Synced with Gamma Cloud at 14:37", "Not synced: <error>", "Syncing…",
// or "" when there is nothing to say (the row says "choose" itself).
export function cloudSyncHint(cloud, clock = fmtMoment) {
  const profile = cloud?.profile;
  if (!cloud?.identity?.linked || !profile) return "";
  if (profile.state === "synced") return syncedLine(profile.at, clock);
  if (cloudFailed(profile)) return t("Not synced: {error}", { error: profile.error || t("unknown error") });
  if (profile.state === "pending") return t("Syncing…");
  if (profile.state === "off") return t("Not synced: sign in with Gamma Cloud again");
  return "";
}
