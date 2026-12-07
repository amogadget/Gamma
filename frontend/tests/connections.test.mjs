// A connection of Settings → AI → Integrations as its row says it
// (src/settings/connections.js): its group, name, logo, one status line,
// what it may do as chips and the one sentence that says them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionAccess, connectionKind, connectionMark, connectionName, connectionStatus, connectionsDigest, groupConnections } from "../src/settings/connections.js";

const NOW = Date.UTC(2026, 10, 27, 12);
const DAY = 86400000;
const names = new Map([["lab", "Lab"], ["own", "Notes"], ["far", "Far"]]);
const token = (over = {}) => ({ id: "t1", name: "Script", scope: "read", created_at: NOW - 3 * DAY, expires_at: (NOW + 66 * DAY) / 1000,
  workspace_id: "lab", all_workspaces: false, workspaces: ["lab", "own"], comment_all: false, comment_workspaces: [],
  edit_all: false, edit_workspaces: [], asks: true, deletes: false, ...over });

test("its group and its name: browser sign-ins, tokens, the desktop app's computers", () => {
  const oauth = token({ name: "Claude Code (OAuth)" });
  const computer = token({ name: "Gamma desktop: TIM-PC", scope: "computer" });
  assert.deepEqual([oauth, token(), computer, token({ scope: "write" })].map(connectionKind), ["assistant", "token", "computer", "token"]);
  assert.deepEqual([oauth, token(), computer].map(connectionName), ["Claude Code", "Script", "TIM-PC"]);
  assert.deepEqual(["Claude Code", "Codex test", "ChatGPT", "DeepSeek Harness", "Script"].map(connectionMark),
    ["anthropic", "openai", "openai", "deepseek", ""]);
  // groups in their order, the API's order (newest first) inside each, none empty
  const groups = groupConnections([token({ id: "a" }), computer, oauth, token({ id: "b" })]);
  assert.deepEqual(groups.map((g) => [g.kind, g.items.map((i) => i.id || i.name)]), [["assistant", ["t1"]], ["token", ["a", "b"]], ["computer", ["t1"]]]);
  assert.deepEqual(groupConnections(undefined), []);
});

test("one status line: how it connected, when, when it lapses; once lapsed, said as its tag", () => {
  const live = connectionStatus(token(), NOW);
  assert.match(live.text, /^Token · Connected Nov 24 · Expires Feb 1, 2027 \(66 days left\)$/);
  assert.equal(live.expired, "");
  const old = connectionStatus(token({ name: "Claude Code (OAuth)", expires_at: (NOW - DAY) / 1000 }), NOW);
  assert.equal(old.text, "Browser sign-in · Connected Nov 24");
  assert.equal(old.expired, "Expired Nov 26");
  assert.match(connectionStatus(token({ scope: "computer" }), NOW).text, /^Desktop app · /);
});

test("what it may do, a chip per workspace at its level, and the sentence a screen reader hears", () => {
  const reads = connectionAccess(token(), names);
  assert.deepEqual(reads.chips.map((c) => [c.name, c.level]), [["Lab", "view"], ["Notes", "view"]]);
  assert.deepEqual([reads.flags, reads.edits, reads.summary], [[], false, "Reads Lab, Notes"]);
  const edits = connectionAccess(token({ comment_workspaces: ["own"], edit_workspaces: ["lab"], asks: false, deletes: true }), names);
  assert.deepEqual(edits.chips.map((c) => c.level), ["edit", "comment"]);
  assert.deepEqual(edits.flags.map((f) => [f.text, f.tone]), [["changes without asking", "warn"], ["may delete notes", "warn"]]);
  assert.equal(edits.summary, "Reads Lab, Notes · comments in Notes · edits notes in Lab · may delete notes · changes without asking");
  assert.equal(edits.edits, true);
  assert.deepEqual(connectionAccess(token({ edit_workspaces: ["lab"] }), names).flags.map((f) => f.text), ["asks first"], "asking first is said too");
  // every workspace, one chip; a workspace gone, no chip
  const all = connectionAccess(token({ all_workspaces: true, workspaces: [], comment_all: true }), names);
  assert.deepEqual([all.chips.map((c) => [c.name, c.level, c.all]), all.summary], [[["All workspaces", "comment", true]], "Reads all workspaces · comments everywhere"]);
  assert.deepEqual(connectionAccess(token({ workspaces: ["gone"] }), names), { chips: [], flags: [], edits: false, summary: "Reads no workspace" });
  // a read-and-write token is its workspace's; a computer shows its synced folders there
  assert.deepEqual(connectionAccess(token({ scope: "write", workspaces: ["far"] }), names).chips.map((c) => [c.name, c.level]), [["Far", "write"]]);
  const computer = connectionAccess(token({ scope: "computer", workspaces: ["lab"] }), names);
  assert.deepEqual([computer.chips.map((c) => c.level), computer.summary], [["shows"], "Shows its synced folders and files of Lab"]);
});

test("the folded card's digest: how many of each group, how many expired, each app once with its logo", () => {
  const digest = connectionsDigest([
    token({ id: "c", name: "Codex (OAuth)" }), token({ id: "s" }),
    token({ id: "p1", name: "Gamma desktop: TIM-PC", scope: "computer" }), token({ id: "p2", name: "Gamma desktop: TIM-PC", scope: "computer" }),
    token({ id: "old", name: "Old", expires_at: (NOW - DAY) / 1000 }),
  ], NOW);
  assert.equal(digest.groups, "1 assistant · 2 access tokens · 2 computers");
  assert.equal(digest.expired, "1 expired");
  assert.deepEqual(digest.apps.map((app) => [app.name, app.kind, app.mark, app.n]),
    [["Codex", "assistant", "openai", 1], ["Script", "token", "", 1], ["Old", "token", "", 1], ["TIM-PC", "computer", "", 2]]);
  assert.deepEqual(connectionsDigest([token()], NOW), { groups: "1 access token", expired: "", apps: [{ key: "t1", kind: "token", name: "Script", mark: "", n: 1 }] });
});
