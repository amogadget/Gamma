// The page's suggestions on a surface (chat/noteReview.js), a person's or
// an agent's: a highlight, a drawing, a text box or a picture made or
// changed, a page of paper made, which the page draws as itself. One that
// is a suggestion (until it is accepted or rejected) is framed in green,
// and so is the change a click in the chat shows, each with its buttons at
// the frame's right edge (editor/ReviewButtons.jsx: Accept and Reject, who
// made it where the viewer only reads the page, or the shown change's
// Hide), as the block's row in the notes has them. A PDF page is its page's
// number, a page of paper its sheet's id (markup/MarkupLayers.jsx mounts
// this over the other layers, with the surface's marks).
//
// - A block the surface draws now is framed where it is drawn, whoever
//   moved it since: a picture by its frame turned, a text box and a
//   highlight's passage as the page draws them (measured: a text box's
//   text decides its size, which the stored one may not say), a drawing
//   around its strokes, or around those a change of them added, changed or
//   erased (ink/InkLayer.jsx inkChangeOf, which tints them), a page of
//   paper whole. A move or a resize leaves a dashed frame where it was.
// - Anything else by its record: a highlight the page does not draw, and a
//   block deleted, a dashed red frame at its old place (a drawing's strokes
//   faded in it, from its file) with its buttons.
// - A change made with another block's (a page of paper's drawings with
//   it, a paste: chat/noteReview.js `topId`) has its buttons on that
//   block's: framed without them, or not at all inside the page of paper's
//   own frame.
// - While the viewer writes here — a tool armed (the pen, the eraser, the
//   lasso, the Text tool, a text highlighter) or a stylus writing with
//   nothing armed — their own suggestion is framed without its buttons,
//   which would otherwise be under the next stroke or selection.
//
// The frames take no pointer; the buttons do. The shown change's frame
// carries shownMark, so a press within it keeps the change shown
// (chat/noteReview.js). Each surface watches its page's changes
// (`useWatchPage`), so they are read whether or not the notes show.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { clamp, inkBounds, unionBox } from "../ink/ink.js";
import * as inkStore from "../ink/inkStore";
import { Strokes, inkChangeOf, useInkVersion } from "../ink/InkLayer";
import {
  CHANGE_STATES, placedBox, placedFrame, shownMark, surfaceKey, useChangesOf, useHighlightChanges, useSurfaceChanges,
  useWatchPage,
} from "../chat/noteReview.js";
import { isYou } from "../chat/agents.js";
import { ReviewButtons } from "../editor/ReviewButtons";
import { useMarkTools } from "../pdf/MarkTools.jsx";
import { lastPointer } from "../shared/lib/pointer.js";
import { usePageTools } from "./PageTools";

const EMPTY = [];
const NO_BOXES = new Map();
const PAD = 4; // the frame's room around what it holds, in points
const padded = ([x0, y0, x1, y1]) => [x0 - PAD, y0 - PAD, x1 + PAD, y1 + PAD];
// A box measured in `frame` ([width, height]; none: the surface's own
// points) in the layer's units, of `width` across.
const inLayer = (box, frame, width) => (frame?.[0] ? box.map((v) => (v * width) / frame[0]) : box);
const sameBox = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.5);
const sameBoxes = (a, b) => a.size === b.size && [...a].every(([id, box]) => b.has(id) && sameBox(box, b.get(id)));
// What the layer frames: the suggestions, and the change shown from the chat.
const framed = (change) => !!change && (change.state === CHANGE_STATES.OPEN || !!change.shown);
// A change whose every author is the viewer: theirs alone.
const viewersOwn = (change) => !!change.authors?.length && change.authors.every(isYou);
const stop = (e) => e.stopPropagation();

// Where a change of a block's properties found it (its first step's
// `before`), in the layer's units: a text box's or a picture's frame, a
// highlight's passage on this surface (`key`); null for any other.
function wasBox(change, key, width) {
  const first = change.steps[0];
  if (first?.kind !== "props") return null;
  const before = first.revert?.before;
  const box = placedBox(before);
  if (box) return box;
  const at = placedFrame(change.pageId, before);
  return at?.box && !at.ink && at.surface === key ? inLayer(at.box, at.frame, width) : null;
}

