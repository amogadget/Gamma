// Settings › Chat (pane id `assistant`): how the composer sends (Sending),
// how much one message reads (What a message reads: the text budgets, read
// in pages, and the pictures), the prompts, and the account's skills. The
// model, its reasoning effort and Fast are the composer's model chip's
// (chat/ModelChip.jsx), which keeps them in the account's chatEffort and
// chatSpeed: nothing here sets them a second time.
import React from "react";
import { chordLabel } from "../shared/lib/hotkeys.js";
import { Chevron, Collapse } from "../shared/ui/MotionWidgets";
import { T, t } from "../shared/i18n/i18n.js";
import { Section, Row, Toggle, Segmented } from "./SettingsKit";
import { useSettingsDraft } from "./DialogKit";
import { PaneHead, UnitInput } from "./SettingsPaneKit";
import { BudgetSlider } from "./BudgetSlider.jsx";
import { useJumpTo } from "./settingsNav.js";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { PREFS } from "../app/prefDefs.js";
import { DEFAULT_PICTURE_BUDGET, MAX_PICTURE_BUDGET } from "../chat/chatPictures.js";
import { SkillsSettings } from "./SettingsSkills";
import {
  BookIcon, CornerDownRightIcon, FileTextIcon, ImageIcon, MessageSquareIcon, PaperIcon, RectSelectIcon,
  ScanTextIcon, SparklesIcon, TextSizeIcon, TypeIcon,
} from "../shared/ui/Icons";
import "./settingsChat.css";

// --- Sending ------------------------------------------------------------------

// What the composer does with a message: one sent while a reply runs, and
// whether a click in the PDF also drops the pictures taken from it.
function Sending({ value }) {
  const other = chordLabel("Mod-Enter");
  const steer = value.chatFollowUpMode !== "queue";
  return (
    <Section title={t("Sending")} scope="account" prefs={SECTION_PREFS.assistant["Sending"]}>
      <Row icon={CornerDownRightIcon} label={t("Follow-up while a reply runs")}
        hint={steer ? t("Enter steers it into the reply; {key} queues it", { key: other })
          : t("Enter queues it for after the reply; {key} steers it in", { key: other })}
        title={t("What Enter and Send do with a message you send while a reply is still running: Steer hands it to the reply at once, which takes it in at its next step; Queue keeps it until the reply ends and sends it then.")}>
        <Segmented value={value.chatFollowUpMode} onChange={value.setChatFollowUpMode}
          options={[["steer", t("Steer")], ["queue", t("Queue")]]} />
      </Row>
      <Toggle
        icon={RectSelectIcon}
        label={t("Clear area pictures on click")}
        hint={t("A plain click in the PDF removes area pictures waiting in your message")}
        title={t("A plain click in the PDF clears the quoted text selections under the chat. Turn this on to also drop the pictures of PDF areas waiting to be sent with that click; pictures pasted into the chat are never touched.")}
        checked={value.chatImgAutoClear}
        onChange={value.setChatImgAutoClear}
      />
    </Section>
  );
}

// --- What a message reads ----------------------------------------------------------

// The three text budgets' Standard values, their defaults; Larger doubles
// each. Read window is a tool's, outside the presets, with its own default.
const STANDARD = {
  chat: PREFS.chatContextChars.default,
  meta: PREFS.metaContextChars.default,
  multi: PREFS.multiContextChars.default,
};
const LARGER = 2;

