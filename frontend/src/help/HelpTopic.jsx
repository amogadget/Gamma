// A topic in the Help panel (docs/dev/help.md "The Help panel"): its title
// and summary, what it needs, its actions (at most one primary, one
// secondary), then its parts, each a clip on its stage with the steps it
// plays; the keyboard topic lists the shortcuts instead.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../shared/i18n/i18n.js";
import { BookIcon, CheckIcon, MinusIcon, PauseIcon, PlayIcon, RefreshIcon } from "../shared/ui/Icons";
import { IconSwap } from "../shared/ui/MotionWidgets.jsx";
import { reducedMotion } from "../shared/ui/motion.js";
import { PANE_LABELS, resolveSettingsPane } from "../settings/settingsNavigation.js";
import { TOURS } from "../guide/tours/index.js";
import { renderInline } from "../guide/copy.jsx";
import { helpBus } from "./helpBus.js";
import { CLIPS } from "./clipIndex.js";
import { Clip } from "./Clip.jsx";
import { topicById } from "./topics.js";
import { Shortcuts } from "./HelpShortcuts.jsx";
import { SEEDED, TopicDisc, guideLink, openSeeded, panesFor, showOr, useMostInView, useTitleUnder } from "./panelKit.jsx";

export function TopicView({ topic, guide, keybindings, app, go, bodyRef, onTitleUnder, landing }) {
  const [note, setNote] = useState("");
  const titleRef = useRef(null);
  useTitleUnder(titleRef, bodyRef, onTitleUnder);

  // A tour the topic starts: the first tour is taken, a setup guide set up.
  const startTour = () => {
    if (guide?.start?.(topic.tour)) helpBus.close();
    else setNote(t("The tour can't start here. Open the library, then try again."));
  };
  // Show me rings the real control; hidden where the topic's
  // `show.requires` cannot hold (the desktop app), and when it cannot
  // start here it says why.
  const showSteps = topic.show?.steps || [];
  const requires = topic.show?.requires || null;
  const canShowHere = !!guide?.show && showSteps.length > 0 && (!requires || app.meets?.(requires) !== false);
  const showMe = () => showOr(guide, topic.id, showSteps, requires,
    topic.show?.missing ? t(topic.show.missing) : t("It isn't on screen here. Open the place it's about, then press Show me again."), setNote);
  const primary = topic.tour
    ? { label: TOURS[topic.tour]?.setup ? t("Set it up") : t("Take the tour"), run: startTour }
    : canShowHere ? { label: t("Show me"), run: showMe } : null;
  // At most one secondary action: practice where there is a page for it,
  // else the topic's Settings: a pane this account may open, and not the
  // one Settings already shows beside Help.
  const paneId = topic.settings ? resolveSettingsPane(topic.settings) : null;
  const pane = paneId && paneId !== app.settingsPane && panesFor(app).includes(paneId) ? PANE_LABELS[paneId] : null;
  const secondary = topic.tryIt && app.openSeeded
    ? { label: t(SEEDED[topic.tryIt].tryIt), run: () => openSeeded(app, topic.tryIt, setNote) }
    : pane && app.openSettings ? { label: t("Open Settings › {pane}", { pane: t(pane) }), run: () => app.openSettings(topic.settings) } : null;

  const needs = (topic.needs || []).filter((need) => need?.text);
  const related = (topic.related || []).map((id) => topicById(id)).filter(Boolean);
  return (
    <article className="helpTopic listingIn" data-topic={topic.id}>
      <header className="helpTopicHead">
        <TopicDisc topic={topic} tone="accent" />
        <h2 className="helpTopicTitle" tabIndex={-1} ref={titleRef}>{t(topic.title)}</h2>
      </header>
      <p className="helpSummary">{t(topic.summary)}</p>
      {needs.length ? (
        <ul className="helpNeeds" aria-label={t("What it needs")}>
          {needs.map((need, i) => {
            // the line's fact (triggers.js needHolds): true, false, or
            // undefined where this client cannot know it, and the line is
            // then neither
            const met = need.fact ? app.holds?.(need.fact) : undefined;
            return (
              <li key={i} className="helpNeed" data-met={met === true ? "yes" : met === false ? "no" : "unknown"}>
                <span className="helpNeedMark" aria-hidden="true">
                  {met === true ? <CheckIcon size={14} /> : met === false ? <MinusIcon size={14} /> : <span className="helpNeedDot" />}
                </span>
                <span className="helpNeedText">
                  {met === undefined ? null : <span className="srOnly">{met ? t("Ready:") : t("Not yet:")} </span>}
                  {t(need.text)}
                  {met === false && need.fix ? <NeedFix fix={need.fix} app={app} /> : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {primary || secondary ? (
        <div className="helpActions">
          {primary ? <button type="button" className="uiBtn primary" onClick={primary.run}>{primary.label}</button> : null}
          {secondary ? <button type="button" className="uiBtn" onClick={secondary.run}>{secondary.label}</button> : null}
        </div>
      ) : null}
      {note ? <p className="helpNote" role="status">{note}</p> : null}
      {topic.shortcuts ? <Shortcuts keybindings={keybindings} enterNewBlock={app.enterNewBlock} landing={landing} bodyRef={bodyRef} />
        : <Parts topic={topic} keybindings={keybindings} />}
      <footer className="helpFoot">
        <a className="helpFootLink" href={guideLink(topic)} target="_blank" rel="noreferrer">
          <BookIcon size={14} aria-hidden="true" />{t("User guide ↗")}
        </a>
        {related.length ? (
          <nav className="helpRelated" aria-label={t("Related topics")}>
            <span className="helpRelatedLabel">{t("Related")}</span>
            {related.map((other) => (
              <button key={other.id} type="button" className="helpChip" data-topic={other.id} onClick={() => go(other.id)}>
                {t(other.title)}
              </button>
            ))}
          </nav>
        ) : null}
      </footer>
    </article>
  );
}

// An unmet need's fix: a link out ("Get it ↗") or a Settings pane.
function NeedFix({ fix, app }) {
  if (fix.url) {
    return <> · <a className="helpLink" href={fix.url} target="_blank" rel="noreferrer">{fix.text ? t(fix.text) : t("Get it ↗")}</a></>;
  }
  if (fix.settings && app.openSettings) {
    const pane = PANE_LABELS[resolveSettingsPane(fix.settings)];
    return (
      <> · <button type="button" className="helpLink" onClick={() => app.openSettings(fix.settings)}>
        {fix.text ? t(fix.text) : t("Open Settings › {pane}", { pane: t(pane || "") })}
      </button></>
    );
  }
  return null;
}

// The parts: only the clip most in view plays.
function Parts({ topic, keybindings }) {
  const boxRef = useRef(null);
  const inView = useMostInView(boxRef, ".helpPart .helpStage", topic.parts.length);
  // A part pressed (its control, a step) is the one that plays, until the
  // scroll brings another one further into view.
  const [chosen, setChosen] = useState(null);
  useEffect(() => { setChosen(null); }, [inView]);
  const active = chosen ?? inView;
  return (
    <div className="helpParts" ref={boxRef}>
      {topic.parts.map((part, i) => (
        <Part key={`${part.clip}-${i}`} part={part} index={i} active={active === i} choose={() => setChosen(i)} keybindings={keybindings} />
      ))}
    </div>
  );
}

// One part: the clip on its stage with its control (Pause / Play /
// Replay), its title, and its steps lit by the part's clock. The clip
// rests on its finished picture until it is first the part most in view;
// it then plays three loops and rests again, with Replay. Pressing a step
// plays the clip from that step's beat; Replay plays it from 0.
function Part({ part, index, active, choose, keybindings }) {
  const clip = CLIPS[part.clip];
  const clipRef = useRef(null);
  const reduced = reducedMotion();
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false); // paused by its control
  const [ended, setEnded] = useState(false);
  // A seek asked for ({at, n}: n tells a press from the one before), made
  // once the clip has rendered playing.
  const [seekTo, setSeekTo] = useState(null);
  useEffect(() => {
    if (active && !started && !reduced && clip) setStarted(true);
  }, [active, started, reduced, clip]);
  useLayoutEffect(() => {
    if (seekTo) clipRef.current?.seek(seekTo.at);
  }, [seekTo]);
  const seekFrom = (at) => {
    setStarted(true);
    setEnded(false);
    setSeekTo((last) => ({ at, n: (last?.n || 0) + 1 }));
  };

  const playing = started && active && !paused && !ended;
  const control = !clip ? null : reduced || ended || !started
    ? { label: started && (ended || reduced) ? t("Replay") : t("Play animation"), icon: started ? "replay" : "play" }
    : playing ? { label: t("Pause animation"), icon: "pause" } : { label: t("Play animation"), icon: "play" };
  const press = () => {
    choose();
    // Under reduced motion the control is always Replay: it never pauses.
    if (playing && !reduced) { setPaused(true); return; }
    setPaused(false);
    if (reduced || ended) seekFrom(0);
    else setStarted(true);
  };
  // The beat each step lights at (the clip's data-beats, by the step's
  // index into them), and the next one's, where it goes out.
  const beats = clip?.beats || [];
  const at = (step) => (Number.isInteger(step?.beat) && beats[step.beat] != null ? beats[step.beat] : null);
  const steps = part.steps || [];
  const seek = (step) => {
    choose();
    setPaused(false);
    seekFrom(at(step) ?? 0);
  };
  return (
    <section className="helpPart clipClock" data-part={index} data-index={index} aria-labelledby={`${part.clip}-${index}-title`}
      data-playing={playing ? "" : undefined}>
      {clip ? (
        <div className="helpStage clipStage">
          <Clip id={part.clip} mode={started ? "part" : "still"} clock="parent" playing={playing} ref={clipRef}
            onEnd={() => setEnded(true)} />
          <button type="button" className="clipCtl" aria-label={control.label} title={control.label} onClick={press}>
            {control.icon === "replay" ? <RefreshIcon size={14} />
              : <IconSwap swap={control.icon === "pause"} from={<PlayIcon size={14} />} to={<PauseIcon size={14} />} />}
          </button>
        </div>
      ) : null}
      <h3 className="helpPartTitle" id={`${part.clip}-${index}-title`}>{t(part.title)}</h3>
      <ol className="helpSteps">
        {steps.map((step, j) => {
          const from = clip ? at(step) : null;
          const next = from == null ? null : steps.slice(j + 1).map(at).find((s) => s != null && s > from) ?? clip.len;
          return (
            <li key={j} className="helpStep" data-beat={from == null ? undefined : step.beat}
              style={from == null ? undefined : { "--m-at": from, "--m-next": next }}>
              <button type="button" className="helpStepBtn" onClick={() => seek(step)} disabled={!clip}>
                <span className="helpStepNum" aria-hidden="true">{j + 1}</span>
                <span className="helpStepText">{renderInline(t(step.text), keybindings)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
