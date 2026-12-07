import assert from "node:assert/strict";
import { test } from "node:test";
import react from "@vitejs/plugin-react";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";

// Real Models pane and provider editor, with a mocked server. No CLI, live
// account, or remote sign-in is used. Ignore the app's Vite API proxy.
test("Models gates Claude and uses the shared connection and model UI", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true });
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  const calls = [];
  const log = [];
  window.addEventListener("gamma-api-log", (event) => log.push(event.detail.message));
  const base = "/api/ai/claude-account/";
  const owner = { enabled: true, connected: false };
  let status = owner;
  const opus = { id: "claudeGA:opus", provider: "claudeGA", provider_name: "Claude Code",
    model: "opus", display_name: "Claude Opus 5.5", resolved_model: "claude-opus-5-5", service: "anthropic", billing: "subscription", images: true, native_pdf: true, tools: true };
  const authUrl = "https://claude.com/cai/oauth/authorize?state=state-fixture";
  const responses = {
    start: { state: "state-fixture", auth_url: authUrl },
    cancel: { cancelled: true }, complete: { connected: true },
    test: { ok: true }, disconnect: { connected: false },
  };
  let failComplete = true;
  const fetchMock = async (url, options = {}) => {
    assert.ok(url.startsWith(base));
    const action = url.slice(base.length);
    calls.push([action, options.method || "GET", options.body && JSON.parse(options.body)]);
    if (action === "complete" && failComplete) return Response.json({ detail: "echoed mock-code" }, { status: 400 });
    if (action === "complete" || action === "disconnect") status = { ...status, connected: responses[action].connected };
    return Response.json(action === "status" ? status : responses[action]);
  };
  window.fetch = fetchMock;
  const fetchBeforeTest = globalThis.fetch;
  globalThis.fetch = (...args) => window.fetch(...args);
  window.confirm = () => true;
  const server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false } });
  const root = createRoot(document.getElementById("root"));
  try {
    const { AiSettings } = await server.ssrLoadModule("/src/settings/SettingsAi.jsx");
    const { useProviderEditor } = await server.ssrLoadModule("/src/settings/providerEditor.js");
    const info = { can_edit: true, providers: [{ id: "claudeGA", protocol: "claude-account" }], services: [], protocols: [
      { id: "openai", label: "OpenAI", auth: "key" },
    ] };
    let refreshes = 0;
    function Models({ user }) {
      const editor = useProviderEditor({ info, setInfo: () => {}, base: "/api/ai/providers" });
      const [models, setModels] = React.useState([]);
      const roles = models.length ? { chat: { pick: "", model: opus.id, state: "follows" } } : {};
      return React.createElement(AiSettings, { value: { ...editor, claudeAccountUser: user,
        models: { aiInfo: { models, roles }, models, roles, favorites: models.map((m) => m.id), canWrite: true, toggleFavorite: () => {},
          refresh: () => { refreshes += 1; setModels(status.connected ? [opus] : []); } } } });
    }
    const button = (name) => [...document.querySelectorAll("button")]
      .find((el) => (el.getAttribute("aria-label") || el.textContent.trim()) === name);
    async function click(name) {
      const el = button(name);
      assert.ok(el, `Expected ${name} button`);
      await act(async () => el.click());
    }
    async function open(user) {
      await act(async () => root.render(React.createElement(Models, { key: user, user })));
    }

    await open("owner");
    assert.ok(button("OpenAI API"), "the first-run tiles still offer regular providers");
    assert.match(button("Claude Code").textContent, /Subscription sign-in/);
    assert.doesNotMatch(button("Claude Code").textContent, /text chat only/i);
    await click("Claude Code");
    assert.doesNotMatch(document.querySelector('[role="dialog"]').textContent, /plain-text chat only|no tools or attachments/i);
    assert.equal(document.querySelector('[role="dialog"][aria-label="Claude Code"] input'), null);
    await click("Start Claude sign-in");
    assert.equal(document.querySelector('[role="dialog"] a').href, authUrl);
    await click("Cancel sign-in");
    assert.deepEqual(calls.at(-1), ["cancel", "POST", { state: "state-fixture" }]);
    await click("Start Claude sign-in");
    async function enterCode() {
      const input = document.querySelector('[role="dialog"] input[type="password"]');
      assert.equal(input.labels[0].textContent.startsWith("Claude authorization code"), true);
      await act(async () => {
        input.value = " mock-code ";
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      await click("Connect");
      assert.equal(input.value, "");
    }
    await enterCode();
    assert.ok(log.some((message) => message.includes("/complete → 400")));
    assert.equal(log.some((message) => message.includes("mock-code")), false);
    assert.doesNotMatch(document.querySelector('[role="dialog"]').textContent, /mock-code/);
    failComplete = false;
    await click("Start Claude sign-in");
    await enterCode();
    assert.deepEqual(calls.at(-1), ["complete", "POST", { state: "state-fixture", code: "mock-code" }]);
    assert.ok(button("Manage Claude Code"));
    const connection = button("Manage Claude Code").closest(".aiConnCard");
    assert.doesNotMatch(connection.textContent, /text chat only|Claude Code default/i);
    const modelTag = connection.querySelector(".aiConnModel");
    assert.equal(modelTag.textContent, opus.display_name);
    assert.equal(modelTag.querySelector('[data-fact="vision"]')?.getAttribute("aria-label"), "Sees pictures");
    assert.equal(modelTag.querySelector('[data-fact="tools"]'), null);
    assert.match(document.querySelector('[role="list"][aria-label="Chat models"]').textContent, /Claude Opus 5\.5default/);
    await click("Close");
    // jsdom has no layout/scrolling, and React was imported before the DOM.
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.HTMLElement.prototype.attachEvent = () => {};
    window.HTMLElement.prototype.detachEvent = () => {};
    await click("Chat models");
    assert.deepEqual([...document.querySelectorAll(".modelMenuName")].map((el) => el.textContent), [opus.display_name]);
    assert.equal(document.querySelector('.modelMenu [role="option"]').getAttribute("aria-disabled"), "true", "the default stays in the chat list");
    await act(async () => document.querySelector('.modelMenu input').dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await click("Add connection");
    assert.ok(document.querySelector('[role="dialog"][aria-label="Connect an AI service"]'));
    await click("Claude Code");
    await click("Back");
    assert.ok(document.querySelector('[role="dialog"][aria-label="Connect an AI service"]'));
    await click("Cancel");
    await click("Manage Claude Code");
    await click("Test");
    assert.deepEqual(calls.at(-1), ["test", "POST", {}]);
    assert.match(document.querySelector('[role="dialog"]').textContent, /does not check model capabilities, your subscription plan, or its limits/);
    await click("Disconnect");
    assert.deepEqual(calls.at(-1), ["disconnect", "POST", {}]);
    assert.equal(refreshes, 2);
    assert.equal(button("Manage Claude Code"), undefined);

    status = { enabled: false, connected: true };
    await open("other-user");
    assert.deepEqual(calls.at(-1), ["status", "GET", undefined]);
    assert.equal(button("Claude Code"), undefined);
    assert.equal(button("Manage Claude Code"), undefined);
    status = { enabled: false, connected: false };
    await open("owner");
    assert.equal(button("Claude Code"), undefined);
    const count = calls.length;
    await open("");
    assert.equal(button("Claude Code"), undefined);
    assert.equal(calls.length, count);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.window.close();
    globalThis.fetch = fetchBeforeTest;
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.CustomEvent;
    delete globalThis.getComputedStyle;
    delete globalThis.ResizeObserver;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
