// How this page takes edits for the account, a button among the page
// header's (app/App.jsx), as Overleaf's Editing / Reviewing / Viewing menu
// and Word's Track Changes. Editing and Reviewing are the account's mode
// (chat/noteReview.js, the account pref "ai-review"): in Editing a
// person's edit goes through as it is made and an AI's once it is allowed
// (on the chat's card, or in an assistant's own question over MCP); in
// Reviewing the person's edits and an AI's that can be drawn where they
// land are made at once as suggestions anyone who edits the page may
// accept or reject. Reading is this page's alone, for this account alone
// (editor/pageReading.js): neither the account nor its agents change it,
// and collaborators are not affected. Choosing Reading lands what is being
// written first (`onReading`, App's enterReading); choosing Editing or
// Reviewing on a Reading page lifts its Reading and sets the account's
// mode. Its menu holds the three, then, while the page has suggestions
// (those made while reviewing stay after a switch back to Editing until
// they are decided), how many, Previous and Next, which step through them
// in the page's order (its tree's, notes under a folded one included, a
// deleted note at the place it had) and keep the menu open, each landed on
// where it shows, as a jump to a change is (`onLand`, App's landOnChange:
// its note's row flashed, a highlight's passage, a placed block's place on
// its page, a deleted note's struck row, whatever is folded over them
// unfolded), and Accept all and Reject all, which decide everyone's
// suggestions on the page; on a Reading page, whose suggestions are drawn
// and not decided, Previous and Next alone. Reject all stops at the first
// suggestion whose Reject stops: the menu lands on it, and its buttons say
// why. The mode is read as the button mounts and as its menu opens, so a
// switch in another tab or on another device shows. It watches the page
// while it shows (noteReview.watch), as the page's PDF and pages of paper
// do, so a suggestion made in another tab, on another device or by an
// assistant over MCP is drawn in the notes too.
import React, { useEffect, useMemo, useState } from "react";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, EyeIcon, PencilIcon, TextSearchIcon, XIcon } from "../shared/ui/Icons";
import { ContextMenu, MenuDivider, MenuGroup, MenuItem, useMenuTrigger } from "../shared/ui/Menus";
import { changeLanding, deletedAt, noteReview, usePageChanges, useReviewing, useWatchPage } from "../chat/noteReview.js";
import { pageReading, useReading } from "./pageReading.js";
import { refusedOnBar } from "./ReviewButtons";

// The three choices: [value, name, what it does, glyph].
const MODES = [
  ["editing", T("Editing"), T("AI edits go through once you allow them"), PencilIcon],
  ["reviewing", T("Reviewing"), T("Your edits and AI edits become suggestions others can accept or reject"), TextSearchIcon],
  ["reading", T("Reading"), T("This page, for you only: neither you nor your AI can change it"), EyeIcon],
];

// The page's suggestions (their blocks, `ids`) in the order its tree holds
// them, depth first, a deleted note's among its parent's notes at its
// place; one the tree does not hold (its parent went too) last.
function inTreeOrder(blocks, rootId, ids) {
  if (!ids.length) return ids;
  const wanted = new Set(ids);
  const { changes } = noteReview.getSnapshot();
  const deleted = new Map(); // parent → its deleted notes' changes
  for (const id of ids) {
    const c = changes.get(id);
    if (c?.type === "delete") deleted.set(c.parentId, [...(deleted.get(c.parentId) || []), c]);
  }
  const out = [];
  const walk = (list, parent) => {
    const at = new Map(); // index among `list` → the deleted notes before it
    for (const c of (deleted.get(parent) || []).sort((a, b) => (a.position > b.position ? 1 : -1))) {
      const i = deletedAt(list, c);
      at.set(i, [...(at.get(i) || []), c.blockId]);
    }
    list.forEach((b, i) => {
      out.push(...(at.get(i) || []));
      if (wanted.has(b.id)) out.push(b.id);
      walk(b.children || [], b.id);
    });
    out.push(...(at.get(list.length) || []));
  };
  walk(blocks || [], rootId);
  const placed = new Set(out);
  return [...out, ...ids.filter((id) => !placed.has(id))];
}

// The header's button for `mode`: its glyph, its name (left out where the
// title row is narrow, app.css) and a chevron.
function ModeButton({ mode, ...props }) {
  const [, name, hint, Icon] = MODES.find(([value]) => value === mode);
  return (
    <button type="button" className={`pageActionBtn reviewModeBtn${mode !== "editing" ? " on" : ""}`}
      title={`${t(name)}: ${t(hint)}`} aria-label={t(name)} {...props}>
      <Icon size={16} />
      <span className="reviewModeLabel">{t(name)}</span>
      <ChevronDownIcon size={14} className="uiSelectChev" />
    </button>
  );
}

