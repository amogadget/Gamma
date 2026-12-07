// The keyboard topic's list (help/HelpTopic.jsx) and the search's
// shortcuts (help/HelpHome.jsx): every command with a key under this
// account's bindings, then the keys the notes own.
import { useLayoutEffect, useMemo, useRef } from "react";
import { t } from "../shared/i18n/i18n.js";
import { effectiveKeys } from "../shared/lib/hotkeys.js";
import { KeyCaps } from "../shared/ui/KeyCaps.jsx";
import { LANDED_HOLD_MS } from "../settings/settingsNav.js";
import { ALL_COMMANDS, GROUPS as COMMAND_GROUPS, fixedKeys } from "../app/commands.js";

export function shortcutRows(keybindings, enterNewBlock) {
  const rows = ALL_COMMANDS.map((command) => ({ id: command.id, label: command.label, group: command.group,
    keys: effectiveKeys(command, keybindings) })).filter((row) => row.keys.length);
  const builtIn = t("Built-in keys");
  for (const [chords, what, id] of fixedKeys(!!enterNewBlock)) rows.push({ id: `fixed:${id}`, label: what, group: builtIn, keys: chords });
  return rows;
}

// The rows by the command catalog's groups, as Settings → Keyboard lists
// them, then the built-in keys. A shortcut picked in the search
// (`landing`) comes into view, marked a moment as a Settings landing is.
export function Shortcuts({ keybindings, enterNewBlock, landing, bodyRef }) {
  const rows = useMemo(() => shortcutRows(keybindings, enterNewBlock), [keybindings, enterNewBlock]);
  const groups = [...COMMAND_GROUPS, t("Built-in keys")].map((group) => ({ group, rows: rows.filter((row) => row.group === group) }))
    .filter((g) => g.rows.length);
  const listRef = useRef(null);
  useLayoutEffect(() => {
    if (!landing) return undefined;
    const row = listRef.current?.querySelector(`[data-command="${CSS.escape(landing)}"]`);
    const body = bodyRef.current;
    if (!row || !body) return undefined;
    const box = body.getBoundingClientRect(), at = row.getBoundingClientRect();
    body.scrollTop += at.top - box.top - (box.height - at.height) / 2;
    row.setAttribute("data-landed", "on");
    const timer = setTimeout(() => row.setAttribute("data-landed", ""), LANDED_HOLD_MS);
    return () => clearTimeout(timer);
  }, [landing, bodyRef]);
  return (
    <div className="helpShortcutGroups" ref={listRef}>
      {groups.map(({ group, rows: shown }) => (
        <section key={group} className="helpGroup" aria-label={group}>
          <h3 className="helpGroupLabel">{group}</h3>
          <ul className="helpShortcuts">
            {shown.map((row) => (
              <li key={row.id} className="helpShortcut" data-command={row.id}>
                <span className="helpShortcutLabel">{row.label}</span>
                <span className="helpShortcutKeys">
                  {row.keys.map((chord, i) => (
                    <span key={chord} className="helpShortcutChord">
                      {i ? <span className="helpShortcutOr">{t("or")}</span> : null}
                      <KeyCaps chord={chord} />
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
