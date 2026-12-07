// The rows of Settings → AI → Local agents (SettingsAgents.jsx) worked out
// apart from the drawing, pure (tests/localAgentRows.test.mjs): a
// directory's name, the people an agent serves one row per person, whom it
// may still name grouped by workspace, and another computer's one row.
import { t } from "../shared/i18n/i18n.js";
import { sinceText } from "../vault/vaultState.js";

// A directory offered to the agents as its row names it: the name it was
// given, else the last part of its path.
export function dirLabel(dir) {
  const name = String(dir?.name || "").trim();
  if (name) return name;
  const path = String(dir?.path || "");
  return path.split(/[\\/]+/).filter(Boolean).at(-1) || path;
}

// The people an agent serves (chat/agents.js agentPeople's `named`), one
// row per person: [{key, username, places: [named entry…]}], a person
// being one account of one server, in the order they first come.
export function peopleRows(named) {
  const rows = new Map();
  for (const p of named || []) {
    const key = `${p.server}\n${p.account}`;
    if (!rows.has(key)) rows.set(key, { key, username: p.username, places: [] });
    rows.get(key).places.push(p);
  }
  return [...rows.values()];
}

// Whom it may still name (agentPeople's `offered`), one group per
// workspace: [{key, where, offers}], in the order the workspaces come.
export function offeredByPlace(offered) {
  const groups = new Map();
  for (const o of offered || []) {
    const key = `${o.place.server}\n${o.place.workspace_id}`;
    if (!groups.has(key)) groups.set(key, { key, where: o.where, offers: [] });
    groups.get(key).offers.push(o);
  }
  return [...groups.values()];
}

// An agent another computer announced, said in a tag: its name and whether
// it is on there (`lent`: another account lends it, which says no more).
function agentTag(agent, lent) {
  const state = lent ? "" : agent.enabled ? (agent.runs === "ask" ? t("On, asks first") : t("On")) : t("Off");
  const facts = [agent.version ? t("Version {version}", { version: agent.version }) : "",
    agent.ready === true ? t("Signed in") : agent.problem || ""].filter(Boolean);
  return { key: agent.name, text: state ? `${agent.label} · ${state}` : agent.label,
    tone: agent.ready === false ? "warn" : "", title: facts.join(" · ") };
}

// Another computer of the account's, or another account's that lends this
// one its agent (`lent_by`), as one row (`agents` its computerAgents): its
// name; how it stands (`state` "Connected", "Offline since 2:02 PM", with
// `online` for its dot), after who lends it (`lead`) and before
// `tail` when it announced no agent; who lends it in full (`title`); and
// a tag per agent.
export function farComputerRow(computer, agents) {
  const online = computer.online === true;
  const when = online ? "" : sinceText(computer.since);
  const lent = String(computer.lent_by || "");
  return {
    key: computer.id || computer.name, label: computer.name, online,
    state: online ? t("Connected") : when ? t("Offline since {when}", { when }) : t("Offline"),
    lead: lent ? t("Lent by {owner}", { owner: lent }) : "",
    tail: agents.length ? "" : t("No agent found"),
    title: lent ? t("{owner} lets you use its agent on the files of the synced folders it keeps.", { owner: lent }) : "",
    tags: agents.map((agent) => agentTag(agent, !!lent)),
  };
}
