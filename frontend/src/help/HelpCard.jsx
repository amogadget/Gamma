// The (?)'s hover card (docs/dev/help.md "The hover card: HelpCard.jsx"): the topic's
// clip playing on the tinted stage, its title and summary, and a quiet
// "Opens in Help". It holds no buttons: the (?) is the action, and a press
// on the card does what the (?) does. HelpButton.jsx loads this module by
// import() on the first rest or focus on a (?) and decides when a card
// opens; the card decides when it goes:
//
// - It stands under its (?), its left edge on the button's (below-right),
//   on the far side when there is no room, kept inside the window
//   (placement.js), and grows in from the button's corner through the
//   Popover shell (surface-in, --dur-slow); it leaves with surface-out
//   (useLeave). Its clip starts once it has landed, so one thing moves at
//   a time.
// - The pointer may leave the (?) for the card: on its way there the close
//   is held (menuAim), and a pointer that leaves both closes it after
//   GRACE_MS. A card the focus opened goes with the focus.
// - Esc closes it there (Settings or a popover behind it stays), and so do
//   a scroll, the window losing the focus and Help opening on its topic.
//
// It is aria-hidden: the (?)'s name and description already say its title
// and summary, and the clip is a picture of what Help shows.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../shared/i18n/i18n.js";
import { Popover } from "../shared/ui/Surfaces.jsx";
import { useMenuAim } from "../shared/ui/menuAim.js";
import { arriving } from "../shared/ui/motion.js";
import { growFrom, menuAnchor, placeFloating, surfaceSize, useFloatingPosition } from "../shared/ui/placement.js";
import { Clip } from "./Clip.jsx";
import { topicClip } from "./clipIndex.js";
import { helpBus } from "./helpBus.js";
import { topicById } from "./topics.js";
import "./helpCard.css";

// A pointer that has left the (?) and the card closes it after this.
const GRACE_MS = 250;

// Under the button by their left edges, else over it; the corner of the
// button nearest the card is the one it grows from.
function place(el, anchor) {
  const size = surfaceSize(el);
  const r = anchor?.getBoundingClientRect();
  if (!r) return { left: 0, top: 0, origin: "0 0" };
  const at = placeFloating(size, menuAnchor(r));
  const x = at.left < r.left - 0.5 ? r.right : r.left;
  const y = at.top >= r.bottom ? r.bottom : r.top;
  return { ...at, origin: growFrom(x, y, at), width: size.width, height: size.height };
}

// `anchor` the (?)'s ref, `via` what opened it ("pointer" | "focus"),
// `onOpen` opens Help on the topic, `onClose` ends the card.
export function HelpCard({ anchor, topic, part = null, via, onOpen, onClose }) {
  const ref = useRef(null);
  const named = topicById(topic);
  const clip = topicClip(named, part);
  const aim = useMenuAim({ graceMs: GRACE_MS });
  const st = useRef({ hover: via === "pointer", focus: via === "focus", timer: 0 }).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const pos = useFloatingPosition(ref, (el) => place(el, anchor.current), []);
  // the safe path's target: where the card stands once it has grown in
  useLayoutEffect(() => {
    if (pos) aim.setTarget({ left: pos.left, top: pos.top, right: pos.left + pos.width, bottom: pos.top + pos.height });
  }, [pos]); // eslint-disable-line react-hooks/exhaustive-deps

  // The clip waits for the card to land (no arrival under reduced motion,
  // where the clip is still anyway).
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (!pos || landed || !ref.current) return undefined;
    let live = true;
    Promise.all(arriving(ref.current).map((a) => a.finished.catch(() => {}))).then(() => { if (live) setLanded(true); });
    return () => { live = false; };
  }, [pos, landed]);

  // What closes it. The pointer on the (?) or on the card holds it; one
  // that leaves both closes it after GRACE_MS (on its way from the (?) to
  // the card, once the safe path lets go).
  const close = () => closeRef.current?.();
  const settle = (grace) => {
    clearTimeout(st.timer);
    if (st.hover || st.focus) return;
    if (grace) st.timer = setTimeout(close, GRACE_MS);
    else close();
  };
  const enter = () => { st.hover = true; clearTimeout(st.timer); aim.keep(); };
  const leaveCard = () => { st.hover = false; settle(true); };
  useEffect(() => {
    const button = anchor.current;
    const leave = () => { st.hover = false; aim.guard(() => settle(true)); };
    const focus = () => { if (button?.matches(":focus-visible")) st.focus = true; };
    const blur = () => { st.focus = false; settle(false); };
    const esc = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    const shown = () => { if (helpBus.showing(topic)) close(); };
    button?.addEventListener("pointerenter", enter);
    button?.addEventListener("pointerleave", leave);
    button?.addEventListener("focus", focus);
    button?.addEventListener("blur", blur);
    window.addEventListener("keydown", esc, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    const off = helpBus.subscribe(shown);
    return () => {
      clearTimeout(st.timer);
      button?.removeEventListener("pointerenter", enter);
      button?.removeEventListener("pointerleave", leave);
      button?.removeEventListener("focus", focus);
      button?.removeEventListener("blur", blur);
      window.removeEventListener("keydown", esc, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
      off();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!named) return null;
  return createPortal(
    <Popover ref={ref} className="helpCard" data-popover="help-card" data-help-card={topic} aria-hidden="true"
      data-landed={landed ? "" : undefined}
      style={pos ? { left: pos.left, top: pos.top, transformOrigin: pos.origin } : { left: 0, top: 0, visibility: "hidden" }}
      onPointerEnter={enter} onPointerLeave={leaveCard}
      // Portalled, its presses still bubble through the (?)'s row in the
      // React tree: they stop here, and the focus stays where it was.
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
      onClick={(e) => { e.stopPropagation(); onOpen?.(); }}>
      {clip ? (
        <div className="clipStage helpCardStage">
          <Clip id={clip} mode="loop" playing={landed} />
        </div>
      ) : null}
      <div className="helpCardText">
        <div className="helpCardTitle">{t(named.title)}</div>
        {named.summary ? <div className="helpCardSummary">{t(named.summary)}</div> : null}
      </div>
      <div className="helpCardFoot">{t("Opens in Help")}</div>
    </Popover>,
    document.body,
  );
}
