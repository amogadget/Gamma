import test from "node:test";
import assert from "node:assert/strict";
import { insertMention, mentionAt, pageMentions, sentChips } from "../src/chat/paperMentions.js";

test("mentions follow the caret, support phrases, and exclude email and completed mentions", () => {
  assert.deepEqual(mentionAt("Compare @cavity readout", 23), { start: 8, end: 23, query: "cavity readout" });
  for (const text of ["ada@example.com", "@“cavity paper” ", "@paper\nnext"]) assert.equal(mentionAt(text, text.length), null);
  assert.equal(mentionAt("@paper", 1, 6), null);
  const text = "Compare @cavity with the open paper";
  const mention = mentionAt(text, 15);
  const result = insertMention(text, mention, "Cavity readout");
  assert.equal(result.text, "Compare @“Cavity readout”  with the open paper");
  assert.equal(result.caret, "Compare @“Cavity readout” ".length);
});

test("a sent message finds its mentions again, and shows each page it carried once", () => {
  const title = "Laser cooling below the Doppler limit by polarization gradients: simple theoretical models";
  const text = `Is it Sisyphus? @“${title}” and @“Notes” answer`;
  assert.deepEqual(pageMentions(text).map((m) => [text.slice(m.start, m.end), m.title]),
    [[`@“${title}”`, title], ["@“Notes”", "Notes"]]);
  // The open page's PDF, a file picked from the computer and an attached
  // page's PDF went along, and a notes page without one: the attached
  // page is one chip, marked as having sent its PDF, not a file chip too.
  const chips = sentChips({
    pdfs: ["scan.pdf", "Velocity-selective resonances", title],
    contextPages: [{ id: "laser", title }, { id: "notes", title: "Notes" }],
  });
  assert.deepEqual(chips, [
    { kind: "file", name: "scan.pdf" }, { kind: "file", name: "Velocity-selective resonances" },
    { kind: "page", id: "laser", title, pdf: true }, { kind: "page", id: "notes", title: "Notes", pdf: false },
  ]);
  assert.deepEqual(sentChips({}), [], "a reply, or a message with nothing beside its text");
});
