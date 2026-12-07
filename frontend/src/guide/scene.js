// A step's scene: a short, looping demonstration drawn over the real UI —
// a ghost pointer that double-clicks a title, drags a window to where it
// would dock, types into a field — so a card can say five
// words and show the rest. A scene is data on the step (`scene: [...]`);
// it never touches the app: nothing is clicked, typed or moved, it only
// draws in the overlay's scene layer (docs/dev/onboarding.md, "Scenes").
//
// Geometry is read from the anchors each time the scene plays, so it
// follows the layout. The scene steps aside while the user tries it (a
// press, or their pointer on a spot the scene uses), and comes back once
// they stop. Under
// reduced motion it shows its last frame, still. On a touch screen the
// pointer is a fingertip and a right-click is a long press.
import { anchorElement } from "./anchors.js";
import { chordLabel } from "../shared/lib/hotkeys.js";

// The guide's one timing scale, for scenes and for the demo pointer
// (guide.css's .guideCursor glide is MOTION.glide).
export const MOTION = {
  glide: 520,   // the pointer moving to its next target
  press: 90,    // a button going down, or up
  ripple: 520,  // the ring a press leaves
  dwell: 1600,  // the finished frame holds this long before the loop restarts
  rest: 450,    // the blank pause between loops
  fade: 160,    // shapes and the pointer fading in or out
  idle: 1500,   // how long the user must have left the scene alone before it comes back
  ease: "cubic-bezier(0.22, 0.61, 0.36, 1)",
  easeInOut: "cubic-bezier(0.45, 0, 0.25, 1)",
};

// The pointer both the scenes and the demos draw.
export const POINTER_PATH = "M2 2 L2 20 L7 15.5 L10.5 23 L14 21.5 L10.5 14 L17 14 Z";

