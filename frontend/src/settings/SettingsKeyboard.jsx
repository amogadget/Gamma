// Settings → Keyboard: every command with its shortcut, VSCode-style —
// click a chord and press the new one, Backspace unbinds, a reset button
// on each row that differs from its default, "Reset all" in the bar.
// The rows come from the one command catalog (app/commands.js); the
// bindings are the account's `keybindings` preference (docs/dev/hotkeys.md).
// The PDF group's two held keys (the area drag, the translation peek) are
// rows like the rest, recording a lone modifier. A chord two commands
// answer to is flagged on both rows.
// The head and the bar under it stay in view as the list scrolls and hold
// every list control: the filter (the head's action, Ctrl+F's box here),
// the views All · Changed · Clashes with their counts (shortcutViews.js),
// "Find by keys" to find what answers to a chord, and Reset all with the
// account's tag. The groups are the list's only headings: each folds, the
// folds kept in this browser; the outliner's own keys (Enter, Tab, …) close
// the list as Built-in keys, read-only and folded at first, in the order
// the account's Enter choice sets (Reading & editing › Notes › Enter makes).
import React from "react";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { KeyboardIcon } from "../shared/ui/Icons";
import { Empty, FormNotice, Row, ScopeTag, Segmented } from "./SettingsKit";
import { PaneHead } from "./SettingsPaneKit";
import { FilterField } from "./ScrollBox.jsx";
import { FixedKeys, KeyBinding, KeyFinder, ShortcutGroup, useGroupFolds } from "./ShortcutBrowser.jsx";
import { fixedShown, narrowed, shortcutGroups, shortcutRows, viewCounts } from "./shortcutViews.js";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { ALL_COMMANDS, GROUPS, fixedKeys } from "../app/commands.js";
import { FIXED_KEY_ICONS, commandIcon } from "../app/commandIcons.jsx";
import { chordLabel } from "../shared/lib/hotkeys.js";

// The fold key of the fixed keys' group (the others are their names).
const BUILT_IN = "builtin";

// A row's line: who else answers to its keys (red), else what it was before
// the account changed it, else the other chords it answers to.
function rowHint({ keys, defaults, modified, others }) {
  if (others.length) return t("Also used by {names}", { names: others.map((c) => c.label).join(", ") });
  if (modified) return defaults.length ? t("Default: {keys}", { keys: defaults.map((k) => chordLabel(k)).join(" · ") }) : t("No default");
  return keys.length > 1 ? t("Also {keys}", { keys: keys.slice(1).map((k) => chordLabel(k)).join(" · ") }) : "";
}

export function KeyboardSettings({ value }) {
  const { keybindings, setKeybindings, enterNewBlock } = value;
  const bindings = keybindings || {};
  const [query, setQuery] = React.useState("");
  const [chord, setChord] = React.useState("");
  const [view, setView] = React.useState("all");
  const folds = useGroupFolds([BUILT_IN]);
  const rows = shortcutRows(ALL_COMMANDS, bindings);
  const counts = viewCounts(rows);
  const narrow = { view, query, chord };
  const forced = narrowed(narrow);
  const groups = shortcutGroups(rows, GROUPS, narrow).filter((g) => g.rows.length);
  const fixedAll = fixedKeys(enterNewBlock);
  const builtIn = t("Built-in keys");
  const fixed = fixedShown(fixedAll, { ...narrow, label: builtIn });
  const bind = (id, next) => setKeybindings({ ...bindings, [id]: next });
  const reset = (id) => { const next = { ...bindings }; delete next[id]; setKeybindings(next); };
  const nothing = view === "changed" && !query && !chord ? t("No shortcut differs from its default.")
    : view === "clashes" && !query && !chord ? t("No two commands share keys.")
      : t("No shortcut matches.");

  return (
    <div className="keyboardPane">
      <div className="keyBar setStickyTop">
        {/* Its bar sticks with the head, the filter, the views and Find by keys,
            and its groups fold: a section index would be a second sticky bar. */}
        <PaneHead icon={KeyboardIcon} title={t("Keyboard")} index={false}
          action={<FilterField value={query} onChange={setQuery} label={t("Filter shortcuts")} data-find />} />
        <div className="keyTools">
          <Segmented value={view} onChange={setView} options={[
            ["all", T("All"), null, T("Every command"), counts.all],
            ["changed", T("Changed"), null, T("The shortcuts you changed"), counts.changed],
            ["clashes", T("Clashes"), null, T("Keys two commands answer to"), counts.clashes],
          ]} />
          <KeyFinder chord={chord} onChord={setChord} />
          <span className="keyReset">
            <ScopeTag scope="account" prefs={SECTION_PREFS.keyboard["Shortcuts"]} />
            <button type="button" className="uiBtn sm" disabled={!counts.changed}
              title={t("Put every shortcut back to its default")} onClick={() => setKeybindings({})}>
              {t("Reset all")}
            </button>
          </span>
        </div>
      </div>
      {counts.clashes && view !== "clashes" ? (
        <FormNotice tone="warn">
          {tn("{n} shortcut shares its keys with another command.", "{n} shortcuts share their keys with another command.", counts.clashes)}{" "}
          <button type="button" className="uiBtn sm" onClick={() => setView("clashes")}>{t("Show them")}</button>
        </FormNotice>
      ) : null}
      <div className="keyGroups">
        {groups.map(({ group, total, rows: shown }) => (
          <ShortcutGroup key={group} label={group} count={shown.length} total={total}
            open={folds.isOpen(group)} forced={forced} still={folds.moved !== group} onToggle={() => folds.toggle(group)}>
            {shown.map((row) => (
              <Row key={row.cmd.id} icon={commandIcon(row.cmd)} label={row.cmd.label} hint={rowHint(row)}
                className={row.others.length ? "keyClash" : ""}>
                <KeyBinding chord={row.keys[0] || null} label={row.cmd.label} fixed={!!row.cmd.fixed} held={!!row.cmd.held}
                  modified={row.modified} conflict={row.others.length > 0}
                  onChange={(next) => bind(row.cmd.id, next)} onReset={() => reset(row.cmd.id)} />
              </Row>
            ))}
          </ShortcutGroup>
        ))}
        {fixed.length ? (
          <ShortcutGroup label={builtIn} count={fixed.length} total={fixedAll.length} note={t("Read-only")}
            open={folds.isOpen(BUILT_IN)} forced={forced} still={folds.moved !== BUILT_IN} onToggle={() => folds.toggle(BUILT_IN)}>
            {fixed.map(([chords, what, id]) => (
              <Row key={what} icon={FIXED_KEY_ICONS[id]} label={what}><FixedKeys chords={chords} /></Row>
            ))}
          </ShortcutGroup>
        ) : null}
        {!groups.length && !fixed.length ? <Empty icon={KeyboardIcon}>{nothing}</Empty> : null}
      </div>
    </div>
  );
}
