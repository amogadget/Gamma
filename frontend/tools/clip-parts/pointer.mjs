// The pointer's path through a clip, as the clip grammar writes it (docs/dev/help.md,
// "Clip parts"): nested m-move groups, the last leg outermost, around the
// pointer placed at its last point (tip at the point, scale 0.8, as
// clip-parts/pointer.svg). Prints the markup and when each leg ends, so the
// presses and halos can be timed to the arrivals.
//
//   node tools/clip-parts/pointer.mjs <x,y> <at:x,y> [<at:x,y> …]
//   node tools/clip-parts/pointer.mjs 150,180 0.3:64,100 0.95:140,100
//
// The first point is where the pointer is at the start; each leg glides to
// its point from `at` seconds, over clamp(0.38, 0.3 + distance × 0.0028, 0.9)
// (clipFormat.js motionSpan). A leg must start once the one before it ends.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { POINTER_PATH } from "../../src/guide/scene.js";
import { motionSpan } from "../../src/help/clipFormat.js";

const r = (n) => +n.toFixed(2);

// The legs: [{at, from: [x, y], to: [x, y], end}].
export function legs(start, steps) {
  let from = start, prevEnd = 0;
  return steps.map(({ at, to }) => {
    const dx = from[0] - to[0], dy = from[1] - to[1];
    const end = at + motionSpan(["m-move"], { "--m-dx": dx, "--m-dy": dy });
    if (at < prevEnd - 1e-9) throw new Error(`the leg at ${at} s starts before the one before it ends (${r(prevEnd)} s)`);
    const leg = { at, from, to, dx: r(dx), dy: r(dy), end: r(end) };
    from = to;
    prevEnd = end;
    return leg;
  });
}

// The markup, indented by `pad`.
export function pointerMarkup(start, steps, pad = "  ") {
  const ls = legs(start, steps);
  const [x, y] = ls.length ? ls.at(-1).to : start;
  const lines = [];
  ls.slice().reverse().forEach((l, i) => lines.push(`${pad}${"  ".repeat(i)}<g class="m-move" style="--m-at: ${l.at}; --m-dx: ${l.dx}; --m-dy: ${l.dy}">`));
  const inner = pad + "  ".repeat(ls.length);
  lines.push(`${inner}<g transform="translate(${r(x - 1.6)} ${r(y - 1.6)}) scale(0.8)">`);
  lines.push(`${inner}  <path class="m-pointer" d="${POINTER_PATH}" />`);
  lines.push(`${inner}</g>`);
  ls.forEach((_, i) => lines.push(`${pad}${"  ".repeat(ls.length - 1 - i)}</g>`));
  return { markup: lines.join("\n"), legs: ls };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [first, ...rest] = process.argv.slice(2);
  if (!first) throw new Error("usage: node tools/clip-parts/pointer.mjs <x,y> <at:x,y> …");
  const pt = (s) => s.split(",").map(Number);
  const { markup, legs: ls } = pointerMarkup(pt(first), rest.map((s) => {
    const [at, xy] = s.split(":");
    return { at: Number(at), to: pt(xy) };
  }));
  console.log(markup);
  for (const l of ls) console.log(`<!-- leg ${l.at} s → ${l.end} s: (${l.from}) → (${l.to}) -->`);
}
