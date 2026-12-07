// The page header's buttons (app/pageHeaderItems.js): the preference, the
// former Export button switch read while no layout is stored, and which
// buttons a page shows and which its ⋯ lists. The layout's own rules are
// tests/barLayout.test.mjs's.
import test from "node:test";
import assert from "node:assert/strict";
import { PREFS } from "../src/app/prefDefs.js";
import { PAGE_HEADER, PAGE_HEADER_UNSET, pageHeaderLayout, pageHeaderPlaces } from "../src/app/pageHeaderItems.js";

const ORDER = ["comment", "attach", "info", "export", "delete"];
const ALL = Object.fromEntries(ORDER.map((id) => [id, true]));

test("the preference starts unset and keeps a layout through its codec", () => {
  assert.deepEqual(PAGE_HEADER.DEFAULT.order, ORDER, "the header's order as it stood");
  assert.equal(PREFS.pageHeader.scope, "account");
  assert.equal(PREFS.pageHeader.default, PAGE_HEADER_UNSET);
  assert.deepEqual(PREFS.pageHeader.parse(PREFS.pageHeader.serialize(PAGE_HEADER_UNSET)), {}, "unset reads back unset");
  const value = PAGE_HEADER.setMode(PAGE_HEADER.move(undefined, "delete", 0), "info", "hidden");
  assert.deepEqual(PREFS.pageHeader.parse(PREFS.pageHeader.serialize(value)), value);
  assert.equal(PREFS.pageHeader.parse("[1]"), undefined);
});

test("while none is stored, an account that turned the Export button off starts with Export hidden; a stored layout wins", () => {
  assert.deepEqual(pageHeaderLayout(PAGE_HEADER_UNSET, true), PAGE_HEADER.DEFAULT);
  assert.equal(pageHeaderLayout(PAGE_HEADER_UNSET, false).modes.export, "hidden");
  assert.deepEqual(pageHeaderLayout(PAGE_HEADER_UNSET, false).order, ORDER, "the order untouched");
  assert.equal(pageHeaderLayout(PAGE_HEADER.DEFAULT, false).modes.export, "always", "once stored, the old switch is not read");
  assert.equal(pageHeaderLayout(undefined, false).modes.export, "hidden", "a profile that never had one");
});

test("while a tour runs or a hint is offered, a hidden button is back beside the title, where its steps point", () => {
  const layout = PAGE_HEADER.setMode(PAGE_HEADER.setMode(undefined, "attach", "hidden"), "info", "hidden");
  const all = { comment: true, attach: true, info: true, export: true, delete: true };
  assert.deepEqual(pageHeaderPlaces(layout, all).more, ["attach", "info"]);
  assert.deepEqual(pageHeaderPlaces(layout, all, { guide: true }).more, []);
  assert.deepEqual(pageHeaderPlaces(layout, all, { guide: true }).shown, ["comment", "attach", "info", "export", "delete"]);
});

test("a page shows its applicable buttons in the layout's order, and its ⋯ lists the hidden ones that apply", () => {
  const layout = PAGE_HEADER.setMode(PAGE_HEADER.setMode(PAGE_HEADER.move(undefined, "delete", 0), "comment", "hidden"), "info", "hidden");
  assert.deepEqual(pageHeaderPlaces(layout, ALL), { all: ["delete", "comment", "attach", "info", "export"], shown: ["delete", "attach", "export"], more: ["comment", "info"] });
  // a page whose comments are off and that is no paper: neither on the header nor in its ⋯
  const page = pageHeaderPlaces(layout, { ...ALL, comment: false, info: false });
  assert.deepEqual(page.more, [], "no ⋯ when nothing hidden applies");
  assert.deepEqual(page.shown, ["delete", "attach", "export"]);
});