// The primitives, each { <kind>: anchor, ...options } (`wait` takes ms):
//   point  {at?}                         glide there, with a soft hover halo
//   click  {at?, count?, button?, key?}  press with a ripple; count 2 is a double-click, button "right" a right-click,
//                                        key ("Alt" | "Mod" | "Shift") a click with that key held, its cap beside the pointer
//   drag   {at?, to: {zone, window}}     carry an outline of the anchor to where `window` would dock on
//                                        side `zone` ("left" | "right" | "bottom"), the dock's drop preview there
//   drag   {at?, to: {offset: [dx, dy], size?: [w, h]}}
//                                        carry it by that many pixels; a drop preview of `size` (the anchor's
//                                        height, 220 px wide, by default) shows where it lands — a note nested
//   type                                 a caret and a growing line of text inside a field
//   wait   ms
// `at` is a point inside the anchor's box as fractions of it, [0.5, 0.5] by default.
export const SCENE_KINDS = ["point", "click", "drag", "type", "wait"];
const sceneKind = (primitive) => SCENE_KINDS.find((kind) => kind in primitive) || null;
export const DOCK_ZONES = ["left", "right", "bottom"];
export const DOCK_WINDOWS = ["chat", "notes"];
export const SCENE_KEYS = ["Alt", "Mod", "Shift"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// An anchor's box, a dock zone's ({zone, window}), or the box a drag by
// {offset} lands in, measured from `from` (the dragged anchor's box).
function boxOf(target, services, from = null) {
  if (target?.offset) {
    if (!from) return null;
    const [dx, dy] = target.offset;
    const [w, h] = target.size || [220, from.height];
    return { left: from.left + dx, top: from.top + dy, width: w, height: h, right: from.left + dx + w, bottom: from.top + dy + h };
  }
  const b = typeof target === "string" ? anchorElement(target)?.getBoundingClientRect()
    : services.dockZone?.(target.window, target.zone);
  return b?.width && b?.height
    ? { left: b.left, top: b.top, width: b.width, height: b.height, right: b.left + b.width, bottom: b.top + b.height } : null;
}
const pointIn = (box, at = [0.5, 0.5]) => ({ x: box.left + box.width * at[0], y: box.top + box.height * at[1] });
const translate = (p) => `translate(${p.x}px, ${p.y}px)`;

// Plays `scene` in `layer` (the overlay's scene element) until the
// returned stop() is called. services.dockZone(window, side) gives a dock
// zone's box; touch draws a fingertip instead of a pointer.
export function playScene(layer, scene, { services = {}, reduced = false, touch = false } = {}) {
  let alive = true;
  let pass = 0;          // bumped to abandon the pass in flight
  let paused = false;
  let resume = 0;
  const running = new Set();
  const dur = (ms) => (reduced ? 0 : ms);

  // The pointer: one element for the whole scene, moved by transform.
  const pointer = document.createElement("div");
  pointer.className = `guidePointer guideScenePointer${touch ? " touch" : ""}`;
  pointer.innerHTML = touch ? '<span class="guideTouch"></span>'
    : `<svg width="22" height="26" viewBox="0 0 22 26" aria-hidden="true"><path d="${POINTER_PATH}" /></svg>`;
  const tip = pointer.firstElementChild;
  pointer.style.opacity = "0";
  layer.appendChild(pointer);
  let at = null;      // where the pointer is, or null while hidden
  let halo = null;
  let shapes = [];
  // The spots this pass played on: the user's pointer there means they are
  // trying it. A big anchor (the whole PDF pane) counts only where a
  // stroke went, so reading the card over it does not hold the scene back.
  let hot = [];
  const touches = (box) => { if (box) hot.push(box); return box; };

  const animate = (el, frames, opts) => {
    const anim = el.animate(frames, { duration: dur(opts.duration ?? MOTION.fade), easing: opts.easing ?? MOTION.ease, delay: dur(opts.delay ?? 0), fill: opts.fill ?? "none" });
    running.add(anim);
    anim.finished.catch(() => {}).finally(() => running.delete(anim));
    return anim;
  };
  // Ends the pass when the scene was stopped, paused or restarted meanwhile.
  const go = async (mine, promise) => {
    await promise;
    if (!alive || paused || mine !== pass) throw new Error("abandoned");
  };
  const shape = (className, box) => {
    const el = document.createElement("div");
    el.className = className;
    if (box) Object.assign(el.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    layer.insertBefore(el, pointer); // under the pointer, always
    shapes.push(el);
    return el;
  };
  const dropHalo = () => {
    if (!halo) return;
    const old = halo;
    halo = null;
    animate(old, [{ opacity: 1 }, { opacity: 0 }], {}).finished.then(() => old.remove(), () => old.remove());
  };
  // A right-click: a mouse beside the pointer with its right button lit.
  const showMouse = (on) => {
    let badge = pointer.querySelector(".guideMouse");
    if (!on) { badge?.remove(); return; }
    if (badge) return;
    badge = document.createElement("span");
    badge.className = "guideModifier guideMouse";
    badge.innerHTML = '<svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><rect x="1" y="1" width="10" height="14" rx="5" /><path d="M6 1v6M6 7h5V6a5 5 0 0 0-5-5z" /></svg>';
    pointer.appendChild(badge);
  };
  // A click with a key held: the key's cap beside the pointer, the one the
  // area-drag demo shows ("Mod" reads Ctrl, or ⌘ on a Mac).
  const showKey = (key) => {
    pointer.querySelector(".guideHeldKey")?.remove();
    if (!key) return;
    const cap = document.createElement("kbd");
    cap.className = "guideModifier guideHeldKey";
    cap.textContent = chordLabel(key);
    pointer.appendChild(cap);
  };

  async function glide(mine, to, { duration, easing } = {}) {
    dropHalo();
    if (!at) {
      // It arrives from a little below and to the right of its first target.
      const from = { x: to.x + 34, y: to.y + 42 };
      pointer.style.transform = translate(from);
      pointer.style.opacity = "1";
      animate(pointer, [{ opacity: 0 }, { opacity: 1 }], {});
      at = from;
    }
    const distance = Math.hypot(to.x - at.x, to.y - at.y);
    const time = duration ?? clamp(260 + distance * 0.55, 380, MOTION.glide + 380);
    const from = at;
    pointer.style.transform = translate(to);
    at = to;
    await go(mine, animate(pointer, [{ transform: translate(from) }, { transform: translate(to) }], { duration: time, easing }).finished);
  }
  async function press(mine, point, { hold = false, long = false } = {}) {
    tip.style.transform = "scale(0.84)";
    await go(mine, animate(tip, [{ transform: "none" }, { transform: "scale(0.84)" }], { duration: MOTION.press }).finished);
    const ring = shape("guideSceneRipple", { left: point.x - 18, top: point.y - 18, width: 36, height: 36 });
    // A long press: the ring grows slowly while the finger stays down.
    const ripple = animate(ring, [{ opacity: 0.85, transform: "scale(0.35)" }, { opacity: 0, transform: "scale(1.5)" }],
      { duration: long ? MOTION.ripple * 1.6 : MOTION.ripple, fill: "forwards" });
    if (long) await go(mine, ripple.finished);
    if (hold) return;
    tip.style.transform = "";
    await go(mine, animate(tip, [{ transform: "scale(0.84)" }, { transform: "none" }], { duration: MOTION.press }).finished);
  }
  async function release(mine) {
    tip.style.transform = "";
    await go(mine, animate(tip, [{ transform: "scale(0.84)" }, { transform: "none" }], { duration: MOTION.press }).finished);
  }

  const play = {
    async point(mine, p) {
      const box = touches(boxOf(p.point, services));
      if (!box) return;
      const to = pointIn(box, p.at);
      await glide(mine, to);
      halo = shape("guideSceneHalo", { left: to.x - 16, top: to.y - 16, width: 32, height: 32 });
      animate(halo, [{ opacity: 0, transform: "scale(0.6)" }, { opacity: 1, transform: "none" }], { duration: 220 });
      await go(mine, sleep(dur(520)));
    },
    async click(mine, p) {
      const box = touches(boxOf(p.click, services));
      if (!box) return;
      const to = pointIn(box, p.at);
      await glide(mine, to);
      await go(mine, sleep(dur(160)));
      const right = p.button === "right";
      if (right && !touch) showMouse(true);
      showKey(p.key);
      for (let i = 0; i < (p.count || 1); i++) {
        if (i) await go(mine, sleep(dur(70)));
        await press(mine, to, { long: right && touch });
      }
      await go(mine, sleep(dur(420)));
      showMouse(false);
      showKey(null);
    },
    async drag(mine, p) {
      const fromBox = touches(boxOf(p.drag, services));
      const toBox = boxOf(p.to, services, fromBox);
      if (!fromBox || !toBox) return;
      const start = pointIn(fromBox, p.at);
      const end = pointIn(toBox, [0.5, 0.42]);
      await glide(mine, start);
      await go(mine, sleep(dur(160)));
      await press(mine, start, { hold: true });
      // Where it lands: the dock's own drop preview, at the real geometry;
      // over it, an outline of the grabbed control riding with the pointer.
      const preview = shape("guideScenePreview", toBox);
      preview.style.opacity = "0";
      const carried = shape("guideSceneGhost guideSceneCarried", {
        left: fromBox.left, top: fromBox.top, width: Math.min(fromBox.width, 220), height: Math.min(fromBox.height, 64),
      });
      const time = clamp(500 + Math.hypot(end.x - start.x, end.y - start.y) * 0.7, 700, 1300);
      const shift = { x: end.x - start.x, y: end.y - start.y };
      carried.style.transform = translate(shift);
      animate(carried, [{ transform: "none", opacity: 0.4 }, { transform: translate(shift), opacity: 1 }], { duration: time, easing: MOTION.easeInOut });
      preview.style.opacity = "1";
      animate(preview, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: time * 0.35, fill: "backwards" });
      await glide(mine, end, { duration: time, easing: MOTION.easeInOut });
      await go(mine, sleep(dur(220)));
      await release(mine);
      const fadeCarried = animate(carried, [{ opacity: 1 }, { opacity: 0 }], {});
      fadeCarried.finished.then(() => carried.remove(), () => {});
      await go(mine, sleep(dur(500)));
    },
    async type(mine, p) {
      const box = touches(boxOf(p.type, services));
      if (!box) return;
      // The pointer steps out of the way, as the demo's does while it types.
      if (at) {
        dropHalo();
        pointer.style.opacity = "0";
        await go(mine, animate(pointer, [{ opacity: 1 }, { opacity: 0 }], {}).finished);
        at = null;
      }
      // The field's own face, painted over its placeholder, so the line
      // types into what looks like an empty field (read, never changed).
      const field = anchorElement(p.type);
      const style = field && getComputedStyle(field);
      if (style && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor)) {
        const inset = parseFloat(style.borderTopWidth) || 0;
        const face = shape("guideSceneFace", { left: box.left + inset, top: box.top + inset, width: box.width - 2 * inset, height: box.height - 2 * inset });
        face.style.background = style.backgroundColor;
        face.style.borderRadius = `${Math.max(0, (parseFloat(style.borderTopLeftRadius) || 0) - inset)}px`;
        await go(mine, animate(face, [{ opacity: 0 }, { opacity: 1 }], {}).finished);
      }
      const height = clamp(box.height * 0.5, 10, 18);
      const x = box.left + Math.min(12, box.width * 0.06);
      const y = box.top + (box.height - height) / 2;
      const width = Math.min(box.width * 0.6, 180);
      const line = shape("guideSceneLine", { left: x, top: y + height / 2 - 3, width, height: 6 });
      const caret = shape("guideSceneCaret", { left: x, top: y, width: 2, height });
      const time = clamp(width * 7, 700, 1300);
      line.style.transform = "none";
      animate(line, [{ transform: "scaleX(0)" }, { transform: "none" }], { duration: time, easing: "linear" });
      caret.style.transform = `translateX(${width + 2}px)`;
      await go(mine, animate(caret, [{ transform: "none" }, { transform: `translateX(${width + 2}px)` }], { duration: time, easing: "linear" }).finished);
      await go(mine, sleep(dur(300)));
    },
    async wait(mine, p) { await go(mine, sleep(dur(p.wait))); },
  };

  const clear = () => {
    running.forEach((anim) => anim.cancel());
    running.clear();
    shapes.forEach((el) => el.remove());
    shapes = [];
    halo = null;
    showMouse(false);
    showKey(null);
    tip.style.transform = "";
    pointer.style.opacity = "0";
    at = null;
  };

  async function loop() {
    const mine = ++pass;
    try {
      for (;;) {
        hot = [];
        for (const primitive of scene) {
          const kind = sceneKind(primitive);
          if (kind) await play[kind](mine, primitive);
        }
        if (reduced) return; // the last frame stays
        await go(mine, sleep(MOTION.dwell));
        dropHalo();
        const fading = [pointer, ...shapes].map((el) => animate(el, [{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], { fill: "forwards" }).finished);
        await go(mine, Promise.all(fading));
        clear();
        await go(mine, sleep(MOTION.rest));
      }
    } catch { /* stopped, paused or restarted */ }
  }

  // The user pressing, or their pointer on a spot the scene uses: they are
  // trying it, so the scene leaves; it comes back once they have been
  // elsewhere a while.
  const NEAR = 10;
  const inside = (e) => hot.some((r) => e.clientX >= r.left - NEAR && e.clientX <= r.right + NEAR
    && e.clientY >= r.top - NEAR && e.clientY <= r.bottom + NEAR);
  const onPointer = (e) => {
    if (!e.isTrusted || !alive) return;
    if (inside(e) || e.type === "pointerdown") {
      clearTimeout(resume);
      resume = 0;
      if (!paused) { paused = true; pass++; clear(); }
      return;
    }
    if (paused && !resume) resume = setTimeout(() => { resume = 0; paused = false; loop(); }, MOTION.idle);
  };
  window.addEventListener("pointermove", onPointer, { passive: true });
  window.addEventListener("pointerdown", onPointer, { passive: true });
  loop();

  return () => {
    alive = false;
    pass++;
    clearTimeout(resume);
    window.removeEventListener("pointermove", onPointer);
    window.removeEventListener("pointerdown", onPointer);
    clear();
    pointer.remove();
  };
}
