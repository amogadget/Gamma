// The fetch wrapper's word on a refusal that locks the tab (shared/lib/utils.js):
// an answer refused because the account set its page to Reading
// (X-Gamma-Page-Reading), whatever its status, tells the window which page,
// so the page locks here too; one without the header tells nothing.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

// shared/lib/utils.js imports without extensions and reads `window` as it loads.
register("data:text/javascript," + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    try { return await next(specifier, context); } catch (err) {
      if (err?.code === "ERR_MODULE_NOT_FOUND" && /^\\.\\.?\\//.test(specifier) && !/\\.[a-z]+$/.test(specifier)) return next(specifier + ".js", context);
      throw err;
    }
  }`));
const heard = [];
let answer = null;
globalThis.window = globalThis;
globalThis.location = new URL("http://gamma.test/");
globalThis.dispatchEvent = (e) => { heard.push([e.type, e.detail]); return true; };
globalThis.fetch = async () => answer;
await import("../src/shared/lib/utils.js");

const refused = (status, headers = {}) => new Response(JSON.stringify({ detail: "You set this page to Reading.", error: "page_reading" }),
  { status, headers: { "Content-Type": "application/json", ...headers } });
const pageEvents = () => heard.filter(([type]) => type === "gamma:page-reading");

test("a change refused for a page set to Reading names the page to the window, a batch's 423 and a decision's 403 alike", async () => {
  answer = refused(423, { "X-Gamma-Page-Reading": "p1" });
  await window.fetch("/api/pages/p1/ops", { method: "POST" });
  answer = refused(403, { "X-Gamma-Page-Reading": "p2" });
  await window.fetch("/api/ai/changes/c1", { method: "POST" });
  answer = refused(423);
  await window.fetch("/api/blocks/b1", { method: "PUT" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(pageEvents(), [["gamma:page-reading", { pageId: "p1" }], ["gamma:page-reading", { pageId: "p2" }]],
    "no header: nothing");
});
