import test from "node:test";
import assert from "node:assert/strict";
import { BROWSER_TAG, cloudSyncHint, profileSyncState, spinningTag } from "../src/settings/syncState.js";
import { fmtMoment } from "../src/shared/i18n/i18n.js";

const clock = (at) => (at ? `T(${at})` : "");
const cloud = (profile, linked = true) => ({ profile: { at: "", error: "", ...profile }, identity: linked ? { linked: true, username: "ann" } : { linked: false } });
// useProfileSync's answer: a state plus Sets of preference names
const local = (state, sets = {}, error = "") => ({
  state, error,
  ...Object.fromEntries(["pending", "inflight", "failed", "awaitingCloud"].map((k) => [k, new Set(sets[k] || [])])),
});
const NOTES = ["enterNewBlock"];
const THEME = ["theme"];
const read = (tag) => [tag.state, tag.label, tag.icon];

test("signed out, guests and share views: the browser tag, a monitor and one word", () => {
  const tag = profileSyncState({ state: "signed-out" }, null, NOTES);
  assert.equal(tag, BROWSER_TAG);
  assert.deepEqual(read(tag), ["browser", "browser", "monitor"]);
  assert.equal(tag.title, "Kept in this browser only.");
});

// At rest an account section says where its settings live, as a browser
// section does: the word "account", a person (a cloud once synced), a sentence.
const restOf = (tag) => [...read(tag), tag.title, tag.tone, tag.spin];

test("before the first load or the server's answer: saved to the account", () => {
  for (const [l, remote] of [[undefined, null], [local("loading"), null], [local("loaded"), null]]) {
    assert.deepEqual(restOf(profileSyncState(l, remote, THEME)), ["account", "account", "account", "Saved to your account.", "", false]);
  }
});

test("unlinked, or linked with the grant gone: saved to the account on this server", () => {
  const want = ["saved", "account", "account", "Saved to your account on this server.", "", false];
  assert.deepEqual(restOf(profileSyncState(local("loaded", { awaitingCloud: THEME }), cloud({ state: "off" }, false), THEME)), want);
  assert.deepEqual(restOf(profileSyncState(local("loaded"), cloud({ state: "off" }), THEME)), want);
});

test("synced with Gamma Cloud: the account's word with a cloud, and when", () => {
  const at = "2026-09-24T14:37:00.000000Z";
  const tag = profileSyncState(local("loaded"), cloud({ state: "synced", at }), THEME);
  assert.deepEqual(restOf(tag), ["synced", "account", "cloud", `Synced with Gamma Cloud at ${fmtMoment(at)}`, "", false]);
});

test("a change to one name spins only the sections holding it, and says so", () => {
  for (const sets of [{ pending: NOTES }, { inflight: NOTES }, { pending: NOTES, inflight: NOTES }]) {
    const l = local("pushing", sets);
    for (const remote of [null, cloud({ state: "synced", at: "x" }), cloud({ state: "off" }, false)]) {
      const notes = profileSyncState(l, remote, NOTES);
      assert.deepEqual([...read(notes), notes.spin], ["syncing", "saving", "refresh", true]);
      assert.notEqual(profileSyncState(l, remote, THEME).state, "syncing");
    }
  }
  // a section holding several names spins for any of them
  assert.equal(profileSyncState(local("pending", { pending: NOTES }), null, ["theme", "enterNewBlock"]).state, "syncing");
  // a section without names never spins
  assert.equal(profileSyncState(local("pending", { pending: NOTES }), null, []).state, "account");
});

test("a failed save here: not saved in red, only for the names that failed", () => {
  const l = local("failed", { failed: NOTES }, "Network error");
  const notes = profileSyncState(l, cloud({ state: "synced" }), NOTES);
  assert.deepEqual([...read(notes), notes.tone], ["error", "not saved", "alert", "error"]);
  assert.match(notes.title, /Network error\. Tried again with your next change\./);
  assert.equal(profileSyncState(l, cloud({ state: "synced" }), THEME).state, "synced");
  // a change made again is pending, which wins over the failure
  assert.equal(profileSyncState(local("pending", { failed: NOTES, pending: NOTES }), null, NOTES).state, "syncing");
});

