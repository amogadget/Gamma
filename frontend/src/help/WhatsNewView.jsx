// What came in Gamma lately, in the Help panel (docs/dev/help.md "What's
// new"): New in {version} on Help's home, and the What's new view; the
// entries are help/whatsNew.js's.
import { useMemo, useRef } from "react";
import { t } from "../shared/i18n/i18n.js";
import { ChevronRightIcon, SparklesIcon } from "../shared/ui/Icons";
import { WHATS_NEW, helpBus } from "./helpBus.js";
import { topicClip } from "./clipIndex.js";
import { Clip } from "./Clip.jsx";
import { TOPICS } from "./topics.js";
import { newTopics, whatsNewOf } from "./whatsNew.js";
import { TopicDisc, useMostInView, useTitleUnder } from "./panelKit.jsx";

// New in {version}: a card for each of the newest entries, and the way to
// all of them, What's new.
export function NewIn({ fresh, go }) {
  return (
    <section className="helpGroup helpNew" aria-labelledby="help-new">
      <h3 className="helpGroupLabel" id="help-new">{t("New in {version}", { version: fresh.version })}</h3>
      <NewCards entries={fresh.entries} go={go} />
      <button type="button" className="helpLink helpNewAll" onClick={() => go(WHATS_NEW)}>{t("See what's new")}</button>
    </section>
  );
}

// What's new: what came since the version this account had seen, when Help
// opened by itself on it (`seen`), else what Help's home calls new, with
// the running version in its title; a foot back to Help's home, or closed.
export function WhatsNew({ seen, version, go, bodyRef, onTitleUnder }) {
  const titleRef = useRef(null);
  useTitleUnder(titleRef, bodyRef, onTitleUnder);
  const fresh = useMemo(() => (seen ? { version, entries: whatsNewOf(TOPICS, seen, version) } : newTopics(TOPICS, version, Infinity)),
    [seen, version]);
  const named = version || fresh.version;
  return (
    <article className="helpTopic helpWhatsNew listingIn" data-view={WHATS_NEW}>
      <header className="helpTopicHead">
        <span className="helpDisc" data-tone="accent" aria-hidden="true"><SparklesIcon size={16} /></span>
        <h2 className="helpTopicTitle" tabIndex={-1} ref={titleRef}>
          {named ? t("What's new in Gamma {version}", { version: named }) : t("What's new")}
        </h2>
      </header>
      {fresh.entries.length ? <NewCards entries={fresh.entries} go={go} />
        : <p className="helpSummary">{t("Nothing new to show in this version.")}</p>}
      <footer className="helpFoot helpNewsFoot">
        <button type="button" className="uiBtn" onClick={() => go(null)}>{t("All of Help")}</button>
        <button type="button" className="uiBtn primary" onClick={helpBus.close}>{t("Done")}</button>
      </footer>
    </article>
  );
}

// A card per entry (a topic, or the part of one that came in), its clip
// looping, one playing at a time (the one most in view), the others
// resting on their finished picture. Pressed, it opens the topic at that
// part.
function NewCards({ entries, go }) {
  const boxRef = useRef(null);
  const active = useMostInView(boxRef, ".helpNewCard .helpStage", entries.length);
  return (
    <div className="helpNewCards" ref={boxRef}>
      {entries.map(({ topic, part }, i) => {
        const came = part == null ? null : topic.parts[part];
        const clip = topicClip(topic, part);
        return (
          <button key={`${topic.id}:${part ?? ""}`} type="button" className="helpNewCard" data-topic={topic.id}
            data-part={part ?? undefined} data-index={i} onClick={() => go(topic.id, null, part)}>
            {clip ? (
              <span className="helpStage clipStage">
                <Clip id={clip} mode={active === i ? "loop" : "still"} playing={active === i} />
              </span>
            ) : null}
            <span className="helpNewLine">
              {clip ? null : <TopicDisc topic={topic} />}
              <span className="helpNewText">
                <span className="helpRowTitle">{t(came ? came.title : topic.title)}</span>
                <span className="helpNewSummary">{t(topic.summary)}</span>
              </span>
              <ChevronRightIcon size={16} className="helpNewGo" aria-hidden="true" />
            </span>
          </button>
        );
      })}
    </div>
  );
}
