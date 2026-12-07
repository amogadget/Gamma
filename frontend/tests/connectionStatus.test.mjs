// What a Models connection card says (src/settings/connectionStatus.js,
// planWindows.js): one status from the last Test and the check when Gamma
// opened, the credential line, and a subscription's plan in a line.
import test from "node:test";
import assert from "node:assert/strict";
import { connectionState, credentialLine } from "../src/settings/connectionStatus.js";
import { planSummary, planWindows, resetWords } from "../src/settings/planWindows.js";
import { cardHint, cardTitle, planWords, serviceSections } from "../src/settings/aiServices.js";

test("one status: a Test speaks of either, the check at opening only of a failure, nothing checked says so", () => {
  assert.deepEqual(connectionState().kind, "unchecked");
  assert.equal(connectionState({ health: { ok: true } }).label, "Working", "a passed check at opening");
  assert.equal(connectionState({ test: { busy: true } }).live, true);
  const ok = connectionState({ test: { ok: true, model: "gpt-x", latency_ms: 420 } });
  assert.deepEqual([ok.kind, ok.tone, ok.label, ok.title], ["ok", "ok", "Working · 0.4 s", "Answered with gpt-x"]);
  const tools = connectionState({ test: { ok: true, model: "m", tools: { ok: false, reason: "no tool call" } } });
  assert.deepEqual([tools.kind, tools.tone, tools.label, tools.title], ["tools", "warn", "m can't use tools", "no tool call"]);
  assert.equal(connectionState({ test: { ok: true, model: "m", latency_ms: 900, tools: { ok: true } } }).label, "m uses tools · 0.9 s");
});

test("a failure reads as the chat's error card does, the provider's words in the title, and offers its own fix", () => {
  const key = connectionState({ test: { ok: false, kind: "auth", error: "upstream 401" }, name: "Work key" });
  assert.deepEqual([key.kind, key.label, key.title, key.fix], ["failed", "Work key rejected the API key", "upstream 401", "key"]);
  const signIn = connectionState({ health: { ok: false, kind: "auth", error: "expired" }, name: "ChatGPT", oauth: true });
  assert.equal(signIn.fix, "signin", "the check at opening's failure, a sign-in's fix");
  assert.equal(connectionState({ test: { ok: false, kind: "no_model", error: "x" }, name: "C" }).fix, "connection");
  assert.equal(connectionState({ test: { ok: false, kind: "rate", error: "x" }, name: "C" }).fix, "", "no fix of its own: none");
  // Where the fix opens the form: the models for no model picked, else the
  // credential step, which holds an endpoint's address too.
  const opens = (kind, oauth = false) => connectionState({ test: { ok: false, kind, error: "x" }, name: "C", oauth }).open;
  assert.deepEqual([opens("auth"), opens("auth", true), opens("no_model")], ["credential", "credential", ""]);
  assert.deepEqual([opens("unreachable"), opens("bad_endpoint")], ["credential", "credential"], "the address the failure names");
  assert.equal(opens("unreachable", true), "", "a sign-in has no address: no fix, nothing to open");
  assert.equal(connectionState({ test: { ok: false, error: "boom" } }).label, "boom", "no kind: the words as they came");
  assert.equal(connectionState({ test: { ok: true, model: "m" }, health: { ok: false, kind: "auth" } }).kind, "ok", "a newer Test wins");
});

test("the credential line: the key's hint or the sign-in, the protocol, the address", () => {
  assert.equal(credentialLine({ key_hint: "…abcd", protocol: "openai" }, { protocol: { label: "OpenAI" } }), "Key …abcd · OpenAI");
  assert.equal(credentialLine({ protocol: "openai", base_url: "http://lan:8000/v1" }, { protocol: { label: "OpenAI" } }),
    "No key · OpenAI · http://lan:8000/v1");
  assert.equal(credentialLine({ protocol: "openai", shared: true }, {}), "openai", "a shared key is never named");
  assert.equal(credentialLine({ protocol: "chatgpt", oauth_connected: true, account: "a@b.c" }, { oauth: true }),
    "Signed in as a@b.c · ChatGPT subscription");
  assert.equal(credentialLine({ protocol: "chatgpt" }, { oauth: true }), "Not signed in · ChatGPT subscription");
});

