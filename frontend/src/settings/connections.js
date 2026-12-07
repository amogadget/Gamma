// A connection of Settings → AI → Integrations as its card says it
// (SettingsIntegrations.jsx ConnectionRow; docs/dev/settings.md "AI"),
// worked out apart from the drawing: which group it is listed under, its
// name and logo, one status line, what it may do in each workspace (the
// card's chips, with one sentence that says them all for a screen reader)
// and its flags. Pure, so node tests it (tests/connections.test.mjs).
import { fmtDate, t, tn } from "../shared/i18n/i18n.js";

// OAuth connections are minted with an " (OAuth)" suffix on the client's
// name (gamma/mcp_oauth_provider.py); a `computer` token is a desktop app's
// channel, minted as "Gamma desktop: <its name>" (docs/dev/computers.md).
const OAUTH = /\s\(OAuth\)$/;
const DESKTOP = /^Gamma desktop:\s*/;

// The groups the Connected apps card lists, in order: assistants signed in
// through the browser, tokens (made here, or handed to an assistant by its
// setup command's sign-in), and the desktop app's computers.
export const CONNECTION_GROUPS = ["assistant", "token", "computer"];

export function connectionKind(item) {
  if (item.scope === "computer") return "computer";
  return OAUTH.test(item.name || "") ? "assistant" : "token";
}

// Its name without the suffix the server minted it with.
export function connectionName(item) {
  const name = String(item.name || "");
  if (item.scope === "computer") return name.replace(DESKTOP, "");
  return name.replace(OAUTH, "");
}

// The logo its card wears, by the assistant its name says
// (ai/providerMarks.js MARKS): "" for none, which draws the group's icon.
export function connectionMark(name) {
  if (/claude/i.test(name)) return "anthropic";
  if (/codex|chatgpt|openai/i.test(name)) return "openai";
  if (/deepseek/i.test(name)) return "deepseek";
  return "";
}

