// A long pane's sections as a slim bar of chips under its head
// (docs/dev/settings.md "Settings primitives"): it stays at the top of the
// pane while the pane scrolls, the chip of the section in view lit (a
// pill that slides from chip to chip), and a click on a chip scrolls its
// section up under the bar and focuses and marks the section's header, as
// a jump does (settingsNav.js landOn). On a narrow pane the chips scroll
// sideways, never wrapping, the lit one kept in view. One tab stop (the
// lit chip): ← → Home End move between the chips, Enter or Space jumps.
// No pane wires it: PaneHead draws it under itself for every pane, from
// the pane's own sections (usePaneSections), once there are INDEX_MIN of
// them. A chip's count, tone, tooltip or short words come from its
// Section's `chip`.
import React from "react";
import { t } from "../shared/i18n/i18n.js";
import { reducedMotion } from "../shared/ui/motion.js";
import { useSlidingPill } from "../shared/ui/MotionWidgets";
import { stepIndex } from "../shared/ui/listKeys.js";
import { useScrollEdges } from "../shared/ui/scrollEdges.js";
import { landOn, recentLanding } from "./settingsNav.js";
import "./paneIndex.css";

// The element in the pane a section's label names: its Section header,
// before anything else that carries the same data-setting (a row).
function headOf(pane, label) {
  if (!pane) return null;
  let found = null;
  for (const el of pane.querySelectorAll("[data-setting]")) {
    if (el.dataset.setting !== label) continue;
    if (el.classList.contains("setSection")) return el;
    found ||= el;
  }
  return found;
}

function scrollerOf(el) {
  for (let box = el?.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box);
    if (overflowY === "auto" || overflowY === "scroll") return box;
  }
  return null;
}

// Room left between the bar and a section's header it brought up.
const GAP = 8;

// A pane with fewer sections than this has no bar: they are in view at once.
export const INDEX_MIN = 3;

// A Section header's chip, as Section writes it (its `chip`): the title,
// and the count, tone, tooltip and short words its data-index-* hold.
const chipOf = (head) => ({
  label: head.dataset.setting,
  short: head.dataset.indexShort || undefined,
  count: head.dataset.indexCount ? Number(head.dataset.indexCount) : undefined,
  tone: head.dataset.indexTone || undefined,
  title: head.dataset.indexTitle || undefined,
});
const sameChips = (a, b) => a.length === b.length
  && a.every((x, i) => ["label", "short", "count", "tone", "title"].every((k) => x[k] === b[i][k]));

// The sections of the pane `anchorRef` sits in, as chips, in the pane's
// order: every card-look Section header that is shown and named, not one
// inside a card (a widget's own) — read before the pane is first painted
// (so the bar is there with it, nothing shifting down under it), and again
// as the pane draws sections late (a read that came in), changes a chip,
// or is shown after being hidden (a phone's pane behind the categories,
// which keeps its last list meanwhile). What PaneHead's bar lists.
export function usePaneSections(anchorRef, enabled = true) {
  const [sections, setSections] = React.useState([]);
  React.useLayoutEffect(() => {
    const pane = anchorRef.current?.closest(".settingsPane");
    if (!pane || !enabled) return undefined;
    let frame = 0;
    const read = () => {
      frame = 0;
      if (!pane.getClientRects().length) return;
      const seen = new Set();
      const next = [...pane.querySelectorAll(".setSection.card[data-setting]")]
        .filter((head) => head.dataset.setting && !head.parentElement.closest(".setGroup") && head.getClientRects().length)
        .filter((head) => !seen.has(head.dataset.setting) && seen.add(head.dataset.setting))
        .map(chipOf);
      setSections((prev) => (sameChips(prev, next) ? prev : next));
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(read); };
    const changed = new MutationObserver(soon);
    changed.observe(pane, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["data-setting", "data-index-count", "data-index-tone", "data-index-title", "data-index-short", "hidden"] });
    const shown = new ResizeObserver(soon);
    shown.observe(pane);
    read();
    return () => { cancelAnimationFrame(frame); changed.disconnect(); shown.disconnect(); };
  }, [anchorRef, enabled]);
  return sections;
}

