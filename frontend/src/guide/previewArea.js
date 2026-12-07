import { anchorElement } from "./anchors.js";
import { chordLabel, heldFlags } from "../shared/lib/hotkeys.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The rendered text nodes of a page's text layer, with their screen boxes.
function layerNodes(page) {
  const layer = page.querySelector('[data-guide="pdf.textLayer"]');
  if (!layer) return null;
  const nodes = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    nodes.push({ text: node.textContent, box: range.getBoundingClientRect() });
  }
  return nodes;
}

// The demo paper's attention formula: the line holding "Attention(" and
// "softmax", without its equation number.
function formulaBox(nodes, expectedY) {
  const start = nodes.filter((n) => /Attention/i.test(n.text))
    .sort((a, b) => Math.abs(a.box.top - expectedY) - Math.abs(b.box.top - expectedY))[0];
  if (!start) return null;
  const baseline = start.box.top + start.box.height / 2;
  const parts = nodes.filter((n) => n.box.width > 0 && n.box.left >= start.box.left - 3
    && Math.abs(n.box.top + n.box.height / 2 - baseline) < start.box.height * 1.8
    && !/^\s*\(\d+\)\s*$/.test(n.text)
    && (n === start || n.text.trim().length < 20 || /softmax/i.test(n.text)));
  if (!parts.some((n) => /softmax/i.test(n.text))) return null;
  return {
    left: Math.min(...parts.map((n) => n.box.left)) - 8,
    top: Math.min(...parts.map((n) => n.box.top)) - 8,
    right: Math.max(...parts.map((n) => n.box.right)) + 8,
    bottom: Math.max(...parts.map((n) => n.box.bottom)) + 8,
  };
}

// Exercise the viewer's real rectangle-drag path, then cancel before release
// would capture an image or create a pending annotation. `find` names what
// to box: the demo paper's formula ({page, rects, pageH}, the first tour's
// findEquation); without one, a box near the top of the page in view. The
// drag holds the account's area key (`services.areaKey`: Ctrl, ⌘ on a Mac,
// unless rebound), and its cap beside the pointer names it.
export async function previewArea(live, cancelled, onCleanup, { find, services = {} } = {}) {
  const target = await find?.();
  if (cancelled()) return;
  const viewerElement = anchorElement("pdf.viewer");
  const viewer = viewerElement?.getBoundingClientRect();
  if (!viewer) return;
  const pages = [...document.querySelectorAll('[data-guide="pdf.page"]')];
  const targetPage = target && pages.find((el) => Number(el.dataset.page) === target.page);
  const page = targetPage || pages.find((el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > viewer.top + 120 && r.top < viewer.bottom - 260;
  });
  if (!page) return;
  let box = null;
  if (targetPage) {
    const initial = page.getBoundingClientRect();
    const hit = target.rects[0];
    // The formula near the top third of the view.
    viewerElement.scrollTop += initial.top + hit.y1 * initial.height / target.pageH - viewer.top - viewer.height * 0.3;
    const deadline = performance.now() + 8000;
    while (!box && performance.now() < deadline) {
      if (cancelled()) return;
      const nodes = layerNodes(page);
      if (nodes) {
        const pageRect = page.getBoundingClientRect();
        const expectedY = pageRect.top + hit.y1 * pageRect.height / target.pageH;
        box = formulaBox(nodes, expectedY);
      }
      if (!box) await sleep(100);
    }
  }
  const r = page.getBoundingClientRect();
  const x = box?.left ?? Math.max(r.left, viewer.left) + 45;
  const y = box ? Math.max(box.top, viewer.top + 8) : Math.max(r.top, viewer.top) + 80;
  const width = box ? box.right - x : Math.min(240, r.right - x - 30, viewer.right - x - 30);
  const height = box ? Math.min(box.bottom, viewer.bottom - 8) - y : Math.min(110, r.bottom - y - 30, viewer.bottom - y - 220);
  if (width < 30 || height < 30) return;
  const pointerId = 971;
  const areaKey = services.areaKey?.() || "Mod";
  let dragging = false;
  const emit = (type, clientX = x, clientY = y, el = document) => el.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId, pointerType: "mouse", isPrimary: true, button: 0,
    buttons: 1, ...heldFlags(areaKey), clientX, clientY,
  }));
  const clear = () => {
    if (dragging) { dragging = false; emit("pointercancel"); }
  };
  onCleanup(clear);
  const check = () => { if (cancelled()) throw new Error("cancelled"); };
  const show = (progress, pressed) => live({ anchor: "pdf.viewer", cursor: {
    x: x + width * progress, y: y + height * progress,
    pressed, dragging: pressed, modifier: chordLabel(areaKey),
  } });
  try {
    show(0, false);
    await sleep(650); check();
    dragging = true;
    emit("pointerdown", x, y, page);
    const frames = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 40;
    for (let i = 1; i <= frames; i++) {
      check();
      const progress = i / frames;
      emit("pointermove", x + width * progress, y + height * progress);
      show(progress, true);
      await sleep(frames === 1 ? 0 : 30);
    }
    await sleep(1000); check();
  } finally { clear(); }
}