test("a plan's windows: what is left and when it resets, the card naming the tightest", () => {
  const now = new Date(2026, 10, 27, 9, 0); // Friday
  const at = (days, hours) => Math.floor(new Date(2026, 10, 27 + days, hours, 0).getTime() / 1000);
  const usage = { available: true, plan_type: "plus", windows: [
    { name: "5h", used_percent: 62, remaining_percent: 38, reset_at: at(0, 15) },
    { name: "Weekly", used_percent: 20, reset_at: at(3, 15) },
  ] };
  const [five, week] = planWindows(usage, now);
  assert.deepEqual([five.used, five.left, week.left], [62, 38, 80], "left from used when the plan says only that");
  assert.ok(five.text.startsWith("38% left · resets ") && !/Fri|Nov/.test(five.text), `today: the time alone (${five.text})`);
  assert.match(week.text, /^80% left · resets Mon/, "within the week: the weekday");
  assert.match(resetWords(new Date(2026, 11, 20, 8, 0), now), /Dec/, "further off: the date");
  assert.ok(planSummary(usage, now).startsWith("5h: 38% left"), planSummary(usage, now));
  assert.deepEqual(planWindows({ busy: true }), []);
  assert.equal(planSummary({ available: false, reason: "no" }), "");
  assert.equal(planWindows({ available: true, windows: [{ used_percent: 12.5 }] })[0].text, "87.5% left");
});

test("a service tile's hint says what tells it apart, never the billing its caption says", () => {
  const info = {
    protocols: [{ id: "openai", label: "OpenAI", auth: "key" }, { id: "x-key", label: "X", auth: "key" }],
    services: [
      { id: "qwen", label: "Qwen", group: "Qwen", plan: "API key", protocol: "openai", base_url: "https://q" },
      { id: "qwen-cn", label: "Qwen (China)", group: "Qwen", plan: "API key (China)", protocol: "openai", base_url: "https://q.cn" },
      { id: "qwen-coding", label: "Qwen Coding Plan", group: "Qwen", plan: "Coding plan subscription", billing: "subscription", protocol: "openai", base_url: "https://qc" },
      { id: "qwen-coding-cn", label: "Qwen Coding Plan (China)", group: "Qwen", plan: "Coding plan subscription (China)", billing: "subscription", protocol: "openai", base_url: "https://qc.cn" },
      { id: "kimi-code", label: "Kimi Code", group: "Kimi", plan: "Coding plan subscription", billing: "subscription", protocol: "openai", base_url: "https://k" },
      { id: "zen", label: "OpenCode Zen", group: "OpenCode", plan: "Pay as you go", protocol: "openai", base_url: "https://z" },
      { id: "ollama", label: "Ollama", group: "Ollama", plan: "On this computer or network", billing: "local", protocol: "openai", base_url: "http://o" },
    ],
  };
  const cards = Object.fromEntries(serviceSections(info).flatMap((s) => s.cards).map((card) => [card.label, card]));
  const hint = (label) => cardHint(cards[label]);
  assert.equal(hint("OpenAI API"), "GPT models", "a protocol's own words, without its group's billing");
  assert.equal(hint("X"), "", "a protocol without words of its own says nothing, not its billing");
  assert.equal(hint("Qwen"), "International · China", "a vendor's plans by what tells them apart");
  assert.equal(hint("Qwen Coding Plan"), "International · China", "under the subscription caption too");
  assert.equal(hint("Kimi Code"), "", "a plan that only says its group's billing says nothing");
  assert.equal(hint("Ollama"), "");
  assert.equal(hint("OpenCode Zen"), "Pay as you go", "a billing its group does not say is kept");
  assert.equal(hint("Custom endpoint"), "Any compatible address");
  assert.deepEqual(planWords(cards.Qwen), ["International", "China"], "the Plan choice says the same, plan by plan");
  assert.deepEqual(planWords(cards["Kimi Code"]), [""], "nothing to tell apart");
  assert.equal(cardTitle(cards.Qwen), "API key · API key (China)", "the full plans are the tile's title");
  assert.equal(cardTitle(cards["OpenAI API"]), "GPT models");
});