// `sections` (usePaneSections): {label, short, title, count, tone}, `label`
// the data-setting of its Section header, `short` the chip's words when
// the title is long, `title` its tooltip, `count` a number after the words
// (toned "warn" or "danger": a log's errors).
export function PaneIndex({ sections }) {
  const list = sections;
  const labels = list.map((section) => section.label);
  const labelsKey = labels.join("\n");
  const rootRef = React.useRef(null);
  const stripRef = React.useRef(null);
  const chipsRef = React.useRef(null);
  const [current, setCurrent] = React.useState(labels[0]);
  const [focused, setFocused] = React.useState(-1); // the chip the keys are on, while the bar has the focus
  // The section a click jumped to, kept lit while its scroll lasts and
  // until the pane is scrolled again (a section too near the pane's end to
  // come up under the bar stays lit).
  const jumped = React.useRef(null);
  const readRef = React.useRef(() => {}); // asks which section is in view, soon
  useSlidingPill(chipsRef, current);
  useScrollEdges(stripRef, "x");

  // Which section is in view: the last whose header has gone up past the
  // bar, or, at the pane's end once it has scrolled there, the last one
  // showing (a pane too short to scroll lights its first). Headers crossing
  // the line just under the bar, and the pane's end coming in, ask again
  // (IntersectionObserver); so do sections drawn late (a read that came in).
  React.useEffect(() => {
    const root = rootRef.current;
    const pane = root?.closest(".settingsPane") || root?.parentElement;
    const scroller = scrollerOf(root);
    if (!pane || !scroller) return undefined;
    let frame = 0;
    const read = () => {
      frame = 0;
      if (jumped.current) return;
      const box = scroller.getBoundingClientRect();
      const line = Math.max(root.getBoundingClientRect().bottom, box.top + root.offsetHeight) + GAP;
      const end = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      let at = 0;
      labels.forEach((name, i) => {
        const top = headOf(pane, name)?.getBoundingClientRect().top;
        if (top != null && (top <= line || (end && top < box.bottom))) at = i;
      });
      setCurrent(labels[at]);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(read); };
    readRef.current = soon;
    const seen = new IntersectionObserver(soon, {
      root: scroller, threshold: [0, 1], rootMargin: `-${Math.round(root.offsetHeight + GAP)}px 0px 0px 0px`,
    });
    const watch = () => {
      for (const name of labels) {
        const head = headOf(pane, name);
        if (head) seen.observe(head);
      }
      if (pane.lastElementChild) seen.observe(pane.lastElementChild);
    };
    watch();
    let later = 0;
    const grown = new MutationObserver(() => { if (!later) later = requestAnimationFrame(() => { later = 0; watch(); soon(); }); });
    grown.observe(pane, { childList: true, subtree: true });
    soon();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(later);
      seen.disconnect();
      grown.disconnect();
    };
  }, [labelsKey]);

  // Stuck at the pane's top (it stands 1 px above it), the bar draws its
  // hairline. Any other jump into the pane (a search result, a link from
  // another pane: their scrollIntoView) lands a header where this bar's
  // own does, GAP under it: --set-landing, which the headers' scroll margin
  // reads (settings.css). --set-stuck is where the stuck bar ends below the
  // scroller's top, for the pane's other sticky things to stand under it
  // (the tool table's head, a timeline's detail). Set before paint; a jump
  // from another pane that landed before the bar was drawn (the bar comes
  // with the pane's sections, a render later) is brought out from under it.
  React.useLayoutEffect(() => {
    const root = rootRef.current;
    const scroller = scrollerOf(root);
    if (!root || !scroller) return undefined;
    const stuck = new IntersectionObserver(([entry]) => {
      root.toggleAttribute("data-stuck", entry.intersectionRatio < 1 && entry.boundingClientRect.top < entry.rootBounds.top + 1);
    }, { root: scroller, threshold: [1] });
    stuck.observe(root);
    const land = () => {
      scroller.style.setProperty("--set-landing", `${root.offsetHeight + GAP}px`);
      scroller.style.setProperty("--set-stuck", `${root.offsetHeight + parseFloat(getComputedStyle(root).top || "0")}px`);
      const landed = recentLanding();
      if (landed?.classList.contains("setSection") && root.closest(".settingsPane")?.contains(landed)) {
        landed.scrollIntoView({ block: "start", behavior: "instant" });
      }
    };
    const sized = new ResizeObserver(land);
    land();
    sized.observe(root);
    return () => {
      stuck.disconnect();
      sized.disconnect();
      scroller.style.removeProperty("--set-landing");
      scroller.style.removeProperty("--set-stuck");
    };
  }, []);

  // The lit chip stays in the strip's view.
  React.useEffect(() => {
    const strip = stripRef.current;
    const chip = chipsRef.current?.querySelector('[aria-current="true"]');
    if (!strip || !chip || strip.scrollWidth <= strip.clientWidth) return;
    const s = strip.getBoundingClientRect(), c = chip.getBoundingClientRect();
    const by = c.left < s.left ? c.left - s.left - GAP * 2 : c.right > s.right ? c.right - s.right + GAP * 2 : 0;
    if (by) strip.scrollBy({ left: by, behavior: reducedMotion() ? "instant" : "smooth" });
  }, [current]);

  const jump = (name) => {
    const root = rootRef.current;
    const pane = root.closest(".settingsPane") || root.parentElement;
    const head = headOf(pane, name);
    const scroller = scrollerOf(root);
    if (!head || !scroller) return;
    setCurrent(name);
    const by = head.getBoundingClientRect().top - (scroller.getBoundingClientRect().top + root.offsetHeight + GAP);
    if (Math.abs(by) > 1) {
      const mark = {};
      jumped.current = mark;
      // once the jump's scroll is over, the next scroll is the reader's own
      const release = () => {
        if (jumped.current !== mark) return;
        jumped.current = null;
        readRef.current();
      };
      let timer = 0;
      const settle = () => {
        scroller.removeEventListener("scrollend", settle);
        clearTimeout(timer);
        requestAnimationFrame(() => scroller.addEventListener("scroll", release, { once: true, passive: true }));
      };
      timer = setTimeout(settle, 900); // where scrollend never comes
      scroller.addEventListener("scrollend", settle);
      scroller.scrollBy({ top: by, behavior: reducedMotion() ? "instant" : "smooth" });
    }
    landOn(head);
  };

  const onKeyDown = (event) => {
    const chips = [...chipsRef.current.querySelectorAll(".paneIndexChip")];
    const at = chips.indexOf(document.activeElement);
    const next = at < 0 ? null : stepIndex(event.key, at, chips.length, { axis: "x" });
    if (next == null) return;
    event.preventDefault();
    chips[next].focus();
  };
  const lit = Math.max(0, labels.indexOf(current));
  const stop = focused >= 0 ? focused : lit;
  return (
    <div ref={rootRef} className="paneIndex setStickyTop">
      <div ref={stripRef} className="paneIndexStrip">
        <div ref={chipsRef} className="paneIndexChips" role="toolbar" aria-label={t("Sections")} onKeyDown={onKeyDown}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(-1); }}>
          <span className="slidePill" aria-hidden="true" />
          {list.map((section, i) => (
            <button key={section.label} type="button" className="paneIndexChip" tabIndex={i === stop ? 0 : -1}
              aria-current={section.label === current ? "true" : undefined} title={section.title || undefined}
              onFocus={() => setFocused(i)} onClick={() => jump(section.label)}>
              {section.short || section.label}
              {section.count != null ? <span className="paneIndexCount" data-tone={section.tone || undefined}>{section.count}</span> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
