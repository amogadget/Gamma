// What is new in Gamma (docs/dev/help.md "What's new"): pure, so node tests
// it (tests/whatsNew.test.mjs). It imports nothing; the callers hand it the
// topics.
//
// A topic, or a part of one, names the version it came in (`since`). Help
// topics describe features, never fixes, so a release that only fixes
// things adds no `since`, and nothing is announced for it.
//
//   newTopics(topics, version)   Help's home, "New in {version}"
//   whatsNewOf(topics, seen, current)   what came after `seen`, up to `current`
//   whatsNewDecision(topics, seen, current)   what Help shows by itself on
//              the first load of a newer version, and what it records
//
// An entry is { topic, part, since }: `part` is the index of the part that
// came in (null: the whole topic did). A topic that came in whole is one
// entry; its parts are not listed besides it.

// "0.4.15", "v0.4.15" or a branch's Docker build "0.4.15-dev.3" (three
// commits after v0.4.15, so after it and before the next release) →
// [major, minor, patch, dev], or null for anything else (a checkout run by
// hand reports no version).
export function parseVersion(version) {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-dev\.(\d+))?$/.exec(String(version ?? "").trim());
  return m ? [m[1], m[2], m[3], m[4]].map((n) => Number.parseInt(n ?? "0", 10)) : null;
}

// < 0 when a came before b, 0 for the same, > 0 after. An unreadable
// version comes before every other.
export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  for (let i = 0; i < 4; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

const dated = (since) => typeof since === "string" && !!parseVersion(since);

// Every topic and part whose `since` passes `keep`, in Help's order.
function entriesOf(topics, keep) {
  const out = [];
  for (const topic of topics) {
    if (dated(topic.since) && keep(topic.since)) { out.push({ topic, part: null, since: topic.since }); continue; }
    (topic.parts || []).forEach((part, i) => {
      if (dated(part?.since) && keep(part.since)) out.push({ topic, part: i, since: part.since });
    });
  }
  return out;
}

// What came in after `seen` and no later than `current`, in Help's order.
// `seen` "" counts from the start; no `current` (a development build) is
// nothing.
export function whatsNewOf(topics, seen, current) {
  if (!parseVersion(current)) return [];
  return entriesOf(topics, (since) => (!seen || compareVersions(since, seen) > 0) && compareVersions(since, current) <= 0);
}

// The first load of this account on `current`, having last seen `seen`:
// → { entries (what Help shows by itself; [] for nothing), record (the
// version to keep as seen, or null to keep what is kept) }.
//   no version (a development build)   nothing, nothing recorded
//   nothing seen yet (an account with no helpSeenVersion yet)
//                                      nothing shown, `current` recorded:
//                                      no backlog of every feature there is
//   the same version, or an older one (a downgrade)   nothing, seen kept
//   a newer one                        what came in between, `current`
//                                      recorded (a release of fixes: none)
export function whatsNewDecision(topics, seen, current) {
  if (!parseVersion(current)) return { entries: [], record: null };
  if (!seen || !parseVersion(seen)) return { entries: [], record: String(current) };
  if (compareVersions(seen, current) >= 0) return { entries: [], record: null };
  return { entries: whatsNewOf(topics, seen, current), record: String(current) };
}

// "New in {version}" on Help's home: what came in the two newest versions,
// newest first, at most `max`. With the running `version`, only what came
// in it and the one before it (by its last number) counts, so the section
// goes by itself; without one, the two newest versions anything names.
// → { version (the newest shown), entries }.
export function newTopics(topics, version = null, max = 3) {
  const now = parseVersion(version);
  let keep;
  if (now) {
    const [major, minor, patch] = now;
    keep = (since) => {
      const [a, b, c] = parseVersion(since);
      return a === major && b === minor && c <= patch && patch - c <= 1;
    };
  } else {
    const all = entriesOf(topics, () => true).map((entry) => entry.since);
    const newest = [...new Set(all)].sort((a, b) => compareVersions(b, a)).slice(0, 2);
    keep = (since) => newest.includes(since);
  }
  const entries = entriesOf(topics, keep).map((entry, at) => ({ entry, at }))
    .sort((a, b) => compareVersions(b.entry.since, a.entry.since) || a.at - b.at)
    .slice(0, max).map((hit) => hit.entry);
  return { version: entries[0]?.since || null, entries };
}
