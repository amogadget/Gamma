// The rows of Settings → AI → Local agents (src/settings/localAgentRows.js):
// a directory named by its name, the people an agent serves one row per
// person, whom it may still name by workspace, another computer as one row.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dirLabel, farComputerRow, offeredByPlace, peopleRows } from "../src/settings/localAgentRows.js";

test("a directory is named by its name, else by its folder", () => {
  assert.equal(dirLabel({ name: " Thesis ", path: "C:\\work\\thesis" }), "Thesis");
  assert.equal(dirLabel({ name: "", path: "C:\\work\\thesis\\" }), "thesis");
  assert.equal(dirLabel({ path: "/home/tim/lab" }), "lab");
  assert.equal(dirLabel({ path: "/" }), "/");
});

test("one row per person, a place per workspace; whom it may still name, by workspace", () => {
  const named = [
    { key: "1", server: "", workspace_id: "w1", account: "u_bob", username: "bob", where: "Lab" },
    { key: "2", server: "", workspace_id: "w2", account: "u_eve", username: "eve", where: "Group" },
    { key: "3", server: "", workspace_id: "w2", account: "u_bob", username: "bob", where: "Group" },
    { key: "4", server: "https://nas", workspace_id: "w9", account: "u_bob", username: "bob", where: "Far on https://nas" }];
  assert.deepEqual(peopleRows(named).map((p) => [p.username, p.places.map((x) => x.where)]),
    [["bob", ["Lab", "Group"]], ["eve", ["Group"]], ["bob", ["Far on https://nas"]]], "another server's bob is another person");
  const place = (server, workspace_id) => ({ server, workspace_id });
  const offered = [{ place: place("", "w1"), person: { username: "eve" }, where: "Lab" },
    { place: place("https://nas", "w9"), person: { username: "kim" }, where: "Far on https://nas" },
    { place: place("", "w1"), person: { username: "ann" }, where: "Lab" }];
  assert.deepEqual(offeredByPlace(offered).map((g) => [g.where, g.offers.map((o) => o.person.username)]),
    [["Lab", ["eve", "ann"]], ["Far on https://nas", ["kim"]]]);
  assert.deepEqual([peopleRows(null), offeredByPlace(undefined)], [[], []]);
});

test("another computer is one row: how it stands, and a tag per agent", () => {
  const codex = { name: "codex", label: "Codex", enabled: true, runs: "ask", version: "1.0.0", ready: true, problem: "" };
  const claude = { name: "claude", label: "Claude Code", enabled: false, runs: "never", version: "", ready: false, problem: "Claude Code is not signed in on Lab PC." };
  const row = farComputerRow({ id: "c1", name: "Lab PC", online: true }, [codex, claude]);
  assert.deepEqual([row.key, row.label, row.state, row.online, row.lead, row.tail], ["c1", "Lab PC", "Connected", true, "", ""]);
  assert.deepEqual(row.tags.map((tag) => [tag.text, tag.tone, tag.title]), [
    ["Codex · On, asks first", "", "Version 1.0.0 · Signed in"], ["Claude Code · Off", "warn", "Claude Code is not signed in on Lab PC."]]);
  const away = farComputerRow({ name: "Laptop", online: false, since: null }, []);
  assert.deepEqual([away.key, away.state, away.online, away.tail], ["Laptop", "Offline", false, "No agent found"]);
  assert.match(farComputerRow({ name: "Laptop", online: false, since: "2026-11-02T14:02:00Z" }, []).state, /^Offline since /);
  // another account's that lends its agent: who lends it, its agent named alone
  const lent = farComputerRow({ name: "TIM-PC", online: true, lent_by: "alice" }, [codex]);
  assert.deepEqual([lent.lead, lent.tags.map((tag) => tag.text)], ["Lent by alice", ["Codex"]]);
  assert.match(lent.title, /^alice lets you use its agent/);
});
