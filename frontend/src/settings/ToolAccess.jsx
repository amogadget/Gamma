// Settings › Tools & permissions › Tools, under the master switch: what each
// kind of chat may do, as rows of the same card. A row per kind (Folder,
// PDF and Notes chat) holds its preset in a menu (AssistantTools.jsx
// PRESETS, the chat popover's tiles, each choice saying what it lets the
// assistant do; Custom while the kind's tools are set one by one), and as
// its hint a line that counts its tools by state, which leads to that
// kind's column of the comparison table. Each tool unfolds the table
// (AgentToolMatrix): open from the start when a kind is set tool by tool,
// and whenever a jump (a search result) is for one of its rows. With the
// master switch off, one line stands in their place and the choices are
// kept; a jump for a kind, Each tool or a permission then lands on the
// switch, the one thing between the person and that row. Settings' own, so
// the chat's chunk does not carry it.
import React from "react";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { Chevron, Collapse } from "../shared/ui/MotionWidgets";
import { MenuSelect } from "../shared/ui/Menus";
import { ChevronRightIcon, SlidersIcon } from "../shared/ui/Icons";
import { FormNotice, Row } from "./SettingsKit";
import { useJumpTo, useSettingsNav } from "./settingsNav.js";
import { AgentToolMatrix, CHAT_KINDS, PRESETS, applyPreset } from "./AssistantTools";
import { permissionPreset, toolsForKind } from "../chat/chatSettings.js";
import { PERMISSION_TEXT, countsLine, permissionCounts } from "../chat/toolCatalog.js";
import "./settingsTools.css";

const anyCustom = (perms) => CHAT_KINDS.some(({ kind }) => permissionPreset(kind, perms?.[kind]) === "custom");
// The labels a jump into this part of the card may be for (T()-marked).
const PERMISSION_LABELS = PERMISSION_TEXT.map((p) => p.label);
const JUMP_LABELS = [...CHAT_KINDS.map((k) => k.label), T("Each tool"), ...PERMISSION_LABELS];

// A kind's menu: each preset with what it allows after its name, and
// Custom, offered only while it is the kind's state.
function presetOptions(custom) {
  const options = PRESETS.map(({ value, label, hint, Icon }) => [value, label, Icon,
    <span key={value} className="ctxMenuHint">{t(hint)}</span>]);
  return custom ? [...options, ["custom", T("Custom"), SlidersIcon,
    <span key="custom" className="ctxMenuHint">{t("Set each tool below")}</span>]] : options;
}

// `enabled` the master switch; `perms` agentPerms, `setPerms` its setter.
export function ToolAccess({ enabled, perms, setPerms }) {
  const nav = useSettingsNav();
  const [open, setOpen] = React.useState(() => anyCustom(perms));
  const [lead, setLead] = React.useState(null); // the kind whose count line was pressed
  const tableRef = React.useRef(null);
  const tableId = React.useId();
  useJumpTo(JUMP_LABELS.map((label) => t(label)), (label) => {
    if (!enabled) nav?.go("tools", t("Assistant tools"));
    else if (PERMISSION_LABELS.some((p) => t(p) === label)) setOpen(true);
  });
  // A count line opens the table and puts the focus on its kind's first
  // tool, in view.
  React.useEffect(() => {
    if (!open || !lead) return undefined;
    const frame = requestAnimationFrame(() => {
      const first = tableRef.current?.querySelector(`td[data-kind="${lead}"] button:not(:disabled)`);
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: "nearest" });
      setLead(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, lead]);

  if (!enabled) {
    return <FormNotice tone="info">{t("Off in every chat: the assistant answers from what you send it.")}</FormNotice>;
  }
  const showKind = (kind) => { setOpen(true); setLead(kind); };
  const tools = new Set(CHAT_KINDS.flatMap(({ kind }) => toolsForKind(kind))).size;
  return <>
    {CHAT_KINDS.map(({ kind, Icon, label, hint }) => {
      const preset = permissionPreset(kind, perms?.[kind]);
      const counts = countsLine(permissionCounts(kind, perms?.[kind]));
      return (
        <Row key={kind} icon={Icon} label={t(label)} title={t(hint)}
          hint={(
            <button type="button" className="toolKindCount" title={t("Show each tool")}
              aria-label={t("{kind}: {counts}. Show each tool", { kind: t(label), counts })} onClick={() => showKind(kind)}>
              {counts}<ChevronRightIcon size={14} />
            </button>
          )}>
          <MenuSelect label={t("{kind} permissions", { kind: t(label) })} value={preset} options={presetOptions(preset === "custom")}
            onChange={(next) => (next === "custom" ? showKind(kind) : applyPreset(setPerms, kind, next))} />
        </Row>
      );
    })}
    <Row icon={SlidersIcon} label={t("Each tool")}
      hint={tn("{n} tool, set one by one for each kind of chat", "{n} tools, set one by one for each kind of chat", tools)}>
      <button type="button" className="uiBtn sm toolEach" aria-label={t("Customize each tool")}
        aria-expanded={open} aria-controls={open ? tableId : undefined} onClick={() => setOpen((v) => !v)}>
        {t("Customize")}<Chevron open={open} dir="right" />
      </button>
    </Row>
    <Collapse open={open} id={tableId} className="toolAccessFold">
      <div ref={tableRef} className="toolAccessTable">
        <AgentToolMatrix perms={perms} setPerms={setPerms} />
      </div>
    </Collapse>
  </>;
}
