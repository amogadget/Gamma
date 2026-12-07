// Help's home (docs/dev/help.md "The Help panel"): the search and its
// results (topics, tips, shortcuts, Settings), Start here, New, the
// groups' topics and the foot.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { t, tn } from "../shared/i18n/i18n.js";
import { composing } from "../shared/lib/hotkeys.js";
import { nativeHost } from "../shared/lib/host.js";
import { IS_DESKTOP } from "../shared/lib/connector.js";
import { touchScreen } from "../shared/lib/pointer.js";
import { BookIcon, FlagIcon, KeyboardIcon, PlayIcon, SettingsIcon, ZapIcon } from "../shared/ui/Icons";
import { KeyCaps } from "../shared/ui/KeyCaps.jsx";
import { stepList } from "../shared/ui/listKeys.js";
import { FilterField } from "../settings/ScrollBox.jsx";
import { PANE_LABELS } from "../settings/settingsNavigation.js";
import { TOURS } from "../guide/tours/index.js";
import { renderInline } from "../guide/copy.jsx";
import { helpBus } from "./helpBus.js";
import { GROUPS, START_TOPIC, TOPICS, topicById, topicsOf } from "./topics.js";
import { searchHelp, tipsOf } from "./search.js";
import { newTopics } from "./whatsNew.js";
import { NewIn } from "./WhatsNewView.jsx";
import { shortcutRows } from "./HelpShortcuts.jsx";
import { GUIDE_URL, NEWS_ROW, TopicRow, openSeeded, panesFor, showOr } from "./panelKit.jsx";

// How long the result count waits for the typing to rest before it is read out.
const ANNOUNCE_MS = 500;

