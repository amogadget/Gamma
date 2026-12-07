// The clips (help/clips/<id>.svg; docs/dev/help.md, "Clips"): every file,
// bundled at build time and read from its own root, so a clip is one file
// and its own registry row (clipFormat.js parseClip: its markup cut at its
// labels, ratio, len, beats, alt and labels).
//
// The glob is eager, so a clip is there on the first render (GuideOverlay
// remounts its card's clip; the deck turns slides). Only lazy chunks load
// this (Clip.jsx, HelpPanel's views, HelpCard), never the startup bundle;
// node code (the tools, the tests) reads clipFormat.js instead.
import { parseClip } from "./clipFormat.js";

const RAW = import.meta.glob("./clips/*.svg", { eager: true, query: "?raw", import: "default" });

export const CLIPS = Object.fromEntries(Object.entries(RAW).map(([file, svg]) => {
  const id = file.replace(/^.*\/|\.svg$/g, "");
  return [id, parseClip(id, svg)];
}));

// The clip a topic shows (a hover card, a New card): its part's when
// `part` is given and that part's clip is drawn, else the topic's first
// part's that is.
export function topicClip(topic, part = null) {
  const drawn = (p) => (p?.clip && CLIPS[p.clip] ? p.clip : null);
  const parts = topic?.parts || [];
  return drawn(parts[part ?? 0]) || parts.map(drawn).find(Boolean) || null;
}
