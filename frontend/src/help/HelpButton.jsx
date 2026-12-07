// The (?) that opens Help on a topic, and the "Learn more" link a pane's
// head ends its description with (docs/dev/help.md "The (?) button and
// Learn more"). Both
// are in the startup chunk (SettingsKit's rows, the vault chip), so this
// module imports only the topics' titles (titles.js), the store (helpBus)
// and its own few rules: Help itself, its clips and the topics load with
// the panel. A press opens Help on `topic`, at `part` when given; the
// button shows itself pressed while Help shows its topic.
//
// Resting on a (?) shows its hover card (HelpCard.jsx: the topic's clip,
// title and summary), which comes by import() the first time a (?) is
// pointed at or focused; that load is also the clip's prefetch, since the
// clips' index is bundled with the card. This module only decides when a
// card opens: after OPEN_MS of rest (a pointer that leaves or a Tab onward
// cancels it), at once when another card is open or closed a moment ago,
// never while Help shows the topic, never after a press until the pointer
// has left. Once open, the card decides when it goes (its safe path, its
// grace, Esc). Only a pointer that can hover asks for one, and CSS says
// which can (helpButton.css --help-card): a finger's tap opens Help.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { t } from "../shared/i18n/i18n.js";
import { helpBus } from "./helpBus.js";
import { titleOf } from "./titles.js";
import "./helpButton.css";

// The panel's id, which every (?) names as what it controls (HelpPanel).
export const HELP_PANEL_ID = "help-panel";

// A rest this long on a (?) opens its card (keyboard focus waits as long).
const OPEN_MS = 450;
// Another (?) reached this soon after a card closed opens its own at once.
const WARM_MS = 600;

// The card's module, loaded once (HelpCard.jsx), and the one card open.
let Card = null;
let loading = null;
const loadCard = () => {
  loading ||= import("./HelpCard.jsx").then((m) => { Card = m.HelpCard; return Card; }, () => { loading = null; return null; });
  return loading;
};
let openCard = null;          // the open card's button's hide()
let closedAt = -Infinity;     // when a card last closed
const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

function useShowing(topic) {
  return useSyncExternalStore(helpBus.subscribe, () => helpBus.showing(topic));
}

// When the card of the (?) in `ref` opens: `card` is null or {via}, where
// via is "pointer" or "focus", what asked for it. The calls are made once
// per button, so the open card's hide() is the same function for as long
// as the button stands.
function useCardIntent(ref, topic) {
  const [card, setCard] = useState(null);
  const topicRef = useRef(topic);
  topicRef.current = topic;
  const [intent] = useState(() => {
    const st = { timer: 0, token: 0, hushed: false, shown: false };
    const showing = () => helpBus.showing(topicRef.current);
    const cancel = () => { clearTimeout(st.timer); st.timer = 0; st.token += 1; };
    const hide = () => {
      cancel();
      if (!st.shown) return;
      st.shown = false;
      closedAt = now();
      if (openCard === hide) openCard = null;
      setCard(null);
    };
    const show = async (via) => {
      const token = st.token;
      const Loaded = Card || await loadCard();
      if (!Loaded || token !== st.token || st.shown || !ref.current?.isConnected || showing()) return;
      if (openCard && openCard !== hide) openCard();
      openCard = hide;
      st.shown = true;
      setCard({ via });
    };
    const want = (via) => {
      if (st.shown || st.hushed || showing()) return;
      cancel();
      loadCard();
      if (openCard || now() - closedAt < WARM_MS) show(via);
      else {
        const token = st.token;
        st.timer = setTimeout(() => { if (token === st.token) show(via); }, OPEN_MS);
      }
    };
    const handlers = {
      onPointerEnter: (e) => {
        // CSS says whether this pointer hovers (helpButton.css --help-card)
        if (getComputedStyle(e.currentTarget).getPropertyValue("--help-card").trim() !== "hover") return;
        want("pointer");
      },
      onPointerLeave: () => { st.hushed = false; if (!st.shown) cancel(); },
      // a press opens Help: no card comes while the pointer stays
      onPointerDown: () => { st.hushed = true; hide(); },
      onFocus: (e) => {
        // the keyboard's focus only, and not the focus Help hands back
        if (!e.currentTarget.matches(":focus-visible") || helpBus.contains(e.relatedTarget)) return;
        want("focus");
      },
      onBlur: () => { if (!st.shown) cancel(); },
    };
    const gone = () => { cancel(); if (openCard === hide) openCard = null; };
    return { hide, handlers, gone };
  });
  useEffect(() => intent.gone, [intent]);
  return { card, hide: intent.hide, handlers: intent.handlers };
}

// `topic` a help/topics id, `part` a part's index in it.
export function HelpButton({ topic, part = null, className = "" }) {
  const ref = useRef(null);
  const describedBy = useId();
  const showing = useShowing(topic);
  const { card, hide, handlers } = useCardIntent(ref, topic);
  const entry = titleOf(topic);
  const title = entry ? t(entry.title) : topic;
  const press = (e) => {
    // a (?) in a row or a header that answers presses of its own
    e.stopPropagation();
    hide();
    helpBus.open(topic, part, e.currentTarget);
  };
  // The card is the button's sibling, not its child: React would count the
  // pointer in a portal inside the button as still on the button.
  return (
    <>
      <button ref={ref} type="button" className={`helpBtn${showing ? " on" : ""} ${className}`.trim()} data-help={topic}
        data-card={card ? "" : undefined}
        aria-label={t("Help: {title}", { title })} aria-describedby={describedBy}
        aria-expanded={showing} aria-controls={HELP_PANEL_ID} onClick={press} {...handlers}>
        <span className="helpBtnDisc" aria-hidden="true">?</span>
        <span id={describedBy} className="srOnly">{entry ? t(entry.summary) : ""}</span>
      </button>
      {card && Card ? (
        <Card anchor={ref} topic={topic} part={part} via={card.via} onClose={hide}
          onOpen={() => { hide(); helpBus.open(topic, part, ref.current); }} />
      ) : null}
    </>
  );
}

// A kit's `help` prop (SettingsKit's Section, SettingsPaneKit's PaneHead,
// DialogKit's SubDialog, Widgets' DockWindow): the Help topic it opens, a
// topic id or {topic, part}.
export const helpOf = (help) => (!help ? null : typeof help === "string" ? { topic: help, part: null } : help);
export function HelpFor({ help }) {
  const of = helpOf(help);
  return of ? <HelpButton topic={of.topic} part={of.part} /> : null;
}

// "Learn more": the inline link at the end of a pane head's description,
// on `help` (helpOf). It opens Help at once; it has no card.
export function HelpLink({ help, children }) {
  const { topic, part = null } = helpOf(help);
  const showing = useShowing(topic);
  const entry = titleOf(topic);
  return (
    <button type="button" className="helpLink" data-help={topic} aria-expanded={showing} aria-controls={HELP_PANEL_ID}
      aria-label={entry ? t("Learn more: {title}", { title: t(entry.title) }) : undefined}
      onClick={(e) => { e.stopPropagation(); helpBus.open(topic, part, e.currentTarget); }}>
      {children || t("Learn more")}
    </button>
  );
}
