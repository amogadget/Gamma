// The guide engine: which tour is running and at which step, how a step
// advances (Next, or the step's event firing — a light step keeps Next and
// its event only ticks it; a setup guide's waits for it), demo steps that
// act on the UI themselves (`do: [...]`), which triggered tour or hint is
// offered (guide/triggers.js), and where progress is kept. The overlay only
// renders what this hook says, scenes included (guide/scene.js); anchors
// are resolved by id. docs/dev/onboarding.md.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ANCHORS, anchorElement } from "./anchors.js";
import { guideEvents, eventMatches } from "./events.js";
import { TOURS } from "./tours/index.js";
import { previewHighlight } from "./previewHighlight.js";
import { previewArea } from "./previewArea.js";
import { typeDemoNote } from "./typeDemoNote.js";
import { answersOffer, canOffer, canStartTour, createGuideProgress, createGuideTicks, factsMatch, firstShownStep, guideStorage, needHolds,
  retiresOffer, runSteps, setupDone, setupIndex, setupTicks, showTour, triggerMatches } from "./triggers.js";
import { helpBus } from "../help/helpBus.js";
import { createRunLog, madeItems, recordEvent } from "./finish.js";
import { t, T } from "../shared/i18n/i18n.js";
import { chordLabel } from "../shared/lib/hotkeys.js";
import { arriving } from "../shared/ui/motion.js";

const VARS_KEY = "gamma-guide-vars"; // {name: value} overriding a tour's vars (tests, demos)
const ANCHOR_WAIT_MS = 4000;
const EVENT_WAIT_MS = 90000;         // a paper download can take a while

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readVars() {
  try { return JSON.parse(localStorage.getItem(VARS_KEY) || "{}") || {}; } catch { return {}; }
}
const fill = (text, vars) => String(text ?? "").replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

async function waitAnchor(id, timeout = ANCHOR_WAIT_MS) {
  const started = performance.now();
  for (;;) {
    const el = anchorElement(id);
    // a row in a popover still growing in is not yet where it will stand
    // (motion.css): the demo's pointer goes to where it lands
    if (el) { await Promise.all(arriving(el).map((a) => a.finished.catch(() => {}))); return el; }
    if (performance.now() - started > timeout) throw new Error(`anchor "${id}" not found`);
    await sleep(50);
  }
}

// Resolves on a matching event — including one already in `seen`, the
// events that fired since the demo step began (the thing an action triggers
// can finish before the next action starts waiting for it).
function waitEvent(spec, seen, timeout = EVENT_WAIT_MS) {
  const early = seen.find(([name, payload]) => eventMatches(spec, name, payload));
  if (early) return Promise.resolve(early[1]);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error(`timed out waiting for ${spec.event}`)); }, timeout);
    const off = guideEvents.subscribe((name, payload) => {
      if (eventMatches(spec, name, payload)) { clearTimeout(timer); off(); resolve(payload); }
    });
  });
}

