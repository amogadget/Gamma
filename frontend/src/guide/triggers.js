// When the guide offers a tour by itself, and what it remembers about it.
// Pure, so node tests it (tests/guide.test.mjs).
//
// A tour with a `trigger` is offered at most once per version:
//   trigger: { event, match?, count?, doneOn?, requires?, anyOf? }
// - event (+ match): the moment to offer — right after the thing happened,
//   never on mere contact with a control. Without an event, the tour is
//   offered once the tour's `requires` hold (something that happened to the
//   user, e.g. being added to a shared workspace).
// - requires: facts that gate the OFFER only, never a manual start (the
//   first-run tour is offered on the library, and stays startable from
//   Help everywhere). anyOf: a list of such fact sets, at least one of
//   which must hold too (a demo server's library, or an empty one).
// - count: offer on the count-th matching event of this page load.
// - doneOn: an event ({event, match?}) showing the user already knows the
//   feature; it retires the tour's offer without showing anything.
// - answeredBy: the move a shown card asks for ({event, match?}: opening the
//   menu it points at); it closes the card as done, out of that move's way.
//   Unlike doneOn it settles nothing before the card has come.
// The tour-level `requires` gates offers and manual starts alike.
import { eventMatches } from "./events.js";

// A required value that is an array means "one of these".
export function factsMatch(requires, facts) {
  return Object.entries(requires || {}).every(([key, value]) => (Array.isArray(value) ? value.includes(facts[key]) : facts[key] === value));
}

// A Help topic's `needs` line (docs/dev/help.md "Topics"): its `fact` names
// one of these facts, "!fact" its absence. True or false once the fact is
// known; undefined while this client cannot know it (the Connector in the
// desktop app, whose browser is the system's; the AI service until it
// answers), and the line is then neither met nor unmet.
export function needHolds(fact, facts) {
  const name = String(fact || "");
  const key = name.replace(/^!/, "");
  if (!key || facts?.[key] === undefined) return undefined;
  return name.startsWith("!") ? facts[key] !== true : facts[key] === true;
}

// The steps a run of `tour` shows with these facts: those whose `requires`
// hold, each on the phone layout's own control where it names one
// (`phoneAnchor`).
export function runSteps(tour, facts) {
  return tour.steps.filter((s) => factsMatch(s.requires, facts))
    .map((s) => (s.phoneAnchor && facts.phone ? { ...s, anchor: s.phoneAnchor } : s));
}

// The step a run would open on: the first that will show here; an optional
// step whose anchor is missing would be passed over. None: the tour has
// nothing to show.
export const firstShownStep = (steps, present = () => false) =>
  steps.find((s) => !s.intro && (!s.optional || present(s.anchor))) || null;

// Can a run of `tour` (a registered tour, or a topic's show: showTour) start
// where the user is? Its prerequisites hold and its first step's anchor, or
// the control that reveals it (the anchor's registry `open` path), is on
// screen; or the run brings up its own surface: the step's `open` command,
// a step in Settings (whose pane opens) or one with no anchor (a centred
// card). `anchors` is guide/anchors.js ANCHORS.
export function canStartTour(tour, { enabled = true, facts = {}, present = () => false, anchors = {} } = {}) {
  if (!tour || tour.hint || !enabled || !factsMatch(tour.requires, facts)) return false;
  const first = firstShownStep(runSteps(tour, facts), present);
  if (!first) return false;
  if (first.open || !first.anchor || anchors[first.anchor]?.settings) return true;
  return present([...(anchors[first.anchor]?.open || []), first.anchor][0]);
}

// A Help topic's Show me (its `show.steps`, docs/dev/help.md): a transient
// run of one to three steps that rings the real control. Nothing of it is
// kept: no progress, no ticks, never listed or offered. Its steps take only
// these fields; anything else a step carries (a demo's `do`, `advanceOn`)
// is dropped, so a show never acts for the user or waits on them. `open`
// names a command (app/appCommands.js) run before the step
// shows when its anchor is not on screen (the Files window).
export const SHOW_FIELDS = Object.freeze(["anchor", "phoneAnchor", "title", "body", "bodyTouch", "scene", "placement", "requires", "optional", "open"]);
export function showTour(topic, steps, requires = null) {
  return {
    id: topic,
    version: 0,
    transient: true,
    ...(requires ? { requires } : {}),
    steps: (steps || []).map((step, i) => ({
      ...Object.fromEntries(SHOW_FIELDS.filter((key) => key in step).map((key) => [key, step[key]])),
      id: `${topic}/${i}`,
    })),
  };
}