// What the surface draws now of a text box or a highlight: the box of each
// one's element (a text box, markup/TextBoxLayer.jsx) or of its passage's
// rectangles (pdf/PdfViewer.jsx), id → [x0, y0, x1, y1] in the layer's
// units (`layer`'s element, of `width` across), measured after each render
// and again as one resizes (a text box's text grows as it is typed).
const DRAWN = ".textBox[data-box-id], [data-hl-id]:not(.pdfNoteBadge)";
function useDrawn(layer, ids, width) {
  const [drawn, setDrawn] = useState(NO_BOXES);
  const wanted = ids.join("\n");
  useLayoutEffect(() => {
    const el = layer.current, surface = el?.parentElement;
    const want = new Set(wanted ? wanted.split("\n") : EMPTY);
    const parts = want.size && surface ? [...surface.querySelectorAll(DRAWN)].filter((p) => want.has(p.dataset.boxId || p.dataset.hlId)) : EMPTY;
    const measure = () => {
      const L = el?.getBoundingClientRect(), k = L ? L.width / width : 0;
      if (!(k > 0) && parts.length) return;
      const next = new Map();
      for (const p of parts) {
        const r = p.getBoundingClientRect(), id = p.dataset.boxId || p.dataset.hlId;
        next.set(id, unionBox(next.get(id), [(r.left - L.left) / k, (r.top - L.top) / k, (r.right - L.left) / k, (r.bottom - L.top) / k]));
      }
      setDrawn((was) => (sameBoxes(was, next) ? was : next));
    };
    measure();
    if (!parts.length) return undefined;
    const sizes = new ResizeObserver(measure);
    for (const p of parts) sizes.observe(p);
    return () => sizes.disconnect();
  });
  return drawn;
}

// The buttons by their frame (`frame`: [x0, y0, x1, y1] in the layer's
// units, of `width` × `height`), kept inside its page, which the next page
// would paint over: below the frame where they fit, else above it, else
// over the frame's foot; ending at the frame's right edge, moved in from
// the page's left. Measured in screen pixels, and again as the page or the
// buttons resize (a zoom, a Reject's refusal). Their presses are not the
// page's, which would start a selection or a stroke.
function ReviewTag({ frame: [, y0, x1, y1], width, height, children }) {
  const ref = useRef(null);
  const [at, setAt] = useState(null);
  useLayoutEffect(() => {
    const tag = ref.current, layer = tag?.parentElement;
    if (!tag || !layer) return undefined;
    const place = () => {
      const W = layer.clientWidth, H = layer.clientHeight, w = tag.offsetWidth, h = tag.offsetHeight;
      if (!W || !H) return;
      const below = (y1 / height) * H, above = (y0 / height) * H - h;
      const next = {
        left: clamp((x1 / width) * W - w, 0, W - w),
        top: below + h <= H ? below : above >= 0 ? above : clamp(below, 0, H - h),
      };
      setAt((was) => (was && was.left === next.left && was.top === next.top ? was : next));
    };
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(layer);
    sizes.observe(tag);
    return () => sizes.disconnect();
  }, [y0, x1, y1, width, height]);
  return (
    <div ref={ref} className="reviewTag"
      style={at || { right: `${(1 - x1 / width) * 100}%`, top: `${(y1 / height) * 100}%` }}>
      <div className="reviewTagBox" onPointerDown={stop} onMouseDown={stop}>{children}</div>
    </div>
  );
}

// A change's frame and its buttons: `box` in the layer's units (null:
// nothing to frame yet, a file on its way), `was` where a move or a resize
// found it, `gone` for a block deleted, `ink` its strokes faded in it;
// `tag` false leaves the buttons out.
function ChangeFrame({ change, box, was = null, gone = false, ink = null, tag, decide, width, height }) {
  if (!box) return null;
  const pct = (v, of) => `${(v / of) * 100}%`;
  const place = ([x0, y0, x1, y1]) => ({ left: pct(x0, width), top: pct(y0, height), width: pct(x1 - x0, width), height: pct(y1 - y0, height) });
  const frame = padded(box);
  return (
    <>
      {was && !sameBox(was, box) ? <div className="reviewObjectFrame was" style={place(padded(was))} /> : null}
      {ink ? (
        <svg className="reviewGoneInk" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
          <Strokes ink={ink} />
        </svg>
      ) : null}
      <div className={`reviewObjectFrame${gone ? " gone" : ""}`} {...shownMark(change)} style={place(frame)} />
      {tag ? (
        <ReviewTag frame={frame} width={width} height={height}>
          <ReviewButtons change={change} blockId={change.blockId} decide={decide} />
        </ReviewTag>
      ) : null}
    </>
  );
}

// A drawing's file, loaded (the store's version draws this again once it
// is in); null while it is on its way, or for none.
function useInkFile(url) {
  useInkVersion();
  const file = url ? inkStore.fileOf(url) : null;
  if (url && !file) inkStore.loadInk(url);
  return file;
}

// A block on the surface now, framed where it is (`item`: {id, kind
// "sheet" | "ink" | "box" | "picture", block}; `drawn` its box as the page
// draws it, for a text box): a page of paper whole, inside its edge.
function HeldFrame({ item, change, drawn, surface, frameProps }) {
  if (item.kind === "ink") return <HeldInkFrame block={item.block} change={change} frameProps={frameProps} />;
  const { width, height } = frameProps;
  if (item.kind === "sheet") return <ChangeFrame change={change} box={[PAD, PAD, width - PAD, height - PAD]} {...frameProps} />;
  const stored = placedBox(item.block.properties);
  const was = wasBox(change, surface, width);
  // a text box as drawn, the place it was moved from shifted as its stored frame was
  const box = drawn || stored;
  const ghost = was && stored && drawn && !sameBox(was, stored) ? was.map((v, i) => drawn[i] + v - stored[i]) : drawn ? null : was;
  return <ChangeFrame change={change} box={box} was={ghost} gone={change.type === "delete"} {...frameProps} />;
}
// A drawing: around the strokes a change of them added, changed or erased,
// else around all of it as it is drawn (its place on the PDF page while
// its file is on its way).
function HeldInkFrame({ block, change, frameProps }) {
  useInkVersion();
  const drawn = inkStore.inkShown(block, { restore: false });
  const at = placedFrame(change.pageId, block.properties);
  const box = inkChangeOf(change, drawn)?.box || inkBounds(drawn) || (at?.box ? inLayer(at.box, at.frame, frameProps.width) : null);
  return <ChangeFrame change={change} box={box} gone={change.type === "delete"} {...frameProps} />;
}

