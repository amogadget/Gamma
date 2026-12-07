// AccountPicker: a search box over account rows, the people picker of
// the share popover and the Settings panes (a workspace's members, its
// owner, a shared connection's accounts). A module of its own so it
// ships with those lazy chunks rather than SettingsKit.jsx's startup one.
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { CheckIcon, ShieldIcon, UserIcon } from "../shared/ui/Icons";
import { composing } from "../shared/lib/hotkeys.js";
import { t } from "../shared/i18n/i18n.js";

// Notion-style people picker: a search box over the account directory with
// the matches listed beneath as selectable rows (avatar · name · admin tag).
// `accounts` is the directory (null while loading), `exclude` the usernames
// already in (members, the owner); `value` is the picked username and
// `onChange` receives it (or "" again when the text no longer names one).
// Typing filters; Enter picks the first match; ↑/↓ move the highlight.
// `compact` keeps the list closed until the box is focused or has text —
// for a popover, where an always-open list would crowd the rest.
// An empty directory is a hidden one (a share host lists no accounts, only
// the one named exactly): the typed name is then looked up as
// `GET /api/accounts?q=`.
export function AccountPicker({ accounts, exclude = [], value, onChange, placeholder, autoFocus, compact }) {
  const [query, setQuery] = React.useState(value || "");
  const [cursor, setCursor] = React.useState(0);
  const [focused, setFocused] = React.useState(false);
  const [found, setFound] = React.useState([]);
  const hidden = Array.isArray(accounts) && accounts.length === 0;
  const typed = query.trim();
  React.useEffect(() => {
    if (!hidden || !typed) { setFound([]); return undefined; }
    let live = true;
    const timer = setTimeout(() => {
      apiJson(`${API}/accounts?q=${encodeURIComponent(typed)}`)
        .then((d) => { if (live) setFound(d.accounts || []); })
        .catch(() => { if (live) setFound([]); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [hidden, typed]);
  const directory = hidden ? found : accounts;
  const skip = new Set(exclude);
  const q = query.trim().toLowerCase();
  const matches = (directory || []).filter((a) => !skip.has(a.username) && (!q || a.username.toLowerCase().includes(q)));
  const shown = matches.slice(0, 8);
  const open = !compact || focused || !!q;
  // a looked-up name arrives after the typing: spelled exactly, it is picked
  React.useEffect(() => {
    const exact = hidden && found.find((a) => a.username === typed && !skip.has(a.username));
    if (exact && exact.username !== value) onChange(exact.username);
  }, [found]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(name) {
    setQuery(name);
    onChange(name);
    setCursor(0);
  }
  function type(text) {
    setQuery(text);
    setCursor(0);
    // the text may spell an account exactly — that counts as picking it
    const exact = matches.find((a) => a.username === text.trim());
    onChange(exact ? exact.username : "");
  }
  function onKeyDown(event) {
    if (composing(event)) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setCursor((c) => Math.min(c + 1, shown.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    else if (event.key === "Enter" && shown[cursor] && shown[cursor].username !== value) { event.preventDefault(); pick(shown[cursor].username); }
  }

  return (
    <span className="setPick">
      <input
        className="aiKeyInput" type="text" spellCheck={false} autoComplete="off" autoCapitalize="none" autoCorrect="off" autoFocus={autoFocus}
        placeholder={placeholder || t("Search accounts…")} value={query}
        onChange={(event) => type(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 120)} // let a click on a row land first
        aria-label={placeholder || t("Search accounts")}
      />
      {open ? (
        <span className="setPickList" role="listbox">
          {accounts == null ? <span className="setPickEmpty">{t("Loading accounts…")}</span> : null}
          {accounts != null && !shown.length ? (
            <span className="setPickEmpty">{q ? t("No account matches \"{query}\"", { query: query.trim() }) : hidden ? t("Type an exact username") : t("No other accounts")}</span>
          ) : null}
          {shown.map((a, i) => (
            <button
              key={a.username} type="button" role="option" aria-selected={a.username === value}
              className={`setPickItem ${a.username === value ? "picked" : ""} ${i === cursor ? "cursor" : ""}`}
              onMouseDown={(event) => event.preventDefault()} // keep the box focused
              onClick={() => pick(a.username)}
              onMouseEnter={() => setCursor(i)}
            >
              <span className="setPickAvatar">{a.is_admin ? <ShieldIcon size={14} /> : <UserIcon size={14} />}</span>
              <span className="setPickName">{a.username}</span>
              {a.is_admin ? <span className="uiTag admin">{t("admin")}</span> : null}
              {a.username === value ? <CheckIcon size={14} className="setPickCheck" /> : null}
            </button>
          ))}
          {matches.length > shown.length ? (
            <span className="setPickEmpty">{t("{n} more — keep typing", { n: matches.length - shown.length })}</span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