// Whether `event` is the tour's trigger event (its `count` is checked by
// canOffer).
export function triggerMatches(tour, event) {
  return !!tour.trigger?.event && !!event && eventMatches(tour.trigger, event.name, event.payload);
}

// Should `tour` be offered now? `event` is the event being considered (none
// for a state check), `seen` how many matching events this page load had.
export function canOffer(tour, { facts, progress, event = null, seen = 0 }) {
  const trigger = tour.trigger;
  if (!trigger || progress?.version >= tour.version) return false;
  if (!factsMatch(tour.requires, facts) || !factsMatch(trigger.requires, facts)) return false;
  if (trigger.anyOf && !trigger.anyOf.some((requires) => factsMatch(requires, facts))) return false;
  if (!trigger.event) return !event;
  return triggerMatches(tour, event) && seen >= (trigger.count || 1);
}

// Does this event retire the tour's offer (the user found the feature)?
export function retiresOffer(tour, event) {
  return !!tour.trigger?.doneOn && !!event && eventMatches(tour.trigger.doneOn, event.name, event.payload);
}

// Is this event the move the tour's shown card asks for?
export function answersOffer(tour, event) {
  return !!tour.trigger?.answeredBy && !!event && eventMatches(tour.trigger.answeredBy, event.name, event.payload);
}

// A tour's progress in browser storage, one key per account and tour.
export function guideProgressKey(tour, scope) {
  return `gamma-guide:${encodeURIComponent(scope)}:${tour.id}`;
}

// Where progress is kept: localStorage, or sessionStorage on a demo server
// (facts.demo), so every visit starts fresh.
export const guideStorage = (demo) => (demo ? () => globalThis.sessionStorage : () => globalThis.localStorage);

// The account's copy of the progress, as stored in its `tourProgress`
// preference: tour id → {state, version}, without the step. Anything else
// is dropped (app/prefDefs.js reads the preference through this).
const STATES = ["offered", "running", "dismissed", "done"];
export function normalizeTourProgress(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};
  for (const [id, entry] of Object.entries(value)) {
    if (STATES.includes(entry?.state) && Number.isInteger(entry.version) && entry.version >= 0) {
      out[id] = { state: entry.state, version: entry.version };
    }
  }
  return out;
}

// Of two records of one tour, the one to believe: the higher version, and
// of one version a "done".
function newer(a, b) {
  if (!a || !b) return a || b;
  if (a.version !== b.version) return a.version > b.version ? a : b;
  return b.state === "done" && a.state !== "done" ? b : a;
}

// A setup guide (`setup: true`) is a checklist for a feature that is set up
// in Settings or a menu and finished somewhere else: zotero.org, a terminal,
// the iPad, a TeX build. Each step with an `advanceOn` is ticked by that
// event whenever it fires — whether or not the guide is running, as VS
// Code's walkthroughs tick theirs. The steps are in order, so every step
// before one its event ticked is done too (a library linked was connected
// first); a step that only explains is ticked once read, and tells nothing
// about the ones before it. Ticks are kept in
// this browser per tour version, so a guide left for another app picks up
// at its first step not done on the next load.
export function setupTicks(tour, event) {
  if (!tour.setup || !event) return [];
  return tour.steps.filter((s) => s.advanceOn && eventMatches(s.advanceOn, event.name, event.payload)).map((s) => s.id);
}

// Each step of a run: done or not.
export function setupDone(steps, ticked) {
  let later = false;
  return [...steps].reverse().map((step) => {
    const own = ticked.has(step.id);
    if (own && step.advanceOn) later = true;
    return own || later;
  }).reverse();
}