// A change drawn by its record (`at`: chat/noteReview.js useSurfaceChanges'
// entry): a highlight where its passage was put, a block deleted at its
// old place.
function RecordedFrame({ at, surface, frameProps }) {
  const { change } = at;
  const gone = change.type === "delete";
  const file = useInkFile(gone ? at.ink : "");
  const box = at.box ? inLayer(at.box, at.frame, frameProps.width) : inkBounds(file);
  return <ChangeFrame change={change} box={box} was={gone ? null : wasBox(change, surface, frameProps.width)} gone={gone}
    ink={gone ? file : null} {...frameProps} />;
}

// The blocks a surface holds now that a change may frame: a page of paper
// itself, then its drawings, text boxes and pictures.
function heldOn(surface, marks) {
  return [
    ...(typeof surface === "string" && surface ? [{ id: surface, kind: "sheet", block: null }] : EMPTY),
    ...(marks?.ink || EMPTY).map((block) => ({ id: block.id, kind: "ink", block })),
    ...(marks?.boxes || EMPTY).map((block) => ({ id: block.id, kind: "box", block })),
    ...(marks?.pictures || EMPTY).map((block) => ({ id: block.id, kind: "picture", block })),
  ];
}

// `review` (PageTools): "decide" on a page the viewer may change, "draw" on
// one they set to Reading, none where the page's review is not theirs to
// see (a viewer's, a share link's). `penWrites`: a stylus writes on this
// surface with nothing armed (ink/pencilActions.js penToolOn).
export function ReviewLayer({ surface, width, height, marks, penWrites = false }) {
  const { pageId, review, ink, text } = usePageTools();
  const highlighter = useMarkTools().armedId;
  useWatchPage(pageId, !!review);
  const ref = useRef(null);
  const key = surfaceKey(pageId, surface);
  const held = useMemo(() => heldOn(surface, marks), [surface, marks]);
  const heldChanges = useChangesOf(held.map((item) => item.id));
  const recorded = useSurfaceChanges(key);
  const highlights = useHighlightChanges(typeof surface === "number" ? pageId : "");
  const measured = useMemo(() => [...held.filter((item, i) => item.kind === "box" && framed(heldChanges[i])).map((item) => item.id),
    ...highlights.filter(framed).map((c) => c.blockId)], [held, heldChanges, highlights]);
  const drawn = useDrawn(ref, measured, width);
  if (!review || !width || !height) return null;
  // the viewer writing here: their own suggestions keep their frames, without buttons
  const writing = !!ink?.tool || !!text?.armed || !!highlighter || (penWrites && lastPointer() === "pen");
  const frameProps = { decide: review === "decide", width, height };
  const tagOf = (change) => !change.topId && !(writing && viewersOwn(change));
  // A page of paper framed whole holds what was made with it: one frame, one pair of buttons.
  const sheet = held[0]?.kind === "sheet" && framed(heldChanges[0]) ? heldChanges[0] : null;
  const inSheet = (change) => !!sheet && change.topId === sheet.blockId;
  const frames = [];
  const done = new Set();
  held.forEach((item, i) => {
    const change = heldChanges[i];
    if (!framed(change) || inSheet(change)) return;
    done.add(change.blockId);
    frames.push(<HeldFrame key={item.id} item={item} change={change} drawn={drawn.get(item.id) || null} surface={key}
      frameProps={{ ...frameProps, tag: tagOf(change) }} />);
  });
  for (const change of highlights) {
    const box = drawn.get(change.blockId);
    if (!box || !framed(change) || done.has(change.blockId)) continue;
    done.add(change.blockId);
    frames.push(<ChangeFrame key={change.blockId} change={change} box={box} was={wasBox(change, key, width)}
      {...frameProps} tag={tagOf(change)} />);
  }
  for (const at of recorded) {
    if (!framed(at.change) || done.has(at.change.blockId) || inSheet(at.change)) continue;
    done.add(at.change.blockId);
    frames.push(<RecordedFrame key={at.change.blockId} at={at} surface={key}
      frameProps={{ ...frameProps, tag: tagOf(at.change) }} />);
  }
  // (kept while it measures what it may frame: the page's text boxes and highlights)
  if (!frames.length && !measured.length) return null;
  return <div ref={ref} className="reviewLayer">{frames}</div>;
}