// React-controlled inputs only notice a value set through the native setter
// followed by an input event.
function setInputValue(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const centerOf = (el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; };
// Where the pointer waits while it types into a field: off the text, at the
// field's left edge just below it — or above it when the field is at the
// bottom of the window (the chat composer).
const belowField = (el) => {
  const b = el.getBoundingClientRect();
  return { x: b.left + 4, y: b.bottom + 36 > innerHeight ? b.top - 32 : b.bottom + 6 };
};

// The demo vocabulary. Each action moves the spotlight (and the pointer) to
// the element it acts on, waits a beat so the eye can follow, then acts.
async function runAction(action, vars, live, cancelled, seen, onCleanup, services) {
  const check = () => { if (cancelled()) throw new Error("cancelled"); };
  if (action.previewHighlight) return previewHighlight(live, cancelled, onCleanup);
  if (action.previewArea) return previewArea(live, cancelled, onCleanup, { find: services.findEquation, services });
  if (action.note) return typeDemoNote(t(action.note), services.prepareNote, live, cancelled);
  if (action.wait) { await sleep(action.wait); return; }
  if (action.waitFor) { await waitEvent(action.waitFor, seen, action.timeout); return; }
  if (action.click) {
    const el = await waitAnchor(action.click);
    live({ anchor: action.click, cursor: centerOf(el) });
    await sleep(550); check();
    live({ anchor: action.click, cursor: { ...centerOf(el), pressed: true } });
    el.click();
    await sleep(350);
    return;
  }
  if (action.type) {
    const el = await waitAnchor(action.type);
    const text = fill(t(action.text), vars);
    live({ anchor: action.type, cursor: belowField(el) });
    await sleep(450); check();
    el.focus();
    live({ anchor: action.type, cursor: { ...belowField(el), faded: true } }); // the typed text stays readable
    let value = "";
    for (const ch of text) {
      check();
      value += ch;
      setInputValue(el, value);
      await sleep(action.speed ?? 28);
    }
    await sleep(300);
    live({ anchor: action.type, cursor: belowField(el) });
    return;
  }
  if (action.press) {
    const el = action.on ? await waitAnchor(action.on) : document.activeElement;
    // The key shows as a cap beside the pointer while it is pressed.
    const at = action.on ? belowField(el) : null;
    if (at) live({ anchor: action.on, cursor: { ...at, modifier: chordLabel(action.press) } });
    const init = { key: action.press, code: action.press, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent("keydown", init));
    el.dispatchEvent(new KeyboardEvent("keyup", init));
    await sleep(at ? 600 : 200);
    if (at) live({ anchor: action.on, cursor: at });
    return;
  }
  throw new Error(`unknown action ${JSON.stringify(action)}`);
}

// Reveal an anchor inside a closed surface: click through its registered
// `open` path, skipping the parts that are already open.
async function revealAnchor(id, cancelled) {
  const path = ANCHORS[id]?.open || [];
  for (let i = 0; i < path.length; i++) {
    if (cancelled() || anchorElement(id)) return;
    if (anchorElement(path[i + 1] || id)) continue;
    const el = await waitAnchor(path[i]).catch(() => null);
    if (!el || cancelled()) return;
    el.click();
    await sleep(150);
  }
}

// Where a triggered tour's offer points: its own `offerAnchor` when the
// first step sits inside a surface that may be closed, else that step's.
// `offerAnchor: null` keeps it in the corner (a setup guide's first step in a
// Settings pane that is closed).
const offerAnchor = (tour) => ("offerAnchor" in tour ? tour.offerAnchor : tour.steps[0]?.anchor) || null;
const TRIGGERED = Object.values(TOURS).filter((tour) => tour.trigger);
const TRIGGER_EVENTS = new Set(TRIGGERED.flatMap((tour) => [tour.trigger.event, tour.trigger.doneOn?.event, tour.trigger.answeredBy?.event])
  .filter(Boolean));
// Setup guides (guide/triggers.js): their steps tick from these events wherever the user is.
const SETUP = Object.values(TOURS).filter((tour) => tour.setup);
// The tips: Settings › Help & diagnostics › Show tips again forgets them.
const HINTS = Object.values(TOURS).filter((tour) => tour.hint);
const SETTLE_MS = 3000; // state-triggered offers wait for the app to settle after load

// enabled: the guide may run at all (signed in, not a share view). suggest:
// the account's "Show tips" preference (`suggestTours`) — off, nothing is
// offered by itself; Help still starts every tour. facts: what App knows
// (view, hasPdf, demo…), matched against `requires`. services: App's hands —
// openSettings(pane) and openHelp(topic, part) serve the finish card's
// tiles, a tip's Learn more and a Show me's Back to Help (Help:
// help/helpBus.js), runCommand(id) runs an app/appCommands.js command (a
// Show me step's `open`), plus the demo helpers. tidy: closes App's transient
// popovers when a step needs none of them. synced: the account's copy of the
// progress (App's `tourProgress` preference) as {value, set, ready}, ready
// once the profile has loaded.
export function useGuide({ enabled = true, suggest = true, scope = "", synced = null, facts = {}, services = {}, tidy } = {}) {
  const servicesRef = useRef(services);
  servicesRef.current = services;
  // done: acknowledge the user's action before automatically advancing.
  // finishing: past the last step, the tour's finish card is up.
  const [run, setRun] = useState(null); // { tour, scope, steps, index, done, finishing? } | null
  // What the running tour made, for its finish card (guide/finish.js).
  const log = useRef(null);
  const [offer, setOffer] = useState(null); // { tour, scope } | null
  // Progress lives in localStorage and the account's synced copy, or only in
  // sessionStorage on a demo server (facts.demo): every visit there starts
  // fresh. The copy is updated after the state change that wrote it.
  const demo = !!facts.demo;
  const syncedRef = useRef(synced);
  syncedRef.current = synced;
  const progress = useRef(null);
  const ticks = useRef(null); // a setup guide's checklist, kept beside its progress
  const progressDemo = useRef(demo);
  if (!progress.current || progressDemo.current !== demo) {
    progress.current = createGuideProgress(guideStorage(demo), demo ? null : {
      get: () => (syncedRef.current?.ready ? syncedRef.current.value : null),
      set: (fn) => queueMicrotask(() => { if (syncedRef.current?.ready) syncedRef.current.set(fn); }),
    });
    ticks.current = createGuideTicks(guideStorage(demo));
    progressDemo.current = demo;
  }
  // Bumped when a setup guide's step is ticked, so its checklist redraws.
  const [tickCount, setTickCount] = useState(0);
  useEffect(() => {
    if (!enabled || !scope || !SETUP.length) return undefined;
    return guideEvents.subscribe((name, payload) => {
      let added = false;
      for (const tour of SETUP) {
        const ids = setupTicks(tour, { name, payload });
        if (ids.length && ticks.current.add(tour, scope, ids)) added = true;
      }
      if (added) setTickCount((n) => n + 1);
    });
  }, [enabled, scope]);
  // What only this browser knows goes up to the account's copy once it has
  // loaded, and again if a sync replaced it without those entries.
  const syncedReady = !!synced?.ready;
  useEffect(() => {
    if (enabled && scope && syncedReady && !demo) progress.current.seed(Object.values(TOURS), scope);
  }, [enabled, scope, syncedReady, synced?.value, demo]);
  // Synchronously reserves the one guide surface: "running" | "offered" | null.
  const activity = useRef(null);
  // One automatic offer per page load, whatever becomes of it.
  const offeredThisLoad = useRef(false);
  const seen = useRef(new Map()); // tour id → its trigger's events this page load
  const [settled, setSettled] = useState(false);
  // live: what a demo step is doing right now — the anchor it acts on, the
  // pointer's position, whether actions are still running.
  const [live, setLive] = useState({ anchor: null, cursor: null, busy: false });
  const factsRef = useRef(facts);
  factsRef.current = facts;

  // Steps whose `requires` don't hold are dropped from this run (runSteps).
  const steps = run?.steps || [];
  // A step may name the phone layout's own control for the same thing
  // (`phoneAnchor`, as `bodyTouch` words the copy for touch): the server bar
  // row sits in the View menu, whose button a phone — an iPad held upright
  // among them — has not got, so the card points at More there.
  const present = (id) => !!anchorElement(id);
  const stepsFor = (tour) => runSteps(tour, factsRef.current);
  // The step a run would open on (triggers.js firstShownStep). None means
  // the tour has nothing to show here (its steps optional and their anchors
  // missing), so it is neither listed nor offered.
  const firstShown = (tour) => firstShownStep(stepsFor(tour), present);
  // Settings closes before a run, unless the step it opens on is in a
  // Settings pane: Help docked in Settings can start a tour (a topic's Take
  // the tour) or a Show me, whose steps would otherwise run behind it.
  const leaveSettingsFor = (steps) => {
    if (!ANCHORS[firstShownStep(steps, present)?.anchor]?.settings) servicesRef.current.closeSettings?.();
  };

  const start = useCallback((tourId) => {
    const tour = TOURS[tourId];
    if (!tour) { console.warn(`guide: no tour "${tourId}"`); return false; }
    if (!enabled || tour.hint || !factsMatch(tour.requires, factsRef.current)) return false;
    // A run opens on its first real step: the intro is the offer's (the
    // welcome deck), and whoever starts a tour by name asked for the tour.
    // A setup guide opens on its first step not done yet.
    const steps = stepsFor(tour).filter((s) => !s.intro);
    const index = tour.setup ? setupIndex(steps, ticks.current.read(tour, scope)) : 0;
    if (!steps.length || index < 0 || index >= steps.length) return false;
    leaveSettingsFor(steps.slice(index));
    activity.current = "running";
    log.current = createRunLog();
    setOffer(null);
    setRun({ tour, scope, steps, index, done: false });
    progress.current.write(tour, scope, { state: "running", step: index });
    return true;
  }, [enabled, scope]);

  // Can this tour (a TOURS entry, or a topic's show) start where the user
  // is? What Help offers to start: its prerequisites hold and its first
  // step's anchor (or the control that reveals it) is on screen — or the
  // run brings up its own surface (triggers.js canStartTour). An optional
  // first step whose anchor is missing would be passed over, so the step
  // after it counts (a PDF without a table of contents). Reads the page:
  // call it while rendering.
  const canStart = (tour) => canStartTour(tour, { enabled, facts: factsRef.current, present, anchors: ANCHORS });

  // A Help topic's Show me (docs/dev/help.md): its `show.steps` run as a
  // transient tour (triggers.js showTour), steps `${topic}/${i}`. It keeps
  // nothing — no progress, no ticks — and is never listed or offered.
  // Before it starts Settings closes (leaveSettingsFor), and Help closes
  // at once (its leaving copy rings nothing
  // over: GuideOverlay's covered()). A tour left running for it counts as
  // left. Returns whether it started; Help says the show's `missing` if not.
  const show = useCallback((topicId, showSteps, requires = null) => {
    const tour = showTour(topicId, showSteps, requires);
    if (!canStart(tour)) return false;
    const steps = stepsFor(tour);
    leaveSettingsFor(steps);
    helpBus.close();
    activity.current = "running";
    log.current = null;
    setOffer(null);
    setRun((r) => {
      if (r && !r.transient && !r.finishing) progress.current.write(r.tour, r.scope, { state: "dismissed", step: r.index });
      return { tour, scope, steps, index: 0, done: false, transient: true };
    });
    return true;
  }, [enabled, scope]);

  // A transient run (a Help topic's Show me) keeps nothing: leaving it, or
  // finishing it, writes no progress.
  const stop = useCallback((state) => {
    setRun((r) => {
      // Closing the finish card keeps the "done" recorded when it opened.
      if (r && !r.finishing && !r.transient) progress.current.write(r.tour, r.scope, { state, step: r.index });
      return null;
    });
    activity.current = null;
  }, []);

  // The step whose demo was skipped: on a step that also invites a try
  // (`do` and `advanceOn`), Skip stops watching and hands over.
  const [skippedDemo, setSkippedDemo] = useState(null);
  // Moves on from step `from`, or from wherever the run is (null): a pass-over
  // the engine scheduled for one step never moves a later one.
  // Past the last step the tour is done; one with a `finishCard` shows it
  // (still "running", so nothing else is offered meanwhile).
  // A setup guide passes over the steps already done, and a step of it that
  // only explains is done once read (Next); one with an event is done by
  // the event, and skipping it leaves it to come back to.
  const advance = useCallback((from = null) => {
    setSkippedDemo(null);
    setRun((r) => {
      if (!r || (from !== null && r.index !== from)) return r;
      if (r.finishing) { activity.current = null; return null; }
      const read = r.tour.setup && r.steps[r.index];
      if (read && !read.advanceOn && ticks.current.add(r.tour, r.scope, [read.id])) queueMicrotask(() => setTickCount((n) => n + 1));
      const to = r.tour.setup ? setupIndex(r.steps, ticks.current.read(r.tour, r.scope), r.index) : r.index + 1;
      if (to < 0 || to >= r.steps.length) {
        if (r.transient) { activity.current = null; return null; }
        progress.current.write(r.tour, r.scope, { state: "done" });
        if (r.tour.finishCard) return { ...r, finishing: true, done: false };
        activity.current = null;
        return null;
      }
      return { ...r, index: to, done: false };
    });
  }, []);
  const next = useCallback(() => advance(), [advance]);

  const back = useCallback(() => {
    setSkippedDemo(null);
    setRun((r) => (r && r.index > 0 ? { ...r, index: r.index - 1, done: false } : r));
  }, []);
  // A setup guide's checklist goes to any of its steps.
  const goTo = useCallback((i) => {
    setSkippedDemo(null);
    setRun((r) => (r && !r.finishing && i >= 0 && i < r.steps.length ? { ...r, index: i, done: false } : r));
  }, []);

  const dismiss = useCallback(() => stop("dismissed"), [stop]);
  // A Show me's last card: Back to Help reopens Help on its topic (Settings,
  // if the show closed it, stays closed).
  const backToHelp = useCallback(() => {
    const topic = run?.transient ? run.tour.id : null;
    stop("done");
    servicesRef.current.openHelp?.(topic);
  }, [run, stop]);

  const closeOffer = useCallback((state) => {
    setOffer((o) => {
      if (o) progress.current.write(o.tour, o.scope, { state });
      return null;
    });
    activity.current = null;
  }, []);
  const dismissOffer = useCallback(() => closeOffer("dismissed"), [closeOffer]);
  // A hint's card is the whole guide: accepting it is finishing it.
  const acceptOffer = useCallback(() => {
    if (!offer) return;
    if (offer.tour.hint) closeOffer("done");
    else start(offer.tour.id);
  }, [offer, start, closeOffer]);
  // A tip's Learn more (its `topic`): the tip is settled, as Got it settles
  // it, and Help opens on the topic.
  const learnMore = useCallback(() => {
    const topic = offer?.tour.hint ? offer.tour.topic : null;
    if (!topic) return;
    closeOffer("done");
    servicesRef.current.openHelp?.(topic);
  }, [offer, closeOffer]);
  // Settings › Help & diagnostics › Show tips again: every tip's progress
  // is forgotten (this browser and the account's copy), so each may come
  // again, still at most one a page load. Tours keep theirs.
  const resetTips = useCallback(() => {
    if (scope) progress.current.clear(HINTS, scope);
  }, [scope]);
  // The welcome deck's ways in: "tour" is its Start, the tour; "page" opens
  // the seeded Welcome page (App's openWelcome service), which answers the
  // offer, so the tour is not offered again. The deck was this load's one
  // offer; going to the Welcome page hands the load back to the tips, so
  // the first thing done there may offer its own.
  const welcomeAction = useCallback((id) => {
    if (id === "tour") { acceptOffer(); return; }
    closeOffer("done");
    offeredThisLoad.current = false;
    // Browse Help: the deck answered, Help opens on its home.
    if (id === "help") { servicesRef.current.openHelp?.(null); return; }
    servicesRef.current.openWelcome?.();
  }, [acceptOffer, closeOffer]);

  // Help's What's new (help/useWhatsNew.js) takes this load's one automatic
  // surface, as an offer would: once the state offers have had their moment
  // (settled), when none was made this load and nothing of the guide's, nor
  // Settings or Help, is up. → whether it took it.
  const claimLoad = useCallback(() => {
    if (!enabled || !settled || offeredThisLoad.current || activity.current || factsRef.current.guideAvailable === false) return false;
    offeredThisLoad.current = true;
    return true;
  }, [enabled, settled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [enabled]);

  // Offers: an event is considered once, right after it happened — never
  // queued behind another guide; state triggers whenever the facts change.
  const consider = useCallback((event) => {
    if (!enabled || !scope) return;
    const current = factsRef.current;
    if (event) {
      // A shown card answered by the move it asks for (the menu it points
      // at, opened) goes as done, so it never covers what that move opens.
      setOffer((o) => {
        if (!o || !answersOffer(o.tour, event)) return o;
        progress.current.write(o.tour, o.scope, { state: "done" });
        activity.current = null;
        return null;
      });
      for (const tour of TRIGGERED) {
        if (retiresOffer(tour, event)) {
          const state = progress.current.read(tour, scope)?.state;
          if (!state || state === "offered") progress.current.write(tour, scope, { state: "done" });
          setOffer((o) => { if (o?.tour !== tour) return o; activity.current = null; return null; });
        }
        if (triggerMatches(tour, event) && factsMatch(tour.requires, current)) {
          seen.current.set(tour.id, (seen.current.get(tour.id) || 0) + 1);
        }
      }
    }
    if (offeredThisLoad.current || activity.current || current.guideAvailable === false) return;
    if (!event && !settled) return;
    // A setup guide the last load left running comes back as a card in the
    // corner, whether or not tours are suggested: the user started it.
    const resumed = !event && SETUP.find((tour) => progress.current.read(tour, scope)?.state === "running" && canStart(tour));
    if (resumed) {
      offeredThisLoad.current = true;
      activity.current = "offered";
      setOffer({ tour: resumed, scope, resume: true });
      return;
    }
    if (!suggest) return;
    const tour = TRIGGERED.find((candidate) => canOffer(candidate, {
      facts: current, progress: progress.current.read(candidate, scope), event, seen: seen.current.get(candidate.id) || 0,
    }) && (candidate.hint || !!firstShown(candidate)));
    if (!tour) return;
    offeredThisLoad.current = true;
    activity.current = "offered";
    progress.current.write(tour, scope, { state: "offered" });
    setOffer({ tour, scope });
  }, [enabled, suggest, scope, settled]);
  // An event is judged after the render it came with, so the facts include
  // what the same action changed (a new share link, then "share.created").
  const [pending, setPending] = useState([]);
  useEffect(() => guideEvents.subscribe((name, payload) => {
    if (TRIGGER_EVENTS.has(name)) setPending((q) => [...q, { name, payload }]);
  }), []);
  // Only those this render holds are taken off: one emitted by another
  // effect of the same commit (a page's tab, after the page opened) is
  // already queued behind them, and stays for the next run.
  useEffect(() => {
    if (!pending.length) return;
    setPending((q) => q.slice(pending.length));
    pending.forEach(consider);
  }, [pending, consider]);
  const factsKey = JSON.stringify(facts);
  useEffect(() => { consider(); }, [consider, factsKey]);

  // Losing a prerequisite, switching account or turning suggestions off
  // removes the guide. A shown offer stays remembered.
  const runAvailable = enabled && run?.scope === scope && factsMatch(run?.tour.requires, facts);
  const offerAvailable = enabled && (suggest || !!offer?.resume) && offer?.scope === scope && facts.guideAvailable !== false
    && factsMatch(offer?.tour.requires, facts);
  useEffect(() => {
    if (run && !runAvailable) {
      // Leaving on a last card that only explains has shown the whole tour.
      const last = !run.finishing && run.index === run.steps.length - 1 && !run.steps[run.index].advanceOn;
      if (last && !run.transient) progress.current.write(run.tour, run.scope, { state: "done" });
      setRun(null); activity.current = null;
    }
    if (offer && !offerAvailable) { setOffer(null); activity.current = null; }
  }, [run, runAvailable, offer, offerAvailable]);
  useEffect(() => {
    if (!offerAvailable) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dismissOffer(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [offerAvailable, dismissOffer]);

  // What happened during the run, for its finish card.
  useEffect(() => guideEvents.subscribe((name, payload) => recordEvent(log.current, name, payload)), []);

  // Task-driven completion: the current step's event fires → the step is done.
  const step = run && !run.finishing ? steps[run.index] : null;
  // Include the introductory pause: the demo owns navigation from its very
  // first frame, before its first action has started.
  const busy = !!step?.do && (live.stepId !== step.id || (!live.failed && !live.finished));
  useEffect(() => {
    if (!step?.advanceOn) return undefined;
    return guideEvents.subscribe((name, payload) => {
      if (!eventMatches(step.advanceOn, name, payload)) return;
      log.current?.completed.add(step.id);
      setRun((r) => (r ? { ...r, done: true } : r));
    });
  }, [step]);

  // Demo steps: run the actions, then hand over (advanceOn) or move on.
  const nextRef = useRef(next);
  nextRef.current = next;
  // Let the acknowledgement register before moving on; cancelling or manually
  // navigating clears the timer so an old completion cannot skip a new step.
  useEffect(() => {
    if (!run?.done || !step?.advanceOn) return undefined;
    const at = run.index;
    const timer = setTimeout(() => advance(at), 1100);
    return () => clearTimeout(timer);
  }, [run?.done, step]);
  // A step's own cleanups run when the step does.
  useEffect(() => {
    if (!step?.do) return undefined;
    if (skippedDemo === step.id) {
      setLive({ anchor: null, cursor: null, busy: false, finished: true, stepId: step.id });
      return undefined;
    }
    let cancelled = false;
    const cleanups = [];
    const vars = { ...(run.tour.vars || {}), ...readVars() };
    const seen = [];
    const unsubscribe = guideEvents.subscribe((name, payload) => { seen.push([name, payload]); });
    // progress: [actions done, actions in all], the card's demo line.
    const total = step.do.length;
    let doneActions = 0;
    let last = { anchor: null, cursor: null };
    const show = (l) => { last = l; if (!cancelled) setLive({ ...l, busy: true, stepId: step.id, progress: [doneActions, total] }); };
    (async () => {
      await sleep(step.delay ?? 900);
      if (cancelled) return;
      show(last);
      try {
        for (const action of step.do) {
          if (cancelled) return;
          // A wait that may be long says what it waits for ("Fetching the
          // paper…"), the card back beside the step's own anchor.
          if (action.status) show({ anchor: null, cursor: null, status: action.status });
          await runAction(action, vars, show, () => cancelled, seen, (cleanup) => cleanups.push(cleanup), servicesRef.current);
          doneActions++;
          show({ ...last, status: null });
        }
        if (cancelled) return;
        log.current?.completed.add(step.id);
        setLive({ anchor: null, cursor: null, busy: false, finished: true, stepId: step.id });
        if (!step.advanceOn) nextRef.current();
      } catch (err) {
        if (cancelled) return;
        console.warn(`guide: demo step "${step.id}" stopped: ${err.message}`);
        setLive({ anchor: null, cursor: null, busy: false, failed: true, stepId: step.id });
      }
    })();
    return () => { cancelled = true; cleanups.forEach((cleanup) => cleanup()); unsubscribe(); setLive({ anchor: null, cursor: null, busy: false }); };
  }, [step, skippedDemo]);
  // Skip on a demo: its actions stop (their cleanups run). A demo that hands
  // over to the user stays on its step for the try; any other moves on.
  const skipDemo = useCallback(() => {
    if (step?.do && step.advanceOn) setSkippedDemo(step.id);
    else advance();
  }, [step, advance]);

  // Before a step shows: an anchor inside a closed surface is revealed
  // through its `open` path; any other step gets the app tidied (a popover
  // the previous step opened goes away). An `optional` step whose anchor is
  // not on screen (the sync pill of a workspace with none) is passed over
  // silently.
  const tidyRef = useRef(tidy);
  tidyRef.current = tidy;
  const settingsOpened = useRef(false); // the last step was in Settings
  useEffect(() => {
    if (!step) { settingsOpened.current = false; return undefined; }
    let cancelled = false;
    const anchor = step.anchor;
    // A show's step brings up its own surface when its anchor is not on
    // screen: its `open` command (the Files window), run through App.
    const opens = !!step.open && !anchorElement(anchor);
    if (opens) servicesRef.current.runCommand?.(step.open);
    // An anchor in Settings opens its pane first; leaving Settings for a
    // step outside it closes what the guide opened.
    const pane = ANCHORS[anchor]?.settings;
    if (pane && !anchorElement(anchor)) servicesRef.current.openSettings?.(pane);
    else if (!pane && settingsOpened.current) servicesRef.current.closeSettings?.();
    settingsOpened.current = !!pane;
    if (ANCHORS[anchor]?.open) revealAnchor(anchor, () => cancelled);
    else if (!pane && !opens) tidyRef.current?.();
    const at = run.index;
    const timer = step.optional
      ? setTimeout(() => { if (!anchorElement(anchor)) advance(at); }, pane || opens ? 1500 : 300) : 0;
    return () => { cancelled = true; clearTimeout(timer); };
  }, [step]);

  // Keys: Esc leaves, → / Enter advance, ← goes back — never inside an editor.
  useEffect(() => {
    if (!run) return undefined;
    const onKey = (e) => {
      if (!e.isTrusted) return; // the demo's own synthetic keys
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dismiss(); return; }
      // A demo owns navigation while it acts.
      if (busy) {
        if (["ArrowRight", "ArrowLeft", "Enter"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // Let Enter activate the focused Back/Close/Next button normally.
      if (e.key === "Enter" && t?.closest?.("button, a, [role=button]")) return;
      if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); back(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [run, busy, next, back, dismiss]);

  // What the overlay shows for an offer: a tour's length under what just
  // happened and why the tour is worth it (its `offer: {title, line}`, else
  // its name), or a hint's one card. Stable while it stays up, so the
  // overlay keeps its anchor tracking.
  const offerTour = offerAvailable ? offer.tour : null;
  const offerResume = offerAvailable && !!offer.resume;
  const offerCard = useMemo(() => {
    if (!offerTour) return null;
    const steps = stepsFor(offerTour);
    const intro = offerTour.welcome && steps[0]?.intro ? steps[0] : null;
    if (intro) return { ...intro, id: offerTour.id, welcome: true, minutes: offerTour.minutes, anchor: null,
      welcomePage: !!factsRef.current.welcomePage };
    // A setup guide's card says how much of it is done; resumed, it is a
    // card in the corner naming the next step.
    const ticked = offerTour.setup ? ticks.current.read(offerTour, scope) : null;
    const doneCount = ticked ? setupDone(steps, ticked).filter(Boolean).length : 0;
    if (offerResume) {
      const nextStep = steps[setupIndex(steps, ticked)];
      return { id: offerTour.id, setup: true, resume: true, title: offerTour.title, anchor: null,
        body: nextStep ? T("Next: {step}") : null, bodyArgs: nextStep ? { step: nextStep.title } : null,
        count: steps.length, doneCount };
    }
    return {
      id: offerTour.id,
      hint: !!offerTour.hint,
      // a tip's Learn more: the Help topic it opens
      topic: offerTour.hint ? offerTour.topic || null : null,
      setup: !!offerTour.setup,
      title: offerTour.hint ? steps[0]?.title : offerTour.offer?.title || offerTour.title,
      body: offerTour.hint ? steps[0]?.body : offerTour.offer?.line,
      anchor: offerTour.hint ? steps[0]?.anchor || null : offerAnchor(offerTour),
      placement: offerTour.hint ? steps[0]?.placement : offerTour.offerPlacement,
      count: steps.length, doneCount,
    };
  }, [offerTour, offerResume, factsKey, tickCount]);
  // The finish card: what the run made, and where to go next — "ai" asks
  // the paper (Help's AI chat topic, or connecting a provider first),
  // "help" opens Help on its home.
  const finishing = !!run?.finishing && runAvailable;
  const finishCard = useMemo(() => {
    if (!finishing) return null;
    const spec = run.tour.finishCard;
    const ai = !!factsRef.current.aiConfigured;
    const tiles = {
      ai: { id: "ai", title: T("Ask the paper"), sub: ai ? T("How the AI chat reads it") : T("Connect an AI provider") },
      help: { id: "help", title: T("Open Help"), sub: T("Short animated guides to everything in Gamma") },
    };
    return { ...spec, id: run.tour.id, anchor: "header.account",
      made: madeItems(spec, log.current), next: (spec.next || []).map((id) => tiles[id]).filter(Boolean) };
  }, [finishing, run?.tour, factsKey]);
  const finishAction = useCallback((id) => {
    stop("done");
    if (id === "ai") {
      if (factsRef.current.aiConfigured) servicesRef.current.openHelp?.("ai-chat");
      else servicesRef.current.openSettings?.("ai");
    } else if (id === "help") servicesRef.current.openHelp?.(null);
  }, [stop]);
  // A setup guide's card lists every step, each done or not.
  const checklist = useMemo(() => {
    if (!run?.tour.setup || run.finishing) return null;
    const done = setupDone(run.steps, ticks.current.read(run.tour, run.scope));
    return run.steps.map((s, i) => ({ id: s.id, title: s.title, done: done[i] }));
  }, [run?.tour, run?.steps, run?.scope, run?.finishing, tickCount]);
  // Where a window would dock on that side, for a scene's drag (App's own
  // drop-preview geometry).
  const dockZone = useCallback((win, side) => servicesRef.current.dockZone?.(win, side) || null, []);
  return {
    running: !!run && runAvailable,
    dockZone,
    // Past the last step: the finish card (null otherwise) and its tiles' action.
    finishCard, finishAction,
    offer: offerCard,
    acceptOffer, dismissOffer, welcomeAction,
    // The state offers have had their moment since load, and What's new's
    // claim on the load's one automatic surface.
    settled, claimLoad,
    tour: run?.tour || null,
    step,
    index: run?.index ?? 0,
    done: !!run?.done,
    count: steps.length,
    // A setup guide's steps that wait for their event (Your turn), and its list.
    waits: !!run?.tour.setup && !!step?.advanceOn,
    checklist, goTo,
    live: { ...live, busy },
    // next() also skips: a demo's actions stop when its step is left.
    start, next, back, dismiss, skipDemo,
    // Whether the tour `id` can start here (canStart).
    canStart: (id) => !!TOURS[id] && canStart(TOURS[id]),
    // Help: a topic's Show me (a transient run: no step count, Back to
    // Help on its last card), a tip's Learn more, Show tips again, whether
    // a tour was finished (Start here moves to Help's foot), whether facts
    // hold (its show's `requires`, Help's guest and Enter facts) and whether
    // a `needs` line's fact holds, fails or is unknown here (needHolds).
    transient: !!run?.transient && runAvailable,
    show, backToHelp, learnMore, resetTips,
    tourDone: (id) => !!TOURS[id] && !!scope && progress.current.read(TOURS[id], scope)?.state === "done",
    meets: (requires) => factsMatch(requires, factsRef.current),
    holds: (fact) => needHolds(fact, factsRef.current),
  };
}
