// The effort a translation request sends (chat/modelPrefs.js sentEffort,
// app/App.jsx): the level Settings › Language & translation shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { effortLevels, sentEffort } from "../src/chat/modelPrefs.js";

const GENERIC = { efforts: ["low", "medium", "high"] }; // what /api/ai/models names (aiInfo)

test("a model's levels are its own, else the generic ones where no source knows them", () => {
  assert.deepEqual(effortLevels({ efforts: ["minimal", "low"] }, GENERIC), ["minimal", "low"]);
  assert.deepEqual(effortLevels({ efforts: [] }, GENERIC), [], "a model that takes none");
  assert.deepEqual(effortLevels({ efforts: null }, GENERIC), GENERIC.efforts);
  assert.deepEqual(effortLevels({ efforts: null }, null), []);
});

test("a picked level goes as the nearest the model takes", () => {
  const info = { efforts: ["low", "medium", "high"] };
  assert.equal(sentEffort("xhigh", info, GENERIC), "high");
  assert.equal(sentEffort("medium", info, GENERIC), "medium");
  assert.equal(sentEffort("xhigh", { efforts: null }, { efforts: ["low", "medium", "high", "xhigh"] }), "xhigh",
    "the generic levels where the model's are unknown");
  assert.equal(sentEffort("high", { efforts: [] }, GENERIC), "", "none to a model that takes none");
});

test("Automatic sends none, and a pick goes as it is until the model's info is in", () => {
  assert.equal(sentEffort("", { efforts: ["low"] }, GENERIC), "");
  assert.equal(sentEffort(undefined, null, GENERIC), "");
  assert.equal(sentEffort("xhigh", null, GENERIC), "xhigh");
});