// A date on the card's line, the year said only when it is not this one.
export function shortDate(ms, now = Date.now()) {
  const d = new Date(ms);
  const year = d.getFullYear() !== new Date(now).getFullYear();
  return fmtDate(d, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
}

// The card's one status line, `text`: how it connected, when, and when
// its access lapses; once it has, `expired` says since when instead (an
// amber tag after the line), else "".
export function connectionStatus(item, now = Date.now()) {
  const kind = connectionKind(item);
  const daysLeft = Math.ceil((item.expires_at * 1000 - now) / 86400000);
  const lapse = shortDate(item.expires_at * 1000, now);
  const expired = daysLeft <= 0 ? t("Expired {date}", { date: lapse }) : "";
  const expires = expired ? "" : t("Expires {expires_at} ({days} left)", { expires_at: lapse, days: tn("{n} day", "{n} days", daysLeft) });
  const how = kind === "assistant" ? t("Browser sign-in") : kind === "token" ? t("Token") : t("Desktop app");
  const connected = item.created_at ? t("Connected {date}", { date: shortDate(item.created_at, now) }) : "";
  return { text: [how, connected, expires].filter(Boolean).join(" · "), expired };
}

// What it may do: `chips` [{key, name, level}] (level "view", "comment",
// "edit", "write" for a read-and-write token, "shows" for a computer's
// workspaces; `all` for the chip that stands for every workspace), `flags`
// [{key, text, tone}] (how it changes notes), `summary`, the same in one
// sentence (the chips' group's name, which a screen reader says), and
// `edits` whether it edits notes anywhere (its changes can be undone).
// `names` is a Map of workspace id → name; a workspace no longer there is
// left out.
export function connectionAccess(item, names) {
  const named = (ids) => (ids || []).map((id) => [id, names.get(id)]).filter(([, name]) => name);
  const kind = connectionKind(item);
  if (kind === "computer") {
    const spaces = named(item.workspaces);
    return {
      chips: spaces.map(([id, name]) => ({ key: id, name, level: "shows" })),
      flags: [], edits: false,
      summary: spaces.length ? t("Shows its synced folders and files of {workspaces}", { workspaces: spaces.map(([, n]) => n).join(", ") })
        : t("Shows its synced folders and files"),
    };
  }
  if (item.scope === "write") {
    const spaces = named(item.workspaces?.length ? item.workspaces : [item.workspace_id]);
    return { chips: spaces.map(([id, name]) => ({ key: id, name, level: "write" })), flags: [], edits: false, summary: t("Read and write") };
  }
  const editIds = new Set(item.edit_workspaces || []), commentIds = new Set(item.comment_workspaces || []);
  const levelOf = (id) => (item.edit_all || editIds.has(id) ? "edit" : item.comment_all || commentIds.has(id) ? "comment" : "view");
  const spaces = named(item.workspaces);
  const chips = item.all_workspaces
    ? [{ key: "*", name: t("All workspaces"), level: item.edit_all ? "edit" : item.comment_all ? "comment" : "view", all: true }]
    : spaces.map(([id, name]) => ({ key: id, name, level: levelOf(id) }));
  const reads = item.all_workspaces ? t("Reads all workspaces")
    : spaces.length ? t("Reads {workspaces}", { workspaces: spaces.map(([, n]) => n).join(", ") }) : t("Reads no workspace");
  const editing = named(item.edit_workspaces).map(([, n]) => n);
  const edits = item.edit_all ? t("edits notes wherever you edit")
    : editing.length ? t("edits notes in {workspaces}", { workspaces: editing.join(", ") }) : "";
  const commenting = named(item.comment_workspaces).map(([, n]) => n);
  const comments = item.comment_all ? t("comments everywhere")
    : commenting.length ? t("comments in {workspaces}", { workspaces: commenting.join(", ") }) : "";
  const flags = !edits ? [] : [
    item.asks === false ? { key: "asks", text: t("changes without asking"), tone: "warn" } : { key: "asks", text: t("asks first"), tone: "" },
    item.deletes ? { key: "deletes", text: t("may delete notes"), tone: "warn" } : null,
  ].filter(Boolean);
  const said = [reads, comments, edits, edits && item.deletes ? t("may delete notes") : "",
    edits && item.asks === false ? t("changes without asking") : ""].filter(Boolean);
  return { chips, flags, edits: !!edits, summary: said.join(" · ") };
}

// The connections by group, in CONNECTION_GROUPS' order, the API's order
// (newest first) inside each: [{kind, items}], groups with none left out.
export function groupConnections(items) {
  return CONNECTION_GROUPS.map((kind) => ({ kind, items: (items || []).filter((item) => connectionKind(item) === kind) }))
    .filter((group) => group.items.length);
}

const GROUP_COUNTS = {
  assistant: (n) => tn("{n} assistant", "{n} assistants", n),
  token: (n) => tn("{n} access token", "{n} access tokens", n),
  computer: (n) => tn("{n} computer", "{n} computers", n),
};

// What the folded Connected apps card says: `groups`, how many of each
// group in one line ("2 assistants · 1 access token"), in the groups'
// order; `expired`, how many have lapsed ("1 expired"), else ""; `apps`,
// [{key, kind, name, mark, n}], each name of a group once in the list's
// order, `n` how many connections share it (one computer connected twice).
export function connectionsDigest(items, now = Date.now()) {
  const groups = groupConnections(items);
  const lapsed = (items || []).filter((item) => connectionStatus(item, now).expired).length;
  const apps = [];
  for (const group of groups) {
    for (const item of group.items) {
      const name = connectionName(item);
      const same = apps.find((app) => app.kind === group.kind && app.name === name);
      if (same) same.n += 1;
      else apps.push({ key: item.id, kind: group.kind, name, mark: connectionMark(name), n: 1 });
    }
  }
  return {
    groups: groups.map((group) => GROUP_COUNTS[group.kind](group.items.length)).join(" · "),
    expired: lapsed ? tn("{n} expired", "{n} expired", lapsed) : "",
    apps,
  };
}