export function Home({ query, setQuery, searchRef, go, app, guide, keybindings }) {
  const searching = !!query.trim();
  const [note, setNote] = useState("");
  // Settings' search catalog comes with the first word typed: it is the
  // Settings dialog's, not needed for Help's home.
  const [settingsSearch, setSettingsSearch] = useState(null);
  useEffect(() => {
    if (!searching || settingsSearch) return undefined;
    let live = true;
    import("../settings/settingsSearch.js").then((mod) => { if (live) setSettingsSearch(() => mod); }).catch(() => {});
    return () => { live = false; };
  }, [searching, settingsSearch]);
  const tips = useMemo(() => tipsOf(TOURS), []);
  const shortcuts = useMemo(() => shortcutRows(keybindings, app.enterNewBlock), [keybindings, app.enterNewBlock]);
  const panes = panesFor(app);
  const results = searching ? searchHelp(query, {
    topics: [...TOPICS, NEWS_ROW], tips, shortcuts, translate: t,
    settings: settingsSearch ? (q) => settingsSearch.searchSettings(q, panes,
      { host: settingsSearch.hostCaps(nativeHost()), desktop: IS_DESKTOP, touch: touchScreen() }) : null,
  }) : null;
  // The count is read out once the typing rests.
  const [announced, setAnnounced] = useState("");
  const total = results?.total ?? 0;
  useEffect(() => {
    if (!searching) { setAnnounced(""); return undefined; }
    const timer = setTimeout(() => setAnnounced(tn("{n} result", "{n} results", total)), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searching, query, total]);
  const resultsRef = useRef(null);
  const items = () => [...(resultsRef.current?.querySelectorAll("[data-result]") || [])];
  const onSearchKey = (event) => {
    if (event.key === "Enter" && !composing(event)) {
      const first = items()[0];
      if (first) { event.preventDefault(); first.click(); }
      return;
    }
    stepList(event, searchRef.current, items());
  };

  const start = topicById(START_TOPIC);
  const firstRunDone = guide?.tourDone?.("first-run") === true;
  const fresh = useMemo(() => newTopics(TOPICS, app.version), [app.version]);
  const showTip = (tip) => showOr(guide, tip.topic, [{ anchor: tip.anchor, title: tip.text, placement: tip.placement }], null,
    t("That tip's control isn't on screen here. Open the place it's about, then press Show me again."), setNote);

  return (
    <div className="helpHome listingIn">
      <FilterField value={query} onChange={setQuery} label={t("Search help")} placeholder={t("Search help, shortcuts, settings")}
        inputRef={searchRef} className="helpSearch" onKeyDown={onSearchKey} />
      {note ? <p className="helpNote" role="status">{note}</p> : null}
      {searching ? (
        <div className="helpResults" ref={resultsRef} aria-label={t("Search results")} role="region"
          onKeyDown={(event) => { if (event.target !== searchRef.current) stepList(event, searchRef.current, items()); }}>
          <p className="helpCount srOnly" role="status">{announced}</p>
          {total ? (
            <>
              {results.topics.length ? (
                <ResultGroup label={t("Topics")}>
                  {results.topics.map((found) => <TopicRow key={found.id} topic={found} go={go} result />)}
                </ResultGroup>
              ) : null}
              {results.tips.length ? (
                <ResultGroup label={t("Tips")}>
                  {results.tips.map((tip) => (
                    <div key={tip.id} className="helpResultLine helpTip">
                      <button type="button" className="helpRow helpTipText" data-result="" data-tip={tip.id} onClick={() => go(tip.topic)}>
                        <span className="helpDisc" aria-hidden="true"><ZapIcon size={16} /></span>
                        <span className="helpRowText"><span className="helpTipWords">{renderInline(t(tip.text), keybindings)}</span></span>
                      </button>
                      {tip.anchor && guide?.show ? (
                        <button type="button" className="uiBtn sm ghost helpTipShow" onClick={() => showTip(tip)}>{t("Show me")}</button>
                      ) : null}
                    </div>
                  ))}
                </ResultGroup>
              ) : null}
              {results.shortcuts.length ? (
                <ResultGroup label={t("Shortcuts")}>
                  {results.shortcuts.map((row) => (
                    <button key={row.id} type="button" className="helpRow helpKeyRow" data-result="" data-command={row.id}
                      onClick={() => go("keyboard", row.id)}>
                      <span className="helpDisc" aria-hidden="true"><KeyboardIcon size={16} /></span>
                      <span className="helpRowText"><span className="helpRowTitle">{row.label}</span>
                        <span className="helpRowSummary">{row.group}</span></span>
                      <span className="helpKeys"><KeyCaps chord={row.keys[0]} /></span>
                    </button>
                  ))}
                </ResultGroup>
              ) : null}
              {results.settings.length ? (
                <ResultGroup label={t("Settings")}>
                  {results.settings.map((entry) => (
                    <button key={`${entry.pane}:${entry.label}`} type="button" className="helpRow" data-result="" data-setting-result={entry.pane}
                      onClick={() => app.openSettings?.(entry.pane, entry.target)}>
                      <span className="helpDisc" aria-hidden="true"><SettingsIcon size={16} /></span>
                      <span className="helpRowText"><span className="helpRowTitle">{entry.label}</span>
                        <span className="helpRowSummary">{[t(PANE_LABELS[entry.pane] || ""), entry.section].filter(Boolean).join(" › ")}</span></span>
                    </button>
                  ))}
                </ResultGroup>
              ) : null}
            </>
          ) : (
            <div className="helpEmpty">
              <p className="helpEmptyTitle">{t("Nothing matches “{query}”", { query: query.trim() })}</p>
              <p className="helpEmptyHint">
                <a href={GUIDE_URL} target="_blank" rel="noreferrer">{t("Try another word, or read the user guide ↗")}</a>
              </p>
            </div>
          )}
        </div>
      ) : (
        <>
          {start && !firstRunDone ? (
            <section className="helpGroup helpStart" aria-labelledby="help-start">
              <h3 className="helpGroupLabel" id="help-start">{t("Start here")}</h3>
              <div className="helpStartCard">
                <TopicRow topic={start} title={t("Your first paper")} summary={t("A 2-minute tour on a real paper")} go={go} />
                {app.openSeeded ? (
                  <p className="helpStartLinks">
                    <span>{t("Practise on")}</span>
                    <button type="button" className="helpLink" onClick={() => openSeeded(app, "welcome", setNote)}>{t("Welcome page")}</button>
                    <span aria-hidden="true">·</span>
                    <button type="button" className="helpLink" onClick={() => openSeeded(app, "sketchbook", setNote)}>{t("Sketchbook")}</button>
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}
          {fresh.entries.length ? <NewIn fresh={fresh} go={go} /> : null}
          {GROUPS.map((group) => (
            <section key={group.id} className="helpGroup" aria-labelledby={`help-group-${group.id}`} data-group={group.id}>
              <h3 className="helpGroupLabel" id={`help-group-${group.id}`}>{t(group.label)}</h3>
              {topicsOf(group.id).map((topic) => <TopicRow key={topic.id} topic={topic} go={go} />)}
            </section>
          ))}
          <footer className="helpFoot helpHomeFoot">
            <div className="helpFootLinks">
              {start && firstRunDone ? (
                <button type="button" className="helpFootLink" onClick={() => go(start.id)}>
                  <PlayIcon size={14} aria-hidden="true" />{t("Your first paper")}
                </button>
              ) : null}
              <button type="button" className="helpFootLink" onClick={() => go("keyboard")}>
                <KeyboardIcon size={14} aria-hidden="true" />{t("Keyboard shortcuts")}
              </button>
              <a className="helpFootLink" href={GUIDE_URL} target="_blank" rel="noreferrer">
                <BookIcon size={14} aria-hidden="true" />{t("User guide ↗")}
              </a>
              {app.reportProblem ? (
                <button type="button" className="helpFootLink" onClick={() => { helpBus.close(); app.reportProblem(); }}>
                  <FlagIcon size={14} aria-hidden="true" />{t("Report a problem…")}
                </button>
              ) : null}
            </div>
            {app.setShowTips ? (
              <label className="helpTipsSwitch">
                <span className="helpTipsText">
                  <span className="helpTipsLabel">{t("Show tips")}</span>
                  <span className="helpTipsHint">{t("A one-line tip the first time you do something, at most one per session")}</span>
                </span>
                <span className="switch">
                  <input type="checkbox" checked={!!app.showTips} aria-label={t("Show tips")} onChange={(event) => app.setShowTips(event.target.checked)} />
                  <span className="switchTrack" />
                </span>
              </label>
            ) : null}
          </footer>
        </>
      )}
    </div>
  );
}

function ResultGroup({ label, children }) {
  const id = useId();
  return (
    <section className="helpGroup helpResultGroup" aria-labelledby={id}>
      <h3 className="helpGroupLabel" id={id}>{label}</h3>
      {children}
    </section>
  );
}
