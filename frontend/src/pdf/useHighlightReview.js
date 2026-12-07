// Which highlight's review card is open after its PDF was replaced, and the
// steps taken on cards (docs/dev/highlight_relocation.md): the state and
// handlers every PDF holds, PdfPage's rectangles and the card call. The
// card itself is pdf/HighlightReview.jsx, which PdfViewer fetches in a
// chunk of its own once its page shows a highlight to review.
import { useEffect, useMemo, useRef, useState } from "react";
import { lastPointer } from "../shared/lib/pointer.js";

// The hover's delays: the card shows once the pointer rests on the
// highlight, and waits a little as it leaves, so the pointer can cross the
// gap into the card.
const SHOW_MS = 150;
const HIDE_MS = 200;

export const NO_STEPS = new Map();

// Which card is open: {id, pinned, walked, ghost} or null (pinned: opened
// by a tap, by Previous or Next, from the Document menu or by a step, so
// leaving it does not close it; walked: the button of the card it opens
// that takes the focus, "prev" or "next" for the one that walked there,
// "accept" after an Accept went on to it; ghost: its closest match
// outlined on the page); the steps taken on cards while the viewer shows
// this page and file (`steps`: Map id → {step, h}, the step last taken on
// that highlight's card and the highlight as the card had it), which keep
// it in the card's walk (reviewList) and its card as it was; and the
// handlers PdfPage's rectangles and the card call. `drawn` counts the
// times PdfPage drew that outline, so the card anchors to it once its page
// renders. The handlers are stable, so PdfPage's memo holds.
// `followRef.current(id)` has the notes panel follow a card a tap opened.
export function useHighlightReview(followRef = null) {
  const [card, setCard] = useState(null);
  const [steps, setSteps] = useState(NO_STEPS);
  const [drawn, setDrawn] = useState(0);
  const cardRef = useRef(null);
  cardRef.current = card;
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const timer = useRef(0);
  const review = useMemo(() => {
    const later = (ms, fn) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };
    const hideHovered = () => setCard((now) => (now && !now.pinned ? null : now));
    // a card on a highlight that took a step stays while another is hovered
    const held = (now) => !!now && stepsRef.current.has(now.id);
    return {
      // The pointer over (or off) a dashed or hollow highlight's rectangles.
      hover(id, over) {
        if (lastPointer() !== "mouse") return; // a tap fires compatibility mouse events too
        const now = cardRef.current;
        if (over) {
          if (now?.id === id) clearTimeout(timer.current);
          else if (!held(now)) later(SHOW_MS, () => setCard((cur) => (held(cur) ? cur : { id, pinned: false })));
        } else if (now && !now.pinned) later(HIDE_MS, hideHovered);
        else clearTimeout(timer.current); // the card on its way for it is not wanted any more
      },
      // A tap on one: true when it opened the card, which the tap then does
      // instead of its usual action.
      tap(id) {
        if (lastPointer() === "mouse") return false;
        clearTimeout(timer.current);
        if (cardRef.current?.id === id) { setCard(null); return false; }
        setCard({ id, pinned: true });
        followRef?.current?.(id);
        return true;
      },
      // Opened by Previous or Next (`walked`: the button the card it opens
      // focuses), the Document menu, or after a step (on the same
      // highlight: Show's outline stays as it was).
      open(id, { walked = "" } = {}) {
        clearTimeout(timer.current);
        setCard((now) => (now?.id === id ? { ...now, pinned: true } : { id, pinned: true, walked }));
      },
      // A step taken on highlight `id`'s card (reviewStep's, discardStep's),
      // `h` the highlight before it (a discarded one's with `cardNote`, the
      // note its card showed: noteSummary's, kept for a deleted block).
      record(id, step, h) {
        setSteps((m) => new Map(m).set(id, { step, h: h || m.get(id)?.h || null }));
      },
      // `step` undone: the card is back on the one before it (a move's
      // prior), else on the highlight as it was.
      undone(id, step) {
        setSteps((m) => {
          const next = new Map(m);
          if (step?.prior) next.set(id, { ...m.get(id), step: step.prior });
          else next.delete(id);
          return next;
        });
      },
      // Another page or file: a walk afresh.
      reset() { clearTimeout(timer.current); setCard(null); setSteps(NO_STEPS); },
      // Show on a lost one's closest match: outlined on the page while the card is open.
      ghost(id) { setCard((now) => (now?.id === id ? { ...now, pinned: true, ghost: true } : now)); },
      // PdfPage drew that outline (its page rendered after Show scrolled there).
      drawn() { setDrawn((n) => n + 1); },
      close() { clearTimeout(timer.current); setCard(null); },
      // The pointer entering the card keeps it; leaving it closes a hovered one.
      hold() { clearTimeout(timer.current); },
      leave() { if (cardRef.current && !cardRef.current.pinned) later(HIDE_MS, hideHovered); },
    };
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { card, steps, review, drawn };
}