// Where a setup guide's run opens (from -1), and where it goes after step
// `from`: the first step not done after it. A run with every step done
// opens on its last, so the list still shows; past the last is the end (-1).
export function setupIndex(steps, ticked, from = -1) {
  const done = setupDone(steps, ticked);
  for (let i = from + 1; i < steps.length; i++) if (!done[i]) return i;
  return from < 0 ? steps.length - 1 : -1;
}

export function createGuideTicks(storage = () => globalThis.localStorage) {
  const memory = new Map();
  const key = (tour, scope) => `gamma-guide-ticks:${encodeURIComponent(scope)}:${tour.id}`;
  const read = (tour, scope) => {
    let value = memory.get(key(tour, scope));
    try { value = JSON.parse(storage().getItem(key(tour, scope)) || "null") || value; } catch { /* unavailable or malformed */ }
    return new Set(value?.version === tour.version && Array.isArray(value.ids) ? value.ids : []);
  };
  return {
    read,
    // Returns whether anything new was ticked.
    add(tour, scope, ids) {
      const ticked = read(tour, scope);
      if (ids.every((id) => ticked.has(id))) return false;
      const value = { version: tour.version, ids: [...new Set([...ticked, ...ids])] };
      memory.set(key(tour, scope), value);
      try { storage().setItem(key(tour, scope), JSON.stringify(value)); } catch { /* private mode */ }
      return true;
    },
  };
}

// Memory also remembers offers if browser storage is unavailable. A fresh
// read observes dismissals from other tabs; progress never stores chat text.
//
// `synced` is the account's copy (the `tourProgress` preference, which
// travels with the profile to the account's other browsers and, through
// Gamma Cloud, to its other servers): `get()` returns it, or null until the
// profile has loaded; `set(fn)` updates it. A read takes the newer of the
// two, so a tour seen anywhere is not offered here again. `seed` copies up
// what only this browser knows: progress from before the copy existed, or
// written before the profile loaded.
export function createGuideProgress(storage = () => globalThis.localStorage, synced = null) {
  const memory = new Map();
  const local = (tour, scope) => {
    const key = guideProgressKey(tour, scope);
    try {
      const value = JSON.parse(storage().getItem(key) || "null");
      if (value && Number.isInteger(value.version) && value.version >= (memory.get(key)?.version ?? 0)) return value;
    } catch { /* unavailable or malformed storage */ }
    return memory.get(key) || null;
  };
  const shared = (tour) => normalizeTourProgress(synced?.get())?.[tour.id] || null;
  const share = (records) => {
    if (!synced?.get() || !records.length) return;
    synced.set((all) => {
      const changed = records.filter(([id, r]) => all?.[id]?.state !== r.state || all?.[id]?.version !== r.version);
      return changed.length ? { ...all, ...Object.fromEntries(changed) } : all;
    });
  };
  return {
    read(tour, scope) {
      return newer(local(tour, scope), shared(tour));
    },
    write(tour, scope, value) {
      const key = guideProgressKey(tour, scope);
      const progress = { ...value, version: tour.version };
      memory.set(key, progress);
      try { storage().setItem(key, JSON.stringify(progress)); } catch { /* private mode */ }
      share([[tour.id, { state: progress.state, version: progress.version }]]);
    },
    seed(tours, scope) {
      share(tours.flatMap((tour) => {
        const mine = local(tour, scope), theirs = shared(tour);
        return mine && newer(theirs, mine) === mine ? [[tour.id, { state: mine.state, version: mine.version }]] : [];
      }));
    },
    // Forgets these tours' progress, in this browser and in the account's
    // copy, so each may be offered again (the tips, Settings › Help &
    // diagnostics › Show tips again). Another browser's own records of them
    // stay there.
    clear(tours, scope) {
      const ids = new Set(tours.map((tour) => tour.id));
      for (const tour of tours) {
        const key = guideProgressKey(tour, scope);
        memory.delete(key);
        try { storage().removeItem(key); } catch { /* unavailable storage */ }
      }
      if (!synced?.get() || !ids.size) return;
      synced.set((all) => (all && Object.keys(all).some((id) => ids.has(id))
        ? Object.fromEntries(Object.entries(all).filter(([id]) => !ids.has(id))) : all));
    },
  };
}