test("the cloud's error applies only to names still on their way to it; its pending never spins", () => {
  const awaiting = local("loaded", { awaitingCloud: NOTES });
  const pending = cloud({ state: "pending" });
  // the server accepted the change and delivers it on its own: no spinner for that hop
  const notes = profileSyncState(awaiting, pending, NOTES);
  assert.deepEqual([notes.state, notes.spin], ["synced", false]);
  assert.equal(profileSyncState(awaiting, pending, THEME).state, "synced");

  const error = cloud({ state: "error", error: "cannot reach the account server" });
  const failed = profileSyncState(awaiting, error, NOTES);
  assert.deepEqual([failed.state, failed.label, failed.icon, failed.tone], ["error", "not synced", "alert", "error"]);
  assert.match(failed.title, /cannot reach the account server\. Tried again at the next check\./);
  assert.equal(profileSyncState(awaiting, error, THEME).state, "synced");
  // an error before any change this session is shown on no section
  assert.equal(profileSyncState(local("loaded"), error, NOTES).state, "synced");
  // a push that failed and waits for the next check reads as not synced, not as a spinner for an hour
  const waiting = profileSyncState(awaiting, cloud({ state: "pending", error: "offline." }), NOTES);
  assert.deepEqual([waiting.state, waiting.spin], ["error", false]);
  assert.match(waiting.title, /offline\. Tried/);
  // once the cloud has it, the hook clears the awaiting names and the section is synced
  assert.equal(profileSyncState(local("loaded"), cloud({ state: "synced", at: "x" }), NOTES).state, "synced");
});

test("a first sync waiting for the person's choice: saved here, not synced, on every section", () => {
  const tag = profileSyncState(local("loaded"), cloud({ state: "choose" }), THEME);
  assert.deepEqual([...read(tag), tag.tone], ["choose", "not synced", "alert", ""]);
  assert.match(tag.title, /until you choose which settings to keep/);
  // a change still settling here spins first
  assert.equal(profileSyncState(local("pending", { pending: THEME }), cloud({ state: "choose" }), THEME).state, "syncing");
});

test("a save held spinning past its end reads as saving, with what it does", () => {
  const saved = profileSyncState(local("loaded"), cloud({ state: "off" }, false), THEME);
  const held = spinningTag(saved);
  assert.deepEqual([...read(held), held.spin], ["syncing", "saving", "refresh", true]);
  assert.equal(held.title, "Saving these settings to your account.");
});

test("the Account pane's Settings sync row hint", () => {
  assert.equal(cloudSyncHint(null, clock), "");
  assert.equal(cloudSyncHint(cloud({ state: "off" }, false), clock), "");
  assert.equal(cloudSyncHint(cloud({ state: "synced", at: "x" }), clock), "Synced with Gamma Cloud at T(x)");
  assert.equal(cloudSyncHint(cloud({ state: "synced" }), clock), "Synced with Gamma Cloud");
  assert.equal(cloudSyncHint(cloud({ state: "error", error: "boom" }), clock), "Not synced: boom");
  assert.equal(cloudSyncHint(cloud({ state: "pending", error: "boom" }), clock), "Not synced: boom");
  assert.equal(cloudSyncHint(cloud({ state: "pending" }), clock), "Syncing…");
  assert.equal(cloudSyncHint(cloud({ state: "choose" }), clock), "");
});

test("fmtMoment: the time today, the date as well on another day, nothing for no time", () => {
  const now = new Date(2026, 8, 24, 16, 0);
  const today = fmtMoment(new Date(2026, 8, 24, 14, 37).toISOString(), now);
  assert.match(today, /^\D*14\D37|2:37/);
  assert.ok(!today.includes(","));
  assert.ok(fmtMoment(new Date(2026, 8, 3, 14, 37).toISOString(), now).includes(","));
  assert.equal(fmtMoment("", now), "");
  assert.equal(fmtMoment("not a time", now), "");
});