// The button as a read view of a page draws it (workspace/PagePane.jsx),
// where the live page's stands, so a press that makes the view live moves
// nothing; `onPress`, the view's press.
export function ReviewModeStandIn({ pageId, onPress }) {
  const reviewing = useReviewing();
  const reading = useReading(pageId);
  return <ModeButton mode={reading ? "reading" : reviewing ? "reviewing" : "editing"} tabIndex={-1} onClick={onPress} />;
}

// `blocks`: the page's tree; `onLand(landing)`: the app's jump to a change
// of the page (app/App.jsx landOnChange, chat/noteReview.js
// changeLanding's); `onReading(pageId)`, required: set the page to
// Reading, once what is being written has landed (App's enterReading; it
// throws when it could not); `onStatus(text)`: what went wrong.
export function ReviewMode({ pageId, blocks, onLand, onReading, onStatus }) {
  useWatchPage(pageId);
  const reviewing = useReviewing();
  const reading = useReading(pageId);
  const { ids } = usePageChanges(pageId);
  const { kind, trigger, menu, close } = useMenuTrigger();
  const [at, setAt] = useState(""); // the suggestion last stepped to (its block)
  const [busy, setBusy] = useState(false);
  useEffect(() => { noteReview.loadMode(); }, []);
  useEffect(() => { if (kind) noteReview.loadMode(); }, [kind]);
  useEffect(() => { setAt(""); }, [pageId]);
  const order = useMemo(() => inTreeOrder(blocks, pageId, ids), [blocks, pageId, ids]);

  const land = (blockId) => {
    const change = noteReview.getSnapshot().changes.get(blockId);
    if (change) onLand?.(changeLanding(change));
  };
  const step = (delta) => {
    if (!order.length) return;
    const i = order.indexOf(at);
    const next = i < 0 ? (delta > 0 ? 0 : order.length - 1) : (i + delta + order.length) % order.length;
    setAt(order[next]);
    land(order[next]);
  };
  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onStatus?.(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };
  const mode = reading ? "reading" : reviewing ? "reviewing" : "editing";
  // Reading is set once what is being written has landed; Editing or
  // Reviewing lift it and set the account's mode.
  const choose = (value) => run(async () => {
    if (value === mode) return;
    if (value === "reading") { await onReading(pageId); return; }
    if (reading) await pageReading.setReading(pageId, false);
    if ((value === "reviewing") !== reviewing) await noteReview.setReviewing(value === "reviewing");
  });
  const rejectAll = () => run(async () => {
    const stopped = await noteReview.rejectPage(pageId, { refused: refusedOnBar });
    if (stopped) land(stopped);
  });
  return (
    <>
      <ModeButton mode={mode} data-guide="page.reviewMode" {...trigger("mode")} />
      {menu ? (
        <ContextMenu {...menu} className="reviewModeMenu">
          {MODES.map(([value, name, hint, Icon]) => (
            <MenuItem key={value} role="menuitemradio" aria-checked={value === mode} icon={Icon} disabled={busy}
              trailing={value === mode ? <CheckIcon size={14} className="ctxMenuCheck" /> : null}
              onClick={() => { close(); choose(value); }}>
              <span>{t(name)}</span>
              <span className="reviewModeHint">{t(hint)}</span>
            </MenuItem>
          ))}
          {ids.length ? <>
            <MenuDivider />
            <MenuGroup label={tn("{n} suggestion on this page", "{n} suggestions on this page", ids.length)}>
              <MenuItem icon={ChevronUpIcon} onClick={() => step(-1)}>{t("Previous suggestion")}</MenuItem>
              <MenuItem icon={ChevronDownIcon} onClick={() => step(1)}>{t("Next suggestion")}</MenuItem>
              {reading ? null : <>
                <MenuItem icon={CheckIcon} disabled={busy} title={t("Accept everyone's suggestions on this page")}
                  onClick={() => { close(); run(() => noteReview.acceptPage(pageId)); }}>{t("Accept all")}</MenuItem>
                <MenuItem icon={XIcon} danger disabled={busy} title={t("Reject everyone's suggestions on this page, newest first")}
                  onClick={() => { close(); rejectAll(); }}>{t("Reject all")}</MenuItem>
              </>}
            </MenuGroup>
          </> : null}
        </ContextMenu>
      ) : null}
    </>
  );
}