// How much a message takes in. Text budgets leads with the Standard /
// Larger presets (a Custom tag while the budgets match neither) and holds
// the three budgets it sets as its sub-rows (BudgetSlider, read in pages),
// so what the presets reach is what hangs under them; then the read window
// of a tool call and the pictures, which no preset touches.
function WhatAMessageReads({ value }) {
  const shared = t("Extracted PDF text is measured in characters. Larger budgets can improve answers but cost more tokens.");
  const budgets = [
    { key: "chat", icon: FileTextIcon, label: t("Single paper"), hint: t("Read from the open paper for one chat message"),
      value: value.chatContextChars, set: value.setChatContextChars,
      title: t("{shared} The passages you select for a message are quoted up to this budget too, shared between them, and the blocks you attach get as much again.", { shared }) },
    { key: "meta", icon: PaperIcon, label: t("Metadata extraction"), hint: t("Read while detecting identifiers and extracting fields"),
      value: value.metaContextChars, set: value.setMetaContextChars, title: shared },
    { key: "multi", icon: BookIcon, label: t("Multi-paper total"), hint: t("Shared evenly by every selected paper"),
      value: value.multiContextChars, set: value.setMultiContextChars, title: shared },
  ];
  const matches = (factor) => budgets.every((b) => b.value === STANDARD[b.key] * factor);
  const preset = matches(1) ? "standard" : matches(LARGER) ? "larger" : "custom";
  const apply = (next) => budgets.forEach((b) => b.set(STANDARD[b.key] * (next === "larger" ? LARGER : 1)));
  // Pictures' Reset shows only while it would change something.
  const pictures = value.chatPictures;
  return (
    <Section title={t("What a message reads")} scope="account" prefs={SECTION_PREFS.assistant["What a message reads"]}>
      <Row icon={TextSizeIcon} label={t("Text budgets")} hint={t("Standard is the default; Larger doubles the three below")} title={shared}>
        <span className="setControlGroup" role="group" aria-label={t("Text budgets")}>
          {preset === "custom" ? <span className="uiTag" title={t("The budgets below match neither preset")}>{t("Custom")}</span> : null}
          <Segmented value={preset} onChange={apply} options={[["standard", t("Standard")], ["larger", t("Larger")]]} />
        </span>
      </Row>
      <div className="setSubRows">
        {budgets.map((b) => (
          <Row key={b.key} icon={b.icon} label={b.label} hint={b.hint} title={b.title}>
            <BudgetSlider label={b.label} value={b.value} onChange={b.set} />
          </Row>
        ))}
      </div>
      <Row icon={ScanTextIcon} label={t("Read window")} hint={t("How much text one read by a tool returns")}
        title={t("The most extracted PDF text one read_page tool call may return. The agent reads a long paper in windows of this size, continuing where the last call stopped — a larger window means fewer calls but more tokens per message.")}>
        <BudgetSlider label={t("Read window")} value={value.agentReadChars} onChange={value.setAgentReadChars} />
      </Row>
      <Row icon={ImageIcon} label={t("Pictures per message")}
        hint={t("Shared by attachments, crops, handwriting and area highlights")}
        title={t("Attached pictures, selection crops, handwriting and area highlights share it; the newest earlier pictures stay in the conversation under the same number. Every picture is sized to the model's render size first, so each costs about the same: roughly 800 tokens on the OpenAI wires, 1,600 on Anthropic's.")}>
        <span className="setRowControls">
          <UnitInput value={pictures} unit={t("pictures")} min={1} max={MAX_PICTURE_BUDGET} step={1} label={t("Pictures per message")}
            onCommit={(raw) => {
              const n = Number.parseInt(raw, 10);
              if (Number.isFinite(n)) value.setChatPictures(Math.max(1, Math.min(MAX_PICTURE_BUDGET, n)));
            }} />
          {pictures !== DEFAULT_PICTURE_BUDGET ? (
            <button type="button" className="uiBtn sm" title={t("Back to {n}", { n: DEFAULT_PICTURE_BUDGET })}
              onClick={() => value.setChatPictures(DEFAULT_PICTURE_BUDGET)}>
              {t("Reset")}
            </button>
          ) : null}
        </span>
      </Row>
    </Section>
  );
}

// --- Prompts ------------------------------------------------------------------

// The editable prompts, each with when it applies, and the keys of its
// draft, its saved text ("" is the default) and its default in aiInfo.
// Metadata extraction shares its name with the budget above, which search
// leads to; the others are found by name (`data-setting`), and a jump to
// one opens it.
const PROMPTS = [
  { key: "chat", label: T("Chat system prompt"), when: T("Sent with every chat message"), icon: MessageSquareIcon,
    draft: "promptDraft", setDraft: "setPromptDraft", saved: "chatSystem", fallback: "default_prompt", found: true },
  { key: "agent", label: T("With tools"), when: T("Added to the chat system prompt while tools are on"), icon: SparklesIcon,
    draft: "agentPromptDraft", setDraft: "setAgentPromptDraft", saved: "agentSystem", fallback: "agent_prompt", found: true },
  { key: "meta", label: T("Metadata extraction"), when: T("Reads a new paper's title, authors and identifiers"), icon: PaperIcon,
    draft: "metaPromptDraft", setDraft: "setMetaPromptDraft", saved: "metaPrompt", fallback: "metadata_prompt", found: false },
  { key: "cite", label: T("Slide citation"), when: T("Writes a paper's short citation for slides"), icon: TypeIcon,
    draft: "citePromptDraft", setDraft: "setCitePromptDraft", saved: "citePrompt", fallback: "cite_prompt", found: true },
];
const FOUND_PROMPTS = PROMPTS.filter((p) => p.found);

