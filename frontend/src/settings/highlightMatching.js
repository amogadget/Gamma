// Reading & editing › Opening & replacing PDFs › Highlight matching: the two
// thresholds a replaced PDF's highlight run goes by (prefDefs.js
// relocateMinMatch, relocateExactChars; docs/dev/highlight_relocation.md
// "The thresholds") as one slider, how alike a changed passage must read to
// move. The shortest passage that may match roughly follows it on one line,
// 0 characters at 50 % up to 20 at 100 % (2 for every 5 %), where the old
// Strictly, Balanced (the defaults) and Loosely stood. Pure, so node tests
// it (tests/highlightMatching.test.mjs).

// The slider's stops: how alike, in %, 50 to 100 by 5.
export const MATCH_MIN = 50;
export const MATCH_MAX = 100;
export const MATCH_STEP = 5;
export const MATCH_STOPS = Array.from({ length: (MATCH_MAX - MATCH_MIN) / MATCH_STEP + 1 }, (_, i) => MATCH_MIN + i * MATCH_STEP);

// The characters a passage needs before it may match roughly, for `min` %.
export const exactFor = (min) => Math.max(0, Math.round((2 * (min - MATCH_MIN)) / MATCH_STEP));

// Whether a stored pair lies on the slider's line (one set by hand before
// the slider, or by a profile from elsewhere, may not: the slider shows its
// percentage, and the next move puts the pair back on the line).
export const onLine = (min, exact) => MATCH_STOPS.includes(min) && exactFor(min) === exact;
