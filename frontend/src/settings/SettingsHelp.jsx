// Settings › Help & diagnostics: Support (Help itself, reporting a problem,
// for an admin the way to the server's log, the privacy policy, and the
// tips: whether they show, and showing them again), then what a report
// draws on, this browser's log (a LogBox section: Copy on its rule), the
// switch that traces more into it first.
import React from "react";
import { t } from "../shared/i18n/i18n.js";
import { Section, Row, Toggle } from "./SettingsKit";
import { PaneHead } from "./SettingsPaneKit";
import { LogBox } from "./LogBox.jsx";
import { useSettingsNav } from "./settingsNav.js";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { helpBus } from "../help/helpBus.js";
import { BugIcon, ChevronRightIcon, ExternalLinkIcon, HelpCircleIcon, InfoIcon, LocateIcon, RefreshIcon, ServerIcon, ShieldIcon } from "../shared/ui/Icons";

// The privacy policy (PRIVACY.md, rendered by sites/build.mjs), which the
// stores ask an app to link from inside it: under Support, for every client.
const PRIVACY_URL = "https://gammapdf.com/privacy/";

export function HelpPane({ value, tours }) {
  const nav = useSettingsNav();
  const entries = React.useMemo(() => value.sysLog
    .map((entry, index) => ({ key: index, timeMs: entry.t, text: entry.msg, tone: entry.tone })), [value.sysLog]);
  return (
    <>
      <PaneHead icon={HelpCircleIcon} title={t("Help & diagnostics")} />
      {/* The account's preference in it is Show tips, the section's tag
          its sync state. */}
      <Section title={t("Support")} scope="account" prefs={SECTION_PREFS.diagnostics["Support"]}>
        {/* Help opens beside the pane, in Settings' own column (helpBus). */}
        <Row icon={HelpCircleIcon} label={t("Help")} hint={t("Short animated guides to everything in Gamma")}>
          <button type="button" className="uiBtn sm" onClick={(event) => helpBus.open(null, null, event.currentTarget)}>{t("Open")}</button>
        </Row>
        <Row icon={BugIcon} label={t("Report a problem")} hint={t("A GitHub issue prefilled with this browser's log and the build")}
          title={t("Describe what went wrong; Gamma adds its build, your browser and the recent lines of this log and opens the bug form on GitHub for you to review before posting.")}>
          <button type="button" className="uiBtn sm" onClick={value.openReport}>{t("Report…")}</button>
        </Row>
        {/* An admin's report also carries the server's status and log
            (ReportProblem): the way to read them first. */}
        {nav?.has("server") ? (
          <Row icon={ServerIcon} label={t("Server log")} hint={t("The server's own log, with its warnings and errors")}>
            <button type="button" className="uiBtn sm" onClick={() => nav.go("server", t("Log"))}>
              {t("Open in Server")}<ChevronRightIcon size={14} />
            </button>
          </Row>
        ) : null}
        <Row icon={ShieldIcon} label={t("Privacy policy")} hint={t("What Gamma stores, what it sends and to whom, on gammapdf.com")}
          title={t("The privacy policy of the Gamma apps, the Gamma server, the browser extension and Gamma Cloud.")}>
          <a className="uiBtn sm" href={PRIVACY_URL} target="_blank" rel="noopener">
            <ExternalLinkIcon size={14} /> {t("Open")}
          </a>
        </Row>
        {/* Tips are the one-line help a feature offers by itself
            (docs/dev/onboarding.md), the `suggestTours` preference; Help
            keeps every topic either way. Show tips again forgets which
            ones were seen (the guide's resetTips, when App hands it in). */}
        <Toggle icon={InfoIcon} label={t("Show tips")} hint={t("A one-line tip the first time you do something, at most one per session")}
          checked={tours.suggestTours} onChange={tours.setSuggestTours} />
        {tours.resetTips ? (
          <Row icon={RefreshIcon} label={t("Show tips again")} hint={t("Tips you have seen or dismissed come back")}>
            <button type="button" className="uiBtn sm" onClick={() => {
              tours.resetTips();
              value.setStatus?.(t("Tips will show again."));
            }}>{t("Reset")}</button>
          </Row>
        ) : null}
      </Section>
      <LogBox
        title={t("This browser's log")}
        scope="browser"
        description={t("Since this tab opened; a problem report attaches it")}
        entries={entries}
        emptyText={t("Nothing logged since this tab opened; a problem report attaches this log")}
        copyStatus={t("Log copied.")}
        setStatus={value.setStatus}
      >
        <Toggle
          icon={LocateIcon}
          label={t("Trace reading position and sync")}
          hint={t("Adds reading-position, restore and sync events to the log")}
          title={t("Writes reading-position tracking, restore and sync events into the log below (and the browser console).")}
          checked={value.debugLog}
          onChange={value.setDebugLog}
        />
      </LogBox>
    </>
  );
}