// One accordion instead of four stacked textareas: only the prompt being
// edited takes up space. Each head says when its prompt applies, a dot
// while its draft differs from what is saved, and "custom" while a text of
// the account's own is saved; Restore default lights up only when it
// would change something. Everything starts collapsed.
function PromptAccordion({ items }) {
  const [open, setOpen] = React.useState(null);
  useJumpTo(FOUND_PROMPTS.map((p) => t(p.label)), (label) => {
    setOpen(FOUND_PROMPTS.find((p) => t(p.label) === label)?.key ?? null);
  });
  return (
    <div className="setAccList">
      {items.map(({ key, label, when, icon: Icon, found, draft, setDraft, defaultValue, saved }) => {
        const isOpen = open === key;
        const modified = (draft || "").trim() !== (defaultValue || "").trim();
        const edited = (draft || "").trim() !== (saved || defaultValue || "").trim();
        return (
          <div key={key} className={`setAcc ${isOpen ? "open" : ""}`} data-setting={found ? t(label) : undefined}>
            <button type="button" className="setAccHead" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}>
              <span className="setIcon"><Icon size={16} /></span>
              <span className="setAccText">
                <span className="setAccName settingLabel">
                  {t(label)}
                  {edited ? <span className="promptEdited" title={t("Unsaved edits")}><span className="srOnly">{t("Unsaved edits")}</span></span> : null}
                </span>
                <span className="settingDesc">{t(when)}</span>
              </span>
              {saved ? <span className="uiTag">{t("custom")}</span> : null}
              <Chevron open={isOpen} dir="right" className="setAccChevron" />
            </button>
            <Collapse open={isOpen}>
              <div className="setAccBody">
                <textarea className="promptTextarea" value={draft} rows={6} aria-label={t(label)}
                  onChange={(event) => setDraft(event.target.value)} />
                <div className="reportModalBtns settingsAlignStart">
                  <button type="button" className="uiBtn sm" disabled={!modified} onClick={() => setDraft(defaultValue || "")}>
                    {t("Restore default")}
                  </button>
                </div>
              </div>
            </Collapse>
          </div>
        );
      })}
    </div>
  );
}

// The Prompts section: the accordion, with one Cancel / Save for all of
// them on the rule while a draft differs (the entry's dot says which); at
// rest the rule holds only the tag.
function PromptsSettings({ value }) {
  const prompts = PROMPTS.map((p) => ({
    ...p, draft: value[p.draft], setDraft: value[p.setDraft], saved: value[p.saved], defaultValue: value.aiInfo?.[p.fallback],
  }));
  // A stored "" means "use the default", so the effective saved text is the
  // custom one or the default — that is what a draft is dirty against.
  const dirty = prompts.some((p) => (p.draft || "").trim() !== (p.saved || p.defaultValue || "").trim());
  const discard = () => prompts.forEach((p) => p.setDraft(p.saved || p.defaultValue || ""));
  useSettingsDraft("prompts", dirty, discard, { label: t("Chat › Prompts"), save: value.savePrompts });
  return (
    <Section
      title={t("Prompts")}
      scope="account" prefs={SECTION_PREFS.assistant["Prompts"]}
      action={dirty ? (
        <span className="setControlGroup">
          <button type="button" className="uiBtn sm" onClick={discard}>{t("Cancel")}</button>
          <button type="button" className="uiBtn sm primary" onClick={value.savePrompts}>{t("Save")}</button>
        </span>
      ) : null}
    >
      <PromptAccordion items={prompts} />
    </Section>
  );
}

// The pane: Sending and What a message reads from App's context bag
// (`value`), the prompts (`prompts`), the skills.
export function ChatPane({ value, prompts, canEdit, confirm, setStatus }) {
  return <>
    <PaneHead icon={MessageSquareIcon} title={t("Chat")} help="ai-chat" />
    <Sending value={value} />
    <WhatAMessageReads value={value} />
    <PromptsSettings value={prompts} />
    <SkillsSettings canEdit={canEdit} confirm={confirm} setStatus={setStatus} />
  </>;
}
