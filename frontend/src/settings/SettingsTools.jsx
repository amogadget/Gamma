// Settings › Tools & permissions (pane id `tools`): what the assistant may
// do and how far it goes. Tools: the master switch, then what each kind of
// chat may do and Each tool (ToolAccess.jsx). Web: where its web search
// goes (OnlineSearch.jsx) and the fetch Gamma Connector finishes. Replies:
// how one reply works, account-wide whatever the chat — the helper for
// long papers and the tool rounds it may take. The server's own search
// services, every account's, are Server › Online services'. An account
// with no connection yet is told under the master switch that none of it
// applies until one is added, with the way to Models.
import { t } from "../shared/i18n/i18n.js";
import { FormNotice, Section, Row, Toggle } from "./SettingsKit";
import { PaneHead, UnitInput } from "./SettingsPaneKit";
import { useSettingsNav } from "./settingsNav.js";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { ToolAccess } from "./ToolAccess.jsx";
import { OnlineSearchSettings } from "./OnlineSearch";
import { BookIcon, CloudDownloadIcon, RefreshIcon, SlidersIcon, SparklesIcon } from "../shared/ui/Icons";
import "./settingsTools.css";

// One row for the round limit: the number, then the switch that lifts it,
// its word before it, so the row ends in its control as every row does
// (the number waits, greyed, with its value, while it is on).
function ToolRounds({ value }) {
  const unlimited = value.toolRoundsUnlimited;
  return (
    <Row icon={RefreshIcon} label={t("Tool rounds")}
      hint={unlimited ? t("Runs until the reply is done or you stop it") : t("How many times one reply may call tools")}
      title={t("Each round-trip lets the model issue more tool calls. This is a runaway guard — actual work is separately capped at 200 changes per message. Unlimited lifts both: the assistant keeps going until it is done or you press Stop (in its chat, or in Background tasks). Every round sends the conversation again, so a long job spends more tokens with each round. A shared AI connection keeps the usual limits unless its admin set a daily allowance or you are an administrator.")}>
      <span className="setRowControls toolRounds">
        <UnitInput value={value.toolRounds} unit={t("rounds")} min={1} max={100} label={t("Tool rounds")} disabled={unlimited}
          onCommit={(raw) => {
            const n = Number.parseInt(raw, 10);
            if (Number.isFinite(n)) value.setToolRounds(Math.max(1, Math.min(100, n)));
          }} />
        <label className="toolUnlimited">
          {t("Unlimited")}
          <span className="switch">
            <input type="checkbox" checked={unlimited} aria-label={t("Unlimited rounds")}
              onChange={(event) => value.setToolRoundsUnlimited(event.target.checked)} />
            <span className="switchTrack" />
          </span>
        </label>
      </span>
    </Row>
  );
}

// `value`: App's context bag (the account's tool preferences);
// `connections`: App's masked connection list (aiKeysInfo, null while it is
// read), which says whether any connection, its own or shared, exists.
export function ToolsPane({ value, connections = null }) {
  const nav = useSettingsNav();
  const unconnected = !!connections && !(connections.providers || []).length;
  return <>
    <PaneHead icon={SlidersIcon} title={t("Tools & permissions")} help="library-agent" />
    <Section title={t("Tools")} scope="account" prefs={SECTION_PREFS.tools["Tools"]}>
      <Toggle icon={SparklesIcon} label={t("Assistant tools")}
        hint={t("Read, search and change your library")}
        title={t("The master switch for tools in every chat, here and in the chat's settings. Off keeps each chat's choices below for when you turn it on again.")}
        checked={value.agentEnabled} onChange={value.setAgentEnabled} />
      {unconnected ? (
        <FormNotice tone="info">
          {t("Tools work once you add a connection.")}{" "}
          {connections.can_edit && nav?.has("ai") ? (
            <button type="button" className="uiBtn sm" onClick={() => nav.go("ai", t("Connections"))}>{t("Add a connection")}</button>
          ) : null}
        </FormNotice>
      ) : null}
      <ToolAccess enabled={value.agentEnabled} perms={value.agentPerms} setPerms={value.setAgentPerms} />
    </Section>
    {/* The search services are the account's on the server (OnlineSearch.jsx);
        the tag holds the one profile setting, the fetch. */}
    <Section title={t("Web")} scope="account" prefs={SECTION_PREFS.tools["Web"]}>
      <OnlineSearchSettings />
      <Toggle icon={CloudDownloadIcon} label={t("Fetch blocked papers in the background")}
        hint={t("Gamma Connector tries in an unfocused tab and sends the PDF back")}
        title={t("When a publisher stops a chat's fetch with a sign-in or a bot check, the card hands it to Gamma Connector without a click: it opens the page in a tab beside this one, without taking the focus, and when your browser gets the PDF without you (you're signed in, or the check passes by itself) the PDF comes back to the chat and the tab closes. Switch to that tab and it stays open. When the page needs you — to sign in or solve a CAPTCHA — the card says so and brings the tab forward. Needs Gamma Connector in this browser.")}
        checked={value.fetchInBackground} onChange={value.setFetchInBackground} />
    </Section>
    <Section title={t("Replies")} scope="account" prefs={SECTION_PREFS.tools["Replies"]}>
      <Toggle icon={BookIcon} label={t("Read long papers with a helper")}
        hint={t("A second pass reads the document and hands back a cited answer")}
        title={t("When the answer could be anywhere in a long paper, or the same question is asked of several papers, the chat gives the job to a helper on the same connection: it reads as many pages as it needs and hands back a cited answer, so the conversation carries the answer instead of the whole document. It usually costs less than reading every page in the chat, and the reply's token line counts it. Off, the chat reads every document itself.")}
        checked={value.delegateReads} onChange={value.setDelegateReads} />
      <ToolRounds value={value} />
    </Section>
  </>;
}
