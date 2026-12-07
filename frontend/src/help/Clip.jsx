// A clip in the app (docs/dev/help.md, "Clips"): help/clips/<id>.svg
// inlined into a box, so it paints from the theme's tokens — these are this
// repo's own build-time files, never anything a user supplies.
//
//   <Clip id="highlight-note" mode="part" clock="parent" playing onEnd={…} />
//
// mode   card   two loops, then the finished picture (a tour's card)
//        part   three loops, then the finished picture (a topic in Help)
//        loop   for as long as it is shown (the deck, a hover card)
//        still  the finished picture
// clock  self   the box runs the clip's clock
//        parent the nearest .clipClock around the box does (a topic's part,
//               whose steps light by the same clock): Clip sets the clock's
//               attributes there, so the part needs only the class
// playing false pauses it (another clip is more in view); a playing clip
//        also pauses while less than half of it is in view or the document
//        is hidden
// onEnd  called when a finite mode's loops are done
// ref    { seek(seconds) }: a step pressed in Help plays from its beat, and
//        Replay is seek(0) (a finished loop is gone, so it starts over).
//        Under reduced motion every clip is still; a seek runs one loop
//        from that point.
//
// The box reserves the clip's ratio before it is laid out (place.js
// measures a card once) and reads the index synchronously, so a remount
// never shows an empty box. The labels and the description are translated
// on every render, never cached: the Chinese catalog loads lazily.
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { CLIPS } from "./clipIndex.js";
import { clipMarkup } from "./clipFormat.js";
import { reducedMotion } from "../shared/ui/motion.js";
import { t } from "../shared/i18n/i18n.js";
import "./clips.css";
import "./clipPlayer.css";

const LOOP = "m-loop";
const loopOf = (el) => el?.getAnimations?.().find((a) => a.animationName === LOOP) || null;
const pageHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

export function Clip({ id, mode = "card", clock = "self", playing = true, onEnd, className = "", ref }) {
  const clip = CLIPS[id];
  const boxRef = useRef(null);
  const clockRef = useRef(null);
  const [inView, setInView] = useState(true);
  const [hidden, setHidden] = useState(pageHidden);
  const [once, setOnce] = useState(false);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  // The element the clock runs on.
  useLayoutEffect(() => {
    const box = boxRef.current;
    clockRef.current = clock === "parent" ? box?.parentElement?.closest(".clipClock") || box : box;
  }, [clock]);

  // The clock's attributes, set once the svg is in the DOM (the layout
  // effect runs after the markup is committed, before the first paint).
  const paused = !playing || !inView || hidden;
  useLayoutEffect(() => {
    const el = clockRef.current;
    if (!el || !clip) return undefined;
    el.style.setProperty("--m-len", String(clip.len));
    el.setAttribute("data-mode", mode);
    el.toggleAttribute("data-paused", paused);
    el.toggleAttribute("data-once", once);
    el.setAttribute("data-ready", "");
    return undefined;
  }, [clip, mode, paused, once]);
  // A parent clock is left as it was found.
  useLayoutEffect(() => () => {
    const el = clockRef.current;
    if (!el || el === boxRef.current) return;
    el.style.removeProperty("--m-len");
    for (const a of ["data-mode", "data-paused", "data-once", "data-ready"]) el.removeAttribute(a);
  }, []);

  // Restart from the empty frame: a finished CSS animation is gone, so the
  // clock's data-ready goes and comes back across a style flush.
  const restart = useCallback(() => {
    const el = clockRef.current;
    if (!el) return null;
    el.removeAttribute("data-ready");
    void el.getBoundingClientRect();
    el.setAttribute("data-ready", "");
    return loopOf(el);
  }, []);
  // A new clip in the same box starts from its empty frame.
  const shown = useRef(id);
  useLayoutEffect(() => {
    if (shown.current === id) return;
    shown.current = id;
    restart();
  }, [id, restart]);

  useImperativeHandle(ref, () => ({
    // Under reduced motion it runs one loop from `seconds`; data-once goes
    // on at once, so there is a loop to seek.
    seek(seconds) {
      const once = reducedMotion();
      if (once) {
        setOnce(true);
        clockRef.current?.setAttribute("data-once", "");
      }
      const anim = (once ? null : loopOf(clockRef.current)) || restart();
      if (anim && clip) anim.currentTime = Math.max(0, Math.min(seconds, clip.len)) * 1000;
    },
  }), [restart, clip]);

  // The end of a finite mode's loops.
  useEffect(() => {
    const el = clockRef.current;
    if (!el) return undefined;
    const ended = (e) => {
      if (e.animationName !== LOOP || e.target !== el) return;
      setOnce(false);
      onEndRef.current?.();
    };
    el.addEventListener("animationend", ended);
    return () => el.removeEventListener("animationend", ended);
  }, [clock]);

  // Half in view, and the page shown.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || mode === "still" || typeof IntersectionObserver !== "function") return undefined;
    // The latest entry: one delivery may carry several crossings, oldest first.
    const io = new IntersectionObserver((entries) => setInView(entries.at(-1).intersectionRatio >= 0.5), { threshold: [0, 0.5, 1] });
    io.observe(box);
    return () => io.disconnect();
  }, [mode]);
  useEffect(() => {
    const onVisibility = () => setHidden(pageHidden());
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  if (!clip) { console.warn(`help: no clip "${id}"`); return null; }
  const html = clipMarkup(clip, t);
  return (
    <div ref={boxRef} className={`clip ${className}`.trim()} data-media={id} role="img" aria-label={t(clip.alt)}
      style={{ aspectRatio: clip.ratio }} dangerouslySetInnerHTML={{ __html: html }} />
  );
}
