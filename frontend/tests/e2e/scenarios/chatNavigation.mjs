import { readFile } from "node:fs/promises";
import http from "node:http";
import { Account, FAKE_AI_MODELS, aiModelsAnswer, arrived, fakeAiModels, guideProgress, live, wanted } from "../harness.mjs";
import { TOURS } from "../../../src/guide/tours/index.js";

// The chat's place as its reader sees it, put in the page (so a frame's
// callback can read it too): window.chatPlace() is the row at the top of
// the view (its data-msg-idx), how far into it the view starts, and whether
// it is drawn (a row far from the view stands empty: ChatTranscript);
// window.chatSettled() is whether every row within a view of it is drawn.
export const chatProbes = (page) => page.evaluate(() => {
  const box = () => document.querySelector(".chatMessages");
  window.chatPlace = () => {
    const top = box().getBoundingClientRect().top;
    const at = [...box().querySelectorAll(".chatBubbleRow")].find((r) => r.getBoundingClientRect().bottom > top);
    return { idx: at.dataset.msgIdx, offset: top - at.getBoundingClientRect().top, drawn: at.childElementCount > 0 };
  };
  window.chatSettled = () => {
    const view = box().getBoundingClientRect();
    return [...box().querySelectorAll(".chatBubbleRow")].every((r) => {
      const at = r.getBoundingClientRect();
      return at.bottom < view.top - view.height || at.top > view.bottom + view.height || r.childElementCount > 0;
    });
  };
});

export async function chatNavigationScenarios(env) {
  const { server, browser, alice, bob, makePdf, step, until, assert, assertEq, assertNoProblems, openPage, flags } = env;
  if (!wanted("chat navigation")) return;
  const target = await alice.api("/api/pages", { method: "POST", body: { title: "Linked paper" } });
  const upload = await alice.upload("/api/uploads", makePdf([["Chat navigation paper"]]), "chat-navigation.pdf", "application/pdf");
  const pdf = await alice.api(`/api/blocks/by-doc/${upload.doc_id}`, { method: "POST", body: {
    default_title: "Chat navigation paper", source_url: upload.source_url,
  } });

  for (const source of [{ name: "library", key: "home" }, { name: "PDF", key: pdf.id }]) {
    for (const finishAway of [false, true]) {
      await step(`chat navigation: ${source.name} reply survives returning ${finishAway ? "after" : "before"} completion`, async () => {
        await alice.api(`/api/chats/${source.key}`, { method: "PUT", body: { messages: [] } });
        const ctx = await alice.context(browser);
        await fakeAiModels(ctx);
        await ctx.addInitScript(() => {
          localStorage.setItem("gamma-ai-login-check", "off");
          const fetch = window.fetch.bind(window);
          window.fetch = (input, init) => {
            if (String(input).endsWith("/api/ai/chat")) {
              return Promise.resolve(new Response(new ReadableStream({
                start(controller) {
                  window.chatStream = {
                    push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                    finish: () => controller.close(),
                  };
                  init.signal.addEventListener("abort", () => controller.error(new DOMException("Stopped", "AbortError")));
                },
              }), { headers: { "Content-Type": "application/x-ndjson" } }));
            }
            return fetch(input, init);
          };
        });
        const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}${source.key === "home" ? "" : `&page=${source.key}`}`);
        try {
          const input = page.getByRole("combobox", { name: "Message AI" });
          await input.waitFor();
          await page.waitForLoadState("networkidle");
          await input.fill("Find a related paper");
          await input.press("Enter");
          await page.waitForFunction(() => !!window.chatStream);
          await page.evaluate((id) => window.chatStream.push({ delta: `Read [Linked paper](/?page=${id}).` }), target.id);
          const reply = page.locator(".chatBubble.ai");
          await page.locator(".chatPanel").getByRole("link", { name: "Linked paper" }).click();
          await until(() => new URL(page.url()).searchParams.get("block") === target.id);
          assertEq(await reply.count(), 0, "the other page does not display the source reply");
          await page.evaluate(() => window.chatStream.push({ delta: " This text arrived while away." }));
          // The provider's token report (one {"usage"} line per turn) sums onto the reply
          // and shows under it once the stream ends: "↑ 1.2k ↓ 34 · 50% cached".
          await page.evaluate(() => window.chatStream.push({ usage: { input: 1000, output: 30, cache_read: 600, cache_write: 0 } }));
          await page.evaluate(() => window.chatStream.push({ usage: { input: 200, output: 4, cache_read: 0, cache_write: 0 } }));
          if (finishAway) await page.evaluate(() => window.chatStream.finish());
          await page.getByRole("button", { name: "Back", exact: true }).click();
          await until(async () => (await page.locator(".chatPanel").innerText()).includes("This text arrived while away."));
          if (!finishAway) {
            await page.getByRole("button", { name: "Stop generating", exact: true }).waitFor();
            await page.getByRole("button", { name: "Close Chat", exact: true }).click();
            await until(async () => !(await page.locator(".chatPanel").count()));
            await page.evaluate(() => window.chatStream.push({ delta: " Continued with the panel closed." }));
            await page.getByRole("button", { name: "View", exact: true }).click();
            await page.locator(".menuPopover").getByRole("menuitemcheckbox", { name: "AI Chat" }).click();
            await page.getByRole("button", { name: "View", exact: true }).click();
            await until(async () => (await page.locator(".chatPanel").innerText()).includes("Continued with the panel closed."));
            await page.getByRole("button", { name: "Stop generating", exact: true }).waitFor();
            // Text after the last report counts as a "~" estimate in the Responding pill.
            const live = page.locator(".chatSteps .chatMsgUsage");
            await live.waitFor();
            assert((await live.innerText()).includes("~"), "the streaming round shows an estimate");
            assert((await live.innerText()).includes("1.2k"), "reported rounds stay exact while streaming");
            await page.evaluate(() => { window.chatStream.push({ delta: " Finished after returning." }); window.chatStream.finish(); });
          }
          await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()));
          let saved;
          await until(async () => {
            saved = await alice.api(`/api/chats/${source.key}`);
            return saved.messages?.at(-1)?.text?.includes("This text arrived while away.") && !saved.messages.at(-1).partial;
          });
          assertEq(saved.messages.length, 2);
          assertEq(saved.messages.at(-1).usage.input, 1200, "the reply keeps the summed token report");
          assertEq(saved.messages.at(-1).context_tokens, 204, "the context ring's figure is the last round alone");
          const usageLine = page.locator(".chatBubbleRow.ai .chatMsgUsage");
          await usageLine.waitFor();
          assert((await usageLine.innerText()).replace(/\s+/g, " ").includes("1.2k"), "input tokens shown under the reply");
          assert((await usageLine.innerText()).includes("50% cached"), "cached share shown under the reply");
          assertEq((await alice.api(`/api/chats/${target.id}`)).messages.length, 0);
          await page.getByRole("button", { name: "New chat", exact: true }).click();
          await until(async () => !(await reply.count()));
          await page.getByRole("button", { name: "Chat history", exact: true }).click();
          await page.locator(".chatHistRow:not(.active)").filter({ hasText: "Find a related paper" }).first().click();
          await until(async () => (await page.locator(".chatPanel").innerText()).includes("This text arrived while away."));
          await page.reload();
          await until(async () => (await page.locator(".chatPanel").innerText()).includes("This text arrived while away."));
          assertNoProblems(page);
          assert(finishAway || saved.messages.at(-1).text.includes("Finished after returning."));
        } finally { await ctx.close(); }
      });
    }
  }

  await step("chat navigation: a draft typed while the stored conversation loads stays", async () => {
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await ctx.route("**/api/chats/home", async (route) => { await held; await route.continue(); });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await input.fill("Typed before the load");
      const loaded = page.waitForResponse((res) => res.url().endsWith("/api/chats/home"));
      release();
      await loaded;
      await page.waitForLoadState("networkidle");
      assertEq(await input.inputValue(), "Typed before the load");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: the header exports the context the model is sent", async () => {
    await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [
      { role: "user", text: "What is this paper about?" },
      { role: "ai", text: "It is about chat navigation." },
    ] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${pdf.id}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await until(async () => (await page.locator(".chatPanel").innerText()).includes("It is about chat navigation."));
      await input.fill("A draft question");
      const downloadEvent = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export chat", exact: true }).click();
      await page.getByRole("menuitem", { name: "Export context", exact: true }).click();
      const download = await downloadEvent;
      assert(download.suggestedFilename().endsWith(" - context.md"), download.suggestedFilename());
      const text = await readFile(await download.path(), "utf8");
      assert(text.includes("## System prompt"), "the system prompt is in the export");
      assert(text.includes(`Gamma page ID: ${pdf.id}`), "the page's context is in the export");
      assert(text.includes("User question: What is this paper about?"), "the context rides on the oldest question");
      assert(text.trimEnd().endsWith("A draft question\n```"), "the draft is the last turn");
      assertEq(await input.inputValue(), "A draft question", "exporting keeps the draft");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [] } });
    }
  });

  await step("chat navigation: a reply's Report sends its text and model to the server without leaving the chat", async () => {
    await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [
      { role: "user", text: "Say something about this paper" },
      { role: "ai", text: "An answer someone finds offensive.", model: "fake-model" },
    ] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${pdf.id}`);
    try {
      await until(async () => (await page.locator(".chatPanel").innerText()).includes("An answer someone finds offensive."),
        { what: "the reply shows" });
      assertEq(await page.locator(".chatMsgReport").count(), 1, "Report on the reply, none on the question");
      // the actions show while the pointer is over the reply
      await page.locator(".chatBubbleRow", { hasText: "An answer someone finds offensive." }).hover();
      await page.getByRole("button", { name: "Report this reply", exact: true }).click();
      const dialog = page.locator(".reportModal.reportContent");
      await dialog.waitFor();
      const quote = await dialog.locator(".reportQuote").textContent();
      assert(quote.includes("An answer someone finds offensive.") && quote.includes("Written by fake-model"), quote);
      await dialog.getByLabel("Harmful or dangerous").check();
      const posted = page.waitForRequest((r) => r.url().endsWith("/api/reports") && r.method() === "POST");
      await dialog.getByRole("button", { name: "Send report", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "Report sent." }).waitFor();
      await dialog.waitFor({ state: "detached" });
      const body = (await posted).postDataJSON();
      assertEq(`${body.kind} ${body.reason} ${body.model}`, "ai harmful fake-model", "what the report says");
      assertEq(body.content, "An answer someone finds offensive.", "the reply's text");
      assert(await page.locator(".chatPanel").isVisible(), "the chat is still there");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [] } });
    }
  });

  await step("chat navigation: Alt over New chat arms Discard, Alt+click discards the conversation; a plain click keeps it in History", async () => {
    const own = await alice.api("/api/pages", { method: "POST", body: { title: "Discarded chat" } });
    const historyCount = async () => (await alice.api(`/api/chat-history?bucket=${own.id}`)).sessions.length;
    const seed = (text) => alice.api(`/api/chats/${own.id}`, { method: "PUT", body: { messages: [
      { role: "user", text }, { role: "ai", text: `${text}: answered.` },
    ] } });
    await seed("Throw this one away");
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${own.id}`);
    try {
      const panel = page.locator(".chatPanel");
      const newChat = page.getByRole("button", { name: "New chat", exact: true });
      const discard = page.getByRole("button", { name: "Discard chat", exact: true });
      await until(async () => (await panel.innerText()).includes("Throw this one away: answered."));
      // Alt over the button shows the discard before the click (its name and
      // the danger tint); releasing Alt or leaving puts New chat back.
      await newChat.hover();
      await page.keyboard.down("Alt");
      await discard.waitFor();
      assert(await discard.evaluate((el) => el.classList.contains("danger")), "the armed button is red");
      await page.keyboard.up("Alt");
      await newChat.waitFor();
      await page.keyboard.down("Alt");
      await discard.waitFor();
      await panel.locator(".chatMessages").hover();
      await newChat.waitFor();
      await page.keyboard.up("Alt");
      await newChat.click({ modifiers: ["Alt"] });
      await until(async () => !(await panel.innerText()).includes("Throw this one away"), { what: "Alt+click empties the chat" });
      assertEq((await alice.api(`/api/chats/${own.id}`)).messages.length, 0, "the active conversation is cleared");
      assertEq(await historyCount(), 0, "nothing reaches History");
      await newChat.hover();
      await page.keyboard.down("Alt");
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      assertEq(await discard.count(), 0, "an empty chat has nothing to discard");
      await page.keyboard.up("Alt");
      await seed("Keep this one");
      await page.reload();
      await until(async () => (await panel.innerText()).includes("Keep this one: answered."));
      await newChat.click();
      await until(async () => (await historyCount()) === 1, { what: "a plain click archives" });
      // The archived conversation exports from its History row's menu.
      await page.getByRole("button", { name: "Chat history", exact: true }).click();
      await page.locator(".chatHistRow", { hasText: "Keep this one" }).click({ button: "right" });
      const downloadEvent = page.waitForEvent("download");
      await page.getByRole("menuitem", { name: "Export", exact: true }).click();
      const download = await downloadEvent;
      assertEq(download.suggestedFilename(), "Keep this one.md", "no pictures: the bare transcript");
      const text = await readFile(await download.path(), "utf8");
      assert(text.startsWith("# Keep this one\n") && text.includes("## AI\n\nKeep this one: answered."), text);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: two papers answer at once, each with its own Stop", async () => {
    await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [] } });
    await alice.api(`/api/chats/${target.id}`, { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatStreams = []; // one fake stream per /api/ai/chat call, in send order
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStreams.push({
                pageId: JSON.parse(init.body).page_id,
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              });
              init.signal.addEventListener("abort", () => controller.error(new DOMException("Stopped", "AbortError")));
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${pdf.id}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      const stop = page.getByRole("button", { name: "Stop generating", exact: true });
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await input.fill("Summarize the first paper");
      await input.press("Enter");
      await page.waitForFunction(() => window.chatStreams.length === 1);
      await page.evaluate((id) => window.chatStreams[0].push({ delta: `First paper: see [Linked paper](/?page=${id}), ` }), target.id);
      await stop.waitFor();
      // Walk to the other page while the first reply streams: its composer is
      // free — the first paper's Stop is not this conversation's.
      await page.locator(".chatPanel").getByRole("link", { name: "Linked paper" }).click();
      await until(() => new URL(page.url()).searchParams.get("block") === target.id);
      await input.waitFor();
      assertEq(await stop.count(), 0, "the other page's composer is not blocked by the first reply");
      await input.fill("Summarize the second paper");
      await input.press("Enter");
      await page.waitForFunction(() => window.chatStreams.length === 2);
      assertEq((await page.evaluate(() => window.chatStreams.map((s) => s.pageId))).join(), `${pdf.id},${target.id}`);
      await page.evaluate(() => { window.chatStreams[0].push({ delta: "still going." }); window.chatStreams[1].push({ delta: "Second paper: " }); });
      await until(async () => (await page.locator(".chatPanel").innerText()).includes("Second paper:"));
      assert(!(await page.locator(".chatPanel").innerText()).includes("First paper"), "the first reply stays in its own conversation");
      // Stop here aborts only the second paper's reply.
      await stop.click();
      await until(async () => !(await stop.count()));
      await page.evaluate(() => { window.chatStreams[0].push({ delta: " Done." }); window.chatStreams[0].finish(); });
      let first, second;
      await until(async () => {
        first = await alice.api(`/api/chats/${pdf.id}`);
        second = await alice.api(`/api/chats/${target.id}`);
        return first.messages?.at(-1)?.text?.includes("Done.") && !first.messages.at(-1).partial
          && second.messages?.at(-1)?.text?.includes("(stopped)") && !second.messages.at(-1).partial;
      });
      assert(first.messages.at(-1).text.endsWith(", still going. Done."), "the first reply streamed to its end");
      assertEq(second.messages.at(-1).text, "Second paper: \n\n*(stopped)*");
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await until(async () => (await page.locator(".chatPanel").innerText()).includes("still going. Done."));
      assertEq(await stop.count(), 0);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: with the follow-up preference on Queue, a message sent while the reply runs waits in the queue; Steer hands it to the reply where it lands, the next goes when the reply ends, Stop pauses the queue until Send, and a dictation queues as a typed message does", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    // The account's follow-up preference on Queue, as Settings → AI → Chat saves it.
    await alice.api("/api/prefs/profile", { method: "PATCH", body: { set: { chatFollowUpMode: "queue" } } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx, { ...FAKE_AI_MODELS, transcribe: true });
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      // A microphone that hears a tone, as recording.mjs fakes one.
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
        const tone = new AudioContext();
        const osc = tone.createOscillator();
        const out = tone.createMediaStreamDestination();
        osc.connect(out);
        osc.start();
        return out.stream;
      } } });
      window.chatStreams = []; // one fake stream per /api/ai/chat call, with what it asked
      window.steers = [];      // what each POST /api/ai/chat/steer/{reply} carried
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/ai/chat")) {
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStreams.push({
                body: JSON.parse(init.body),
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              });
              init.signal.addEventListener("abort", () => controller.error(new DOMException("Stopped", "AbortError")));
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        if (url.endsWith("/api/ai/transcribe")) {
          return Promise.resolve(new Response(JSON.stringify({ text: "Dictated follow-up" }), { headers: { "Content-Type": "application/json" } }));
        }
        if (url.includes("/api/ai/chat/steer/")) {
          window.steers.push({ reply: url.split("/").pop(), ...JSON.parse(init.body) });
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      const rows = page.locator(".chatQueueRow");
      const push = (event) => page.evaluate((e) => window.chatStreams.at(-1).push(e), event);
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await input.fill("Summarize my library");
      await input.press("Enter");
      await page.waitForFunction(() => window.chatStreams.length === 1);
      await push({ steer: "reply-1" });
      await push({ step: { id: "t1", tool: "list_pages", args: {} } });
      // Enter while it runs queues, in order, and clears the box.
      await input.fill("Then group them by year");
      await input.press("Enter");
      await input.fill("Flag error correction");
      await input.press("Enter");
      await until(async () => (await rows.allInnerTexts()).length === 2);
      assertEq(await input.inputValue(), "", "a queued message leaves the box");
      assert((await rows.nth(0).innerText()).includes("Then group them by year"), "the queue keeps the order sent");
      // Steer the second: it goes to the reply under way, first in line until the reply takes it.
      await rows.nth(1).getByRole("button", { name: "Steer" }).click();
      await page.waitForFunction(() => window.steers.length === 1);
      const steer = await page.evaluate(() => window.steers[0]);
      assertEq(`${steer.reply} ${steer.text}`, "reply-1 Flag error correction");
      await until(async () => (await rows.nth(0).innerText()).includes("Steering"));
      await push({ action: { kind: "list", summary: "Listed 3 pages", tool: "list_pages", args: {}, result: "ok" } });
      await push({ steered: { ids: [steer.id] } });
      await push({ delta: "Flagged." });
      // It lands in the transcript where the reply took it in.
      const transcript = page.locator(".chatPanel .chatBubble");
      await until(async () => (await transcript.allInnerTexts()).some((text) => text.includes("Flagged.")));
      const order = (await transcript.allInnerTexts()).map((text) => text.trim());
      const at = (word) => order.findIndex((text) => text.includes(word));
      assert(at("Summarize my library") < at("Flag error correction") && at("Flag error correction") < at("Flagged."),
        `the steered message sits inside the reply: ${JSON.stringify(order)}`);
      assert(order[at("Flag error correction")].includes("Steered"), "the steered message says so");
      assertEq(await rows.count(), 1, "the steered message left the queue");
      // The reply ends on its own: the next queued message goes, after the whole conversation.
      await page.evaluate(() => window.chatStreams[0].finish());
      await page.waitForFunction(() => window.chatStreams.length === 2);
      const second = await page.evaluate(() => window.chatStreams[1].body);
      assertEq(second.prompt, "Then group them by year");
      assertEq(second.history.map((h) => `${h.role}:${h.text}`).join(" | "),
        "user:Summarize my library | ai: | user:Flag error correction | ai:Flagged.");
      // Stop pauses the queue: nothing goes until the row's Send.
      await push({ delta: "By year: 2019" });
      await input.fill("One more thing");
      await input.press("Enter");
      await page.getByRole("button", { name: "Stop generating", exact: true }).click();
      await page.locator(".chatQueueNote").waitFor();
      await rows.first().getByRole("button", { name: "Send" }).waitFor();
      assertEq(await page.evaluate(() => window.chatStreams.length), 2, "a stopped reply's queue waits");
      await rows.first().getByRole("button", { name: "Send" }).click();
      await page.waitForFunction(() => window.chatStreams.length === 3);
      assertEq(await page.evaluate(() => window.chatStreams[2].body.prompt), "One more thing");
      await push({ delta: "Sure." });
      // The mic stays while the reply runs, and its ↑ (stop and send) queues the transcript.
      await page.getByRole("button", { name: "Start dictation", exact: true }).click();
      await page.getByRole("button", { name: "Stop, transcribe and send", exact: true }).click();
      await until(async () => (await rows.allInnerTexts()).some((text) => text.includes("Dictated follow-up")),
        { what: "the transcript waits in the queue" });
      assertEq(await page.evaluate(() => window.chatStreams.length), 3, "the transcript waits for the reply");
      await page.evaluate(() => window.chatStreams[2].finish());
      await page.waitForFunction(() => window.chatStreams.length === 4);
      assertEq(await page.evaluate(() => window.chatStreams[3].body.prompt), "Dictated follow-up");
      await push({ delta: "Noted." });
      await page.evaluate(() => window.chatStreams[3].finish());
      await until(async () => !(await rows.count()));
      // Stored as it reads: the steered message a user turn of its own between the reply's two parts.
      let stored;
      await until(async () => {
        stored = (await alice.api("/api/chats/home")).messages || [];
        return stored.at(-1)?.text === "Noted." && !stored.at(-1).partial;
      });
      assertEq(stored.map((m) => `${m.role}${m.steered ? "*" : ""}`).join(" "), "user ai user* ai user ai user ai user ai");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PATCH", body: { set: { chatFollowUpMode: null } } }).catch(() => {});
    }
  });

  await step("chat navigation: by default, as Codex's, Enter while the reply runs steers it and Ctrl+Enter queues", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatStreams = [];
      window.steers = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/ai/chat")) {
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStreams.push({
                body: JSON.parse(init.body),
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              });
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        if (url.includes("/api/ai/chat/steer/")) {
          window.steers.push({ reply: url.split("/").pop(), ...JSON.parse(init.body) });
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      const rows = page.locator(".chatQueueRow");
      const push = (event) => page.evaluate((e) => window.chatStreams.at(-1).push(e), event);
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await input.fill("Summarize my library");
      await input.press("Enter");
      await page.waitForFunction(() => window.chatStreams.length === 1);
      await push({ steer: "reply-1" });
      await push({ step: { id: "t1", tool: "list_pages", args: {} } });
      assertEq(await input.getAttribute("placeholder"), "Steer the reply…", "the box says what Enter does");
      // Enter steers the message into the reply under way.
      await input.fill("Group them by year");
      await input.press("Enter");
      await page.waitForFunction(() => window.steers.length === 1);
      const steer = await page.evaluate(() => window.steers[0]);
      assertEq(`${steer.reply} ${steer.text}`, "reply-1 Group them by year");
      // Ctrl/⌘+Enter queues it for when the reply ends.
      await input.fill("Flag error correction");
      await input.press("ControlOrMeta+Enter");
      await until(async () => (await rows.allInnerTexts()).some((text) => text.includes("Flag error correction")),
        { what: "the message waits in the queue" });
      assertEq(await page.evaluate(() => window.steers.length), 1, "the other way queues, it does not steer");
      await push({ steered: { ids: [steer.id] } });
      await push({ delta: "Grouped." });
      await page.evaluate(() => window.chatStreams[0].finish());
      await page.waitForFunction(() => window.chatStreams.length === 2);
      assertEq(await page.evaluate(() => window.chatStreams[1].body.prompt), "Flag error correction", "the queued one goes when the reply ends");
      await push({ delta: "Flagged." });
      await page.evaluate(() => window.chatStreams[1].finish());
      await until(async () => !(await rows.count()));
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: text selected in a reply is quoted into the next message by Ask about this; the popup's buttons and the right-click menu copy it and make a note of it, as it reads or structured by AI, on the page or as a page of its own", async () => {
    const notesPage = await alice.api("/api/pages", { method: "POST", body: { title: "Selection notes" } });
    const reply = "**Dephasing** dominates the noise model here.\n\n- the first point\n- the second point";
    const stored = [{ id: "u1", role: "user", text: "Explain the noise" }, { id: "a1", role: "ai", text: reply }];
    for (const key of [notesPage.id, "home"]) await alice.api(`/api/chats/${key}`, { method: "PUT", body: { messages: stored } });
    const ctx = await alice.context(browser, { permissions: ["clipboard-read", "clipboard-write"] });
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatStreams = []; // the streamed replies, with what each asked
      window.plainAsks = [];   // the plain requests (Structured by AI's)
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          const body = JSON.parse(init.body);
          if (!body.stream) {
            window.plainAsks.push(body);
            const response = "```markdown\n# Dephasing\n\n- It dominates the noise.\n```";
            return Promise.resolve(new Response(JSON.stringify({ response }), { headers: { "Content-Type": "application/json" } }));
          }
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStreams.push({ body, push: (e) => controller.enqueue(new TextEncoder().encode(JSON.stringify(e) + "\n")),
                finish: () => controller.close() });
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${notesPage.id}`);
    // A mouse's selection of a reply's paragraph or list item; its popup
    // opens once the hand moves on from the release.
    const select = async (locator) => {
      await locator.click({ clickCount: 3 });
      const box = await locator.boundingBox();
      await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height + 12);
    };
    const rightClick = async (locator) => {
      const box = await locator.boundingBox();
      await page.mouse.click(box.x + 8, box.y + box.height / 2, { button: "right" });
      await page.locator(".chatSelMenu").waitFor();
    };
    const notesText = async (id) => {
      const flat = (b) => [b.content || "", ...(b.children || []).flatMap(flat)];
      return flat((await alice.api(`/api/blocks/${id}/subtree`)).block).join("\n");
    };
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      const answer = page.locator(".chatBubble.ai").first();
      const first = answer.locator("p").first();
      await first.waitFor();
      // Ask about this quotes the paragraph, as its Markdown, ahead of the question.
      await select(first);
      await page.locator(".chatSelTip").getByRole("button", { name: "Ask about this" }).click();
      const chip = page.locator(".chatSelChip.isQuote");
      await until(async () => (await chip.innerText()).includes("Dephasing dominates"), { what: "the quote's chip" });
      await input.fill("Why does it dominate?");
      await input.press("Enter");
      await page.waitForFunction(() => window.chatStreams.length === 1);
      assertEq(await page.evaluate(() => window.chatStreams[0].body.prompt),
        "> **Dephasing** dominates the noise model here.\n\nWhy does it dominate?", "the quote goes ahead of the question");
      assertEq(await chip.count(), 0, "a sent quote leaves the composer");
      await page.evaluate(() => { window.chatStreams[0].push({ delta: "Because it is slow." }); window.chatStreams[0].finish(); });
      const sent = page.locator(".chatBubble.user").nth(1);
      await until(async () => (await sent.locator(".chatUserQuote").count()) === 1, { what: "the sent message draws its quote" });
      assert((await sent.locator(".chatUserText").innerText()).includes("Why does it dominate?"), "the question reads apart from its quote");
      // Every action is a button of the popup, no ⋯; its Copy puts the
      // Markdown on the clipboard.
      const item = answer.locator("li").first();
      await select(item);
      const tip = page.locator(".chatSelTip");
      await tip.getByRole("button", { name: "Copy", exact: true }).waitFor();
      assertEq(await tip.getByRole("button", { name: "Structured note", exact: true }).count(), 1, "the popup offers the structured note");
      assertEq(await tip.getByRole("button", { name: "Selection actions" }).count(), 0, "the popup has no ⋯");
      await tip.getByRole("button", { name: "Copy", exact: true }).click();
      await until(async () => (await page.evaluate(() => navigator.clipboard.readText())) === "the first point", { what: "the selection copied" });
      // The popup's Create note: a block at the end of the page's notes, as it reads.
      await select(item);
      await tip.getByRole("button", { name: "Create note", exact: true }).click();
      await until(async () => (await notesText(notesPage.id)).includes("the first point"), { what: "the note saved on the page" });
      // The right-click menu's Create note ▸ Structured by AI: a plain
      // request of its own, its answer the note.
      await select(first);
      await rightClick(first);
      await page.locator(".chatSelMenu").getByRole("menuitem", { name: "Create note" }).hover();
      await page.locator(".chatSelMenu").getByRole("menuitem", { name: "Structured by AI" }).click();
      await until(async () => (await notesText(notesPage.id)).includes("It dominates the noise."), { what: "the structured note saved" });
      const ask = await page.evaluate(() => window.plainAsks[0]);
      assert(ask.prompt.includes("<text>\n**Dephasing** dominates the noise model here.\n</text>") && !ask.history?.length && !ask.page_id,
        `the structuring request carries the passage alone: ${JSON.stringify(ask)}`);
      assertEq(await page.evaluate(() => window.chatStreams.length), 1, "the conversation took no turn for it");
      // In the library's chat a note is a page of its own, named by its first line.
      await page.goto(`${server.base}/?ws=${alice.ws}`);
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      const home = page.locator(".chatBubble.ai").first().locator("li").last();
      await home.waitFor();
      await select(home);
      await rightClick(home);
      await page.locator(".chatSelMenu").getByRole("menuitem", { name: "Create note" }).hover();
      await page.locator(".chatSelMenu").getByRole("menuitem", { name: "As it is" }).click();
      let made;
      await until(async () => {
        made = (await alice.api("/api/blocks/root/children")).children.find((p) => p.content === "the second point");
        return !!made;
      }, { what: "the note's page in the library" });
      assert((await notesText(made.id)).includes("the second point"), "the page holds the note");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: two tabs asking in one conversation keep each other's messages", async () => {
    await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [] } });
    const tabs = [];
    try {
      for (let i = 0; i < 2; i++) {
        const ctx = await alice.context(browser);
        await fakeAiModels(ctx);
        await ctx.addInitScript(() => {
          localStorage.setItem("gamma-ai-login-check", "off");
          const fetch = window.fetch.bind(window);
          window.fetch = (input, init) => {
            if (String(input).endsWith("/api/ai/chat")) {
              return Promise.resolve(new Response(new ReadableStream({
                start(controller) {
                  window.chatStream = {
                    push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                    finish: () => controller.close(),
                  };
                },
              }), { headers: { "Content-Type": "application/x-ndjson" } }));
            }
            return fetch(input, init);
          };
        });
        tabs.push({ ctx, page: await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${pdf.id}`) });
      }
      for (const { page } of tabs) {
        await page.getByRole("combobox", { name: "Message AI" }).waitFor();
        await page.waitForLoadState("networkidle");
      }
      // Both tabs show the empty conversation; A asks and its answer is
      // saved, then B — still on its empty copy — asks too.
      const ask = async ({ page }, question, answer) => {
        const input = page.getByRole("combobox", { name: "Message AI" });
        await input.fill(question);
        await input.press("Enter");
        await page.waitForFunction(() => !!window.chatStream);
        await page.evaluate((text) => { window.chatStream.push({ delta: text }); window.chatStream.finish(); }, answer);
      };
      const stored = async () => ((await alice.api(`/api/chats/${pdf.id}`)).messages || []).map((m) => m.text);
      await ask(tabs[0], "Question from tab A", "Answer for tab A.");
      await until(async () => (await stored()).includes("Answer for tab A."), { what: "tab A's reply saved" });
      await ask(tabs[1], "Question from tab B", "Answer for tab B.");
      await until(async () => {
        const texts = await stored();
        return ["Question from tab A", "Answer for tab A.", "Question from tab B", "Answer for tab B."]
          .every((text) => texts.includes(text));
      }, { what: "both tabs' messages stored" });
      await until(async () => (await tabs[1].page.locator(".chatPanel").innerText()).includes("Answer for tab A."),
        { what: "tab B shows tab A's messages" });
      assertEq(await tabs[1].page.getByTestId("chat-save-error").count(), 0, "nothing is left unsaved");
      for (const { page } of tabs) assertNoProblems(page);
    } finally {
      for (const { ctx } of tabs) await ctx.close();
    }
  });

  // A tab back in focus reads the stored conversation again, and "New chat"
  // in one tab wins over a tab still holding the old conversation: that
  // tab's next question starts the new conversation instead of bringing the
  // archived one back (chatSession.mergeChats).
  await step("chat navigation: a focused tab shows the other tab's answer; New chat in one tab wins over a stale tab", async () => {
    await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [] } });
    const historyCount = async () => (await alice.api(`/api/chat-history?bucket=${encodeURIComponent(pdf.id)}`)).sessions.length;
    const historyBefore = await historyCount();
    const tabs = [];
    try {
      for (let i = 0; i < 2; i++) {
        const ctx = await alice.context(browser);
        await fakeAiModels(ctx);
        await ctx.addInitScript(() => {
          localStorage.setItem("gamma-ai-login-check", "off");
          const fetch = window.fetch.bind(window);
          window.fetch = (input, init) => {
            if (String(input).endsWith("/api/ai/chat")) {
              return Promise.resolve(new Response(new ReadableStream({
                start(controller) {
                  window.chatStream = {
                    push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                    finish: () => controller.close(),
                  };
                },
              }), { headers: { "Content-Type": "application/x-ndjson" } }));
            }
            return fetch(input, init);
          };
        });
        tabs.push({ ctx, page: await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${pdf.id}`) });
      }
      for (const { page } of tabs) {
        await page.getByRole("combobox", { name: "Message AI" }).waitFor();
        await page.waitForLoadState("networkidle");
      }
      const ask = async ({ page }, question, answer) => {
        await page.evaluate(() => { window.chatStream = null; });
        const input = page.getByRole("combobox", { name: "Message AI" });
        await input.fill(question);
        await input.press("Enter");
        await page.waitForFunction(() => !!window.chatStream);
        await page.evaluate((text) => { window.chatStream.push({ delta: text }); window.chatStream.finish(); }, answer);
      };
      const stored = async () => ((await alice.api(`/api/chats/${pdf.id}`)).messages || []).map((m) => m.text);
      const panel = ({ page }) => page.locator(".chatPanel").innerText();
      const focus = ({ page }) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
      const [a, b] = tabs;
      await ask(a, "First question in tab A", "First answer in tab A.");
      await until(async () => (await stored()).includes("First answer in tab A."), { what: "tab A's reply saved" });
      await focus(b);
      await until(async () => (await panel(b)).includes("First answer in tab A."), { what: "tab B, back in focus, shows it" });

      await a.page.getByRole("button", { name: "New chat", exact: true }).click();
      await until(async () => (await stored()).length === 0, { what: "the conversation archived" });
      // B still shows the old conversation and asks in it.
      await ask(b, "Question after the new chat", "Answer after the new chat.");
      await until(async () => JSON.stringify(await stored()) === JSON.stringify(["Question after the new chat", "Answer after the new chat."]),
        { what: "the stale tab's question starts the new conversation" });
      await until(async () => !(await panel(b)).includes("First answer in tab A."), { what: "tab B drops the archived turns" });
      assertEq(await historyCount(), historyBefore + 1, "the old conversation is in history once");
      await focus(a);
      await until(async () => (await panel(a)).includes("Answer after the new chat."), { what: "tab A, back in focus, shows it" });
      for (const tab of tabs) {
        assertEq(await tab.page.getByTestId("chat-save-error").count(), 0, "nothing is left unsaved");
        assertNoProblems(tab.page);
      }
    } finally {
      for (const { ctx } of tabs) await ctx.close();
    }
  });

  // Chats are the workspace's and only its editors write them: a viewer asks
  // the AI too, but the conversation stays in the tab (ChatDock's canSave,
  // App's chat session saving nothing).
  await step("chat navigation: a workspace viewer's chat is not saved — the tag shows, no History, New chat stays in the tab", async () => {
    const out = await server.manage("create-workspace", "Chat readers", "alice", "shared");
    const labId = (out.match(/workspace (\S+)/) || [])[1];
    assert(labId, `shared workspace id from: ${out}`);
    await server.manage("set-member", labId, "bob", "viewer");
    const owner = Object.assign(Object.create(Object.getPrototypeOf(alice)), alice, { ws: labId });
    const pg = await owner.api("/api/pages", { method: "POST", body: { title: "Read-only chat page" } });
    const kept = [{ role: "user", text: "The owner's question" }, { role: "ai", text: "The owner's stored answer." }];
    await owner.api(`/api/chats/${pg.id}`, { method: "PUT", body: { messages: kept } });
    const storedTexts = async () => ((await owner.api(`/api/chats/${pg.id}`)).messages || []).map((m) => m.text).join(" | ");
    const ctx = await bob.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    await ctx.route("**/api/ai/chat", (route) => route.fulfill({ contentType: "application/x-ndjson", body: '{"delta":"An answer for the viewer."}\n' }));
    const writes = []; // every chat write the viewer's tab sends
    ctx.on("request", (r) => {
      if (r.method() !== "GET" && /\/api\/chat(s|-history)\b/.test(r.url())) writes.push(`${r.method()} ${r.url()}`);
    });
    const page = await openPage(ctx, `${server.base}/?ws=${labId}&page=${pg.id}`);
    try {
      const panel = page.locator(".chatPanel");
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await until(async () => (await panel.innerText()).includes("The owner's stored answer."), { what: "the stored conversation shows" });
      await page.locator(".uiTag", { hasText: "Not saved" }).waitFor();
      assertEq(await page.getByRole("button", { name: "Chat history", exact: true }).count(), 0, "no History for a viewer");
      await input.fill("A viewer's question");
      await input.press("Enter");
      await until(async () => (await panel.innerText()).includes("An answer for the viewer."), { what: "the reply" });
      await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()), { what: "the reply ends" });
      assertEq(await page.getByTestId("chat-save-error").count(), 0, "no save error: nothing was tried");
      await page.getByRole("button", { name: "New chat", exact: true }).click();
      await until(async () => !(await panel.innerText()).includes("The owner's stored answer."), { what: "New chat starts over in the tab" });
      assertEq(await storedTexts(), "The owner's question | The owner's stored answer.", "the stored conversation is untouched");
      assertEq(writes.join("\n"), "", "no chat save or archive was sent");
      // The server's copy is what a reload shows.
      await page.reload();
      await until(async () => (await page.locator(".chatPanel").innerText()).includes("The owner's stored answer."), { what: "the stored conversation after a reload" });
      assert(!(await page.locator(".chatPanel").innerText()).includes("An answer for the viewer."), "the viewer's exchange is gone");
      assertEq(writes.join("\n"), "", "still nothing written");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: the page picker's keys — Enter ticks the best match, arrows walk, Ctrl+F stays in the picker", async () => {
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      // The conversation's load resets the picked pages: pick after it settled.
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: "Add attachments or chat context" }).click();
      await page.locator(".chatPlusMenuItem", { hasText: "Add pages from library" }).click();
      const picker = page.locator(".docPickerModal");
      const box = picker.getByPlaceholder("Search your pages…");
      await box.waitFor();
      const linked = picker.locator(".docPickerItem", { hasText: "Linked paper" }).locator("input");
      await box.fill("Linked paper");
      await box.press("Enter");
      await until(() => linked.isChecked());
      assertEq(await box.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length), true, "the query is selected for the next name");
      // ↓ reaches the page's checkbox, Enter unticks it, ↑ goes back to the box.
      await page.keyboard.press("ArrowDown");
      assertEq(await linked.evaluate((el) => el === document.activeElement), true);
      await page.keyboard.press("Enter");
      await until(async () => !(await linked.isChecked()));
      await page.keyboard.press("ArrowUp");
      await until(() => box.evaluate((el) => el === document.activeElement));
      // Ctrl+F from a checkbox comes back to the picker's box, not find-in-chat.
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ControlOrMeta+f");
      await until(() => box.evaluate((el) => el === document.activeElement));
      assertEq(await page.locator(".chatFindRow").count(), 0);
      // Enter on an empty box is Done.
      await box.fill("");
      await box.press("Enter");
      await until(async () => !(await picker.count()));
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: a failed request is a card with its fix; Retry asks again; a broken-off reply keeps its text", async () => {
    await alice.api(`/api/chats/${pdf.id}`, { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatCalls = 0;
      const fetch = window.fetch.bind(window);
      const lines = (events) => new Response(events.map((e) => JSON.stringify(e) + "\n").join(""),
        { headers: { "Content-Type": "application/x-ndjson" } });
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          window.chatCalls += 1;
          // 1st: the provider refused the key (the server's classified 502);
          // 2nd (Retry): an answer that breaks off with an overloaded error.
          if (window.chatCalls === 1) {
            return Promise.resolve(new Response(JSON.stringify({
              detail: "AI call failed: upstream 401: Incorrect API key provided: sk-t***123",
              kind: "auth", status: 401, provider_name: "OpenAI", provider_id: "nope", provider_auth: "key",
            }), { status: 502, headers: { "Content-Type": "application/json" } }));
          }
          return Promise.resolve(lines([{ delta: "Half an answer" },
            { error: "AI call failed: upstream 529: Overloaded", kind: "overloaded", status: 529, provider_name: "OpenAI" }]));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${pdf.id}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await input.fill("Summarize this");
      await input.press("Enter");
      const card = page.locator(".chatErrorCard");
      await card.filter({ hasText: "OpenAI rejected the API key" }).waitFor();
      await card.getByRole("button", { name: "Update key", exact: true }).waitFor();
      // The provider's own words are folded away under Details.
      assertEq(await card.locator("details:not([open]) summary", { hasText: "Details from the provider" }).count(), 1);
      // Retry re-sends the question: the card is replaced by the new reply,
      // which broke off — its text stays, with the compact card under it.
      await card.getByRole("button", { name: "Retry", exact: true }).click();
      await page.locator(".chatErrorCard.compact", { hasText: "OpenAI is overloaded" }).waitFor();
      assert((await page.locator(".chatBubble.ai").innerText()).includes("Half an answer"), "the partial answer stays");
      assertEq(await page.locator(".chatErrorCard").count(), 1, "the refused request was replaced, not kept");
      let saved;
      await until(async () => {
        saved = await alice.api(`/api/chats/${pdf.id}`);
        // the retried answer's save, not the refused request's (two messages, an error kind, too)
        return saved.messages?.length === 2 && saved.messages.at(-1).errorKind === "overloaded" && !saved.messages.at(-1).partial;
      });
      assertEq(saved.messages.at(-1).text, "Half an answer");
      assertEq(saved.messages.at(-1).errorKind, "overloaded");
      assertEq(saved.messages.at(-1).error, undefined, "a broken-off answer is still an answer");
      // The saved card survives a reload.
      await page.reload();
      await page.locator(".chatErrorCard.compact", { hasText: "OpenAI is overloaded" }).waitFor();
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: a provider refusing the server's network reads as the network, and its fix opens Network proxy", async () => {
    // A provider that answers every call as OpenAI does a region it doesn't
    // serve: the server's network is refused, not the key (net_proxy.refused_network).
    const provider = http.createServer((req, res) => {
      req.resume();
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "unsupported_country_region_territory",
        message: "Country, region, or territory not supported", type: "request_forbidden" } }));
    });
    await new Promise((listening) => provider.listen(0, "127.0.0.1", listening));
    await server.manage("create-user", "refused-admin", "refused-admin-pw");
    await server.manage("set-admin", "refused-admin", "on");
    const admin = await new Account(server, "refused-admin", "refused-admin-pw").login();
    await admin.api("/api/ai/providers", { method: "POST", body: {
      protocol: "openai", name: "OpenAI", api_key: "sk-refused", models: "gpt-x",
      base_url: `http://127.0.0.1:${provider.address().port}/v1`,
    } });
    const chatPage = await admin.api("/api/pages", { method: "POST", body: { title: "Refused network" } });
    const ctx = await admin.context(browser);
    const page = await openPage(ctx, `${server.base}/?ws=${admin.ws}&page=${chatPage.id}`);
    // Server, at its Network proxy section (the `proxy` entry point).
    const proxyPane = page.locator('.settingsPane .setSection[data-setting="Network proxy"]');
    try {
      // The login check: the strip names the network, and Fix… opens Server at Network proxy.
      const strip = page.locator(".chatHealthStrip", { hasText: "OpenAI refused this server's network" });
      await strip.waitFor();
      await strip.getByRole("button", { name: "Fix…" }).click();
      await proxyPane.waitFor();
      await until(() => proxyPane.evaluate((el) => el === document.activeElement), { what: "the jump to land on Network proxy" });
      await page.keyboard.press("Escape");
      await proxyPane.waitFor({ state: "detached" });
      // A chat: the card says the key is kept, and its fix is the proxy.
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.fill("hi");
      await input.press("Enter");
      const card = page.locator(".chatErrorCard", { hasText: "OpenAI refused this server's network" });
      await card.waitFor();
      assert((await card.innerText()).includes("not the key or sign-in, which are kept"), "the card keeps the key");
      assertEq(await card.getByRole("button", { name: "Update key" }).count(), 0, "no key to update");
      await card.getByRole("button", { name: "Network proxy", exact: true }).click();
      await proxyPane.waitFor();
      assertNoProblems(page, ["POST /api/ai/chat -> 502"]);
    } finally {
      await ctx.close();
      provider.close();
    }
  });

  await step("chat navigation: the agent's steps sum up in one pill that names the running step; its changes link to what changed", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await input.fill("Tidy up the library");
      await input.press("Enter");
      await page.waitForFunction(() => !!window.chatStream);
      const pill = page.locator(".chatSteps");
      // One pill from the start: "Thinking", then the step running now.
      await pill.filter({ hasText: "Thinking" }).waitFor();
      await page.evaluate(() => window.chatStream.push({ step: { id: "c1", tool: "search_library", args: { query: "cavity" } } }));
      await pill.filter({ hasText: "Searching library for “cavity”…" }).waitFor();
      assertEq(await pill.count(), 1, "the running step takes the Thinking pill's words");
      await page.evaluate(({ id, title }) => {
        const s = window.chatStream;
        s.push({ action: { kind: "search", tool: "search_library", summary: "Searched library for “cavity” — 1 hit", args: { query: "cavity" }, result: "…" } });
        s.push({ action: { kind: "rename", tool: "rename_page", summary: `Renamed “${title}” → “Kimble 2008”`, args: { page_id: id, title: "Kimble 2008" }, result: "ok",
          page_id: id, title, from: title, to: "Kimble 2008" } });
        s.push({ action: { kind: "error", tool: "rename_page", summary: "error: no such page", args: {}, result: "error: no such page", error: true } });
        s.push({ delta: "Renamed one paper." });
        s.finish();
      }, { id: pdf.id, title: "Chat navigation paper" });
      await pill.filter({ hasText: "3 steps · searched" }).waitFor();
      assert((await pill.innerText()).includes("1 failed"), "failures are counted on the pill");
      const changes = page.locator(".chatChanges");
      await changes.filter({ hasText: "Changed in your library · 1" }).waitFor();
      assertEq(await changes.locator(".chatChangeOld").innerText(), "Chat navigation paper");
      // The chips are one click away.
      assertEq(await page.locator(".chatToolAction").count(), 0);
      await pill.click();
      assertEq(await page.locator(".chatToolAction").count(), 3);
      // The new title opens the renamed page.
      await changes.getByRole("button", { name: "Kimble 2008", exact: true }).click();
      await until(() => new URL(page.url()).searchParams.get("block") === pdf.id);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: a call that hands papers to helpers lists each helper with what it is doing, and its chip keeps their calls", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await input.fill("What do these two papers measure?");
      await input.press("Enter");
      await page.waitForFunction(() => !!window.chatStream);
      const push = (...events) => page.evaluate((list) => list.forEach((event) => window.chatStream.push(event)), events);
      const pill = page.locator(".chatSteps");
      const rows = page.locator(".chatHelpers .chatToolActionHead");
      const cat = { id: "h1", label: "Cat qubits", state: "reading", steps: 0 };
      const transmon = { id: "h2", label: "Transmon readout", state: "reading", steps: 0 };
      // The pill says helpers are at work; each has a row from the moment it starts.
      await push({ step: { id: "c1", tool: "read_paper", args: { source: "arXiv:1905.00450" }, batch: 2 } },
        { helper: cat }, { helper: transmon });
      await pill.filter({ hasText: "2 helpers are reading documents…" }).waitFor();
      await rows.filter({ hasText: "Cat qubits" }).filter({ hasText: "Starting…" }).waitFor();
      assertEq(await rows.count(), 2);
      assertEq(await rows.locator(".transferSpin").count(), 2, "both are still at work");
      // A row follows its own helper: the call it is on, then its answer, then done.
      await push({ helper: { ...cat, step: { id: "f1", tool: "fetch_paper", args: { source: "arXiv:1905.00450" } } } });
      await rows.filter({ hasText: "Cat qubits" }).filter({ hasText: "Fetching arXiv:1905.00450…" }).waitFor();
      await push({ helper: { ...cat, state: "answering", steps: 1 } }, { helper: { ...transmon, state: "failed" } });
      await rows.filter({ hasText: "Cat qubits" }).filter({ hasText: "Writing its answer…" }).waitFor();
      await rows.and(page.locator(".err")).filter({ hasText: "Could not read it" }).waitFor();
      await push({ helper: { ...cat, state: "done", steps: 1 } });
      await rows.filter({ hasText: "Cat qubits" }).filter({ hasText: "Done · 1 step" }).waitFor();
      assertEq(await rows.locator(".transferSpin").count(), 0, "nothing spins once both ended");
      assertEq(await pill.count(), 1, "the running call still speaks through the one pill");
      // The call's chips land: the rows go, and the helper's own calls stay under its chip.
      await push({ action: { kind: "helper", tool: "read_paper", summary: "Helper read “Cat qubits”", steps: 2,
        args: { source: "arXiv:1905.00450", question: "what do they measure?" }, result: "A helper read arXiv:1905.00450…",
        children: [{ kind: "fetch", tool: "fetch_paper", summary: "Fetched “Cat qubits”", version: "preprint", pdf_pages: [1, 4] },
          { kind: "fetch", tool: "fetch_paper", summary: "Fetched “Cat qubits”", version: "preprint", pdf_pages: [4, 9] }] } },
      { action: { kind: "error", tool: "read_paper", summary: "error: the provider did not answer", args: {}, result: "error", error: true } },
      { delta: "They measure the bit-flip time." });
      await page.evaluate(() => window.chatStream.finish());
      await pill.filter({ hasText: "2 steps · used 1 helper" }).waitFor();
      assertEq(await rows.count(), 0);
      await pill.click();
      // The helper's chip says it is one and how much it did; its reads are told apart by their pages.
      const chip = page.locator(".chatToolActionHead", { hasText: "Helper read “Cat qubits”" });
      assert((await chip.innerText()).includes("2 steps"), "the helper's chip counts its calls");
      await chip.click();
      const child = page.locator(".chatToolChildren .chatToolActionHead");
      assertEq(await child.count(), 2);
      assert((await child.first().innerText()).includes("pp. 1–4"), "the helper's reads are listed under its chip");
      assert((await child.last().innerText()).includes("pp. 4–9"), "each with the pages it read");
      assert((await child.first().innerText()).includes("arXiv preprint"), "and the copy it read");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: the model chip's effort slider offers the model's own levels and its Fast button a model that has it, the nearest effort is sent, and a reply names them", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    // One page load per model: its levels and speed tiers (the provider's
    // listing, models.dev or the wire itself, pinned by the backend tests)
    // are stubbed here.
    const load = async (efforts, speeds = []) => {
      const ctx = await alice.context(browser);
      await fakeAiModels(ctx);
      await ctx.route("**/api/ai/model-info?**", (route) => route.fulfill({
        json: { model: "model", context_window: null, source: "", efforts, efforts_source: "provider",
                speeds, speeds_source: "provider" } }));
      await ctx.addInitScript(() => {
        localStorage.setItem("gamma-ai-login-check", "off");
        window.chatBodies = [];
        const fetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
          if (!String(input).endsWith("/api/ai/chat")) return fetch(input, init);
          const body = JSON.parse(init.body);
          window.chatBodies.push(body);
          const lines = [{ model: { id: body.model, name: "model", effort: body.effort, speed: body.speed } },
            { delta: "ok" }];
          return Promise.resolve(new Response(lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
            { headers: { "Content-Type": "application/x-ndjson" } }));
        };
      });
      const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
      await page.getByRole("combobox", { name: "Message AI" }).waitFor();
      return { ctx, page };
    };
    const chip = (page) => page.locator(".chatModelChip .uiSelectBtn");
    // What the chip reads: the model, then its effort.
    const reads = (page, want, what) => until(async () =>
      (await chip(page).locator(".chatModelText, .chatModelEffort").allInnerTexts()).join(" ") === want, { what });
    // The speed shows as a glyph, not a word: the glyph and the tooltip the tier.
    const chipSpeed = async (page) => [await chip(page).locator(".chatSpeedGlyph").count(),
      await chip(page).getAttribute("title")];
    const panel = (page) => page.locator(".modelPanel");
    const effort = (page) => panel(page).getByRole("slider", { name: "Reasoning effort", exact: true });
    const fast = (page) => panel(page).getByRole("button", { name: "Fast", exact: true });
    const reset = (page) => panel(page).getByRole("button", { name: "Reset to default", exact: true });
    const says = (page, stop) => until(async () => (await effort(page).getAttribute("aria-valuetext")) === stop, { what: `the slider on ${stop}` });
    // Where stop `i` of `n` is: half a thumb (the control's height) in from the ends.
    const stopAt = async (page, i, n) => {
      const box = await effort(page).boundingBox();
      return [box.x + box.height / 2 + (box.width - box.height) * i / (n - 1), box.y + box.height / 2];
    };
    // The slider's stops, each pressed: it says the stop, and its thumb
    // glides there. Until model-info answers it has the generic levels: wait
    // for the model's own.
    const pressStops = async (page, stops) => {
      await arrived(panel(page));
      await until(async () => (await effort(page).getAttribute("max")) === String(stops.length - 1), { what: "the model's own levels" });
      for (const [i, stop] of stops.entries()) {
        const at = await stopAt(page, i, stops.length);
        await page.mouse.click(...at);
        await says(page, stop);
        await until(async () => {
          const thumb = await panel(page).locator(".stopSliderThumb").boundingBox();
          return thumb && Math.abs(thumb.x + thumb.width / 2 - at[0]) < 1;
        }, { what: `the thumb on ${stop}` });
      }
    };
    // The pick is an account preference: wait for it to reach the profile
    // before the next page load reads it.
    const saved = (effort) => until(async () => ((await alice.api("/api/prefs/profile")).value?.chatEffort || "") === effort,
      { what: `the profile holds effort "${effort}"` });
    const send = async (page) => {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.fill("Which effort?");
      await input.press("Enter");
      await until(() => page.evaluate(() => window.chatBodies.length === 1), { what: "the message is sent" });
      return page.evaluate(() => [window.chatBodies[0].effort, window.chatBodies[0].speed]);
    };

    let { ctx, page } = await load(["low", "medium", "high", "xhigh"]);
    try {
      await chip(page).click();
      // nothing picked: a bare track, and the first stop can be pressed like any other
      await says(page, "Default");
      assertEq(await panel(page).locator(".stopSliderThumb").count(), 0, "no thumb with no effort picked");
      assertEq(await reset(page).isDisabled(), true, "nothing to reset");
      await pressStops(page, ["Low", "Medium", "High", "Extra high"]);
      // dragged from one stop to another, and the keys
      await page.mouse.move(...await stopAt(page, 3, 4));
      await page.mouse.down();
      await page.mouse.move(...await stopAt(page, 1, 4), { steps: 8 });
      await page.mouse.up();
      await says(page, "Medium");
      await effort(page).press("Home");
      await says(page, "Low");
      await effort(page).press("ArrowRight");
      await says(page, "Medium");
      await effort(page).press("End");
      await reads(page, "model Extra high", "the chip names the effort, the panel still open");
      await page.keyboard.press("Escape");
      await panel(page).waitFor({ state: "detached" });
      assertEq((await send(page)).join(), "xhigh,", "the effort, and no speed tier to ask for");
      await page.locator(".chatMsgModel", { hasText: "model · Extra high" }).waitFor();
      await saved("xhigh");
      assertNoProblems(page);
    } finally { await ctx.close(); }

    // A model without xhigh gets the nearest level it takes; the preference stays.
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    ({ ctx, page } = await load(["low", "medium", "high"]));
    try {
      await reads(page, "model High", "the nearest level");
      assertEq((await send(page)).join(), "high,");
      await page.locator(".chatMsgModel", { hasText: "model · High" }).waitFor();
      await chip(page).click();
      await reset(page).click();
      await reads(page, "model", "Reset leaves the effort out");
      await saved("");
      assertNoProblems(page);
    } finally { await ctx.close(); }

    // A model with no effort control and no speed tiers: the models alone.
    ({ ctx, page } = await load([]));
    try {
      await chip(page).click();
      await panel(page).locator(".modelPanelList .modelMenuName", { hasText: "model" }).waitFor();
      assertEq(await effort(page).count() + await fast(page).count(), 0, "neither knob");
      assertNoProblems(page);
    } finally { await ctx.close(); }

    // A model whose provider sells a faster route: the Fast button turns it
    // on, it rides on the request and the reply shows it.
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    ({ ctx, page } = await load(["low", "high"], ["flex", "fast"]));
    try {
      await chip(page).click();
      await fast(page).click();
      await until(async () => (await chipSpeed(page)).join() === "1,Model, reasoning effort and speed (fast)",
        { what: "the chip carries the speed glyph" });
      assertEq(await fast(page).getAttribute("aria-pressed"), "true", "Fast is on");
      // Both knobs in one visit: the words are the model and effort, then the glyph.
      await effort(page).press("End");
      await reads(page, "model High", "the chip names both");
      await page.keyboard.press("Escape");
      assertEq((await send(page)).join(), "high,fast");
      const foot = page.locator(".chatMsgModel", { hasText: "model · High" });
      await foot.waitFor();
      assertEq(await foot.locator(".chatSpeedGlyph").count(), 1, "the reply's foot carries the glyph too");
      await until(async () => ((await alice.api("/api/prefs/profile")).value?.chatSpeed || "") === "fast",
        { what: 'the profile holds speed "fast"' });
      assertNoProblems(page);
    } finally { await ctx.close(); }

    // The same preference on a model whose provider sells none: nothing is
    // asked for, and the kept pick comes back on the next model that has it.
    ({ ctx, page } = await load(["low", "high"], []));
    try {
      await until(async () => (await chipSpeed(page)).join() === "0,Model, reasoning effort and speed",
        { what: "no speed to ask for" });
      await chip(page).click();
      await effort(page).waitFor();
      assertEq(await fast(page).count(), 0, "no Fast button");
      assertNoProblems(page);
    } finally { await ctx.close(); }

    ({ ctx, page } = await load(["low", "high"], ["fast"]));
    try {
      await until(async () => (await chipSpeed(page))[0] === 1, { what: "the kept speed" });
      await chip(page).click();
      await fast(page).click();
      await until(async () => (await chipSpeed(page))[0] === 0, { what: "Fast off drops the speed" });
      // Saved before the page closes: the groups after this one on the worker share alice.
      await until(async () => ((await alice.api("/api/prefs/profile")).value?.chatSpeed || "") === "",
        { what: "the profile drops the speed" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  // Two connections (docs/dev/ai.md "Models for each task"): every
  // connection's models serve the chat. The chip's panel lists the model in
  // use and the favorites; its "All models…" turns it into the menu of every
  // connection's, grouped by connection (ai/ModelMenu.jsx), and a pick there
  // is the account's chat model (PUT /api/ai/models/roles, whose rules are
  // backend/tests/test_ai_model_roles.py's), which the next message names.
  await step("chat navigation: All models… lists every connection's models by connection; a pick from another connection is the account's chat model and the next message's", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const list = [
      { id: "firstAAA:one", provider: "firstAAA", provider_name: "First", model: "one", billing: "api" },
      { id: "firstAAA:two", provider: "firstAAA", provider_name: "First", model: "two", billing: "api" },
      { id: "secondBB:three", provider: "secondBB", provider_name: "Second", model: "three", billing: "subscription" },
    ];
    let chat = "";
    const puts = [];
    const ctx = await alice.context(browser);
    try {
      await fakeAiModels(ctx, aiModelsAnswer(list));
      // The server's side: the pick is kept, and the roles answered as they
      // now resolve; a read after it sees it.
      await ctx.route("**/api/ai/models*", (route) => route.fulfill({ json: aiModelsAnswer(list, { chat }) }));
      await ctx.route("**/api/ai/models/roles", async (route) => {
        const body = route.request().postDataJSON();
        puts.push(body);
        if ("chat" in body) chat = body.chat;
        const { roles, favorites, chat_migrated } = aiModelsAnswer(list, { chat });
        await route.fulfill({ json: { roles, favorites, chat_migrated } });
      });
      await ctx.route("**/api/ai/model-info?**", (route) => route.fulfill({
        json: { model: "", context_window: null, source: "", efforts: [], efforts_source: "provider",
                speeds: [], speeds_source: "provider" } }));
      await ctx.addInitScript(() => {
        localStorage.setItem("gamma-ai-login-check", "off");
        window.chatBodies = [];
        const fetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
          if (!String(input).endsWith("/api/ai/chat")) return fetch(input, init);
          const body = JSON.parse(init.body);
          window.chatBodies.push(body);
          const lines = [{ model: { id: body.model, name: body.model.split(":")[1], effort: "", speed: "" } }, { delta: "ok" }];
          return Promise.resolve(new Response(lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
            { headers: { "Content-Type": "application/x-ndjson" } }));
        };
      });
      const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      const chip = page.locator(".chatModelChip .uiSelectBtn");
      await until(async () => (await chip.innerText()) === "one", { what: "the chip on the chat model, the first offered" });
      await chip.click();
      const panel = page.locator(".modelPanel");
      assertEq((await panel.locator(".modelMenuName").allInnerTexts()).join(), "one", "the panel: the model in use, no chat models yet");
      await panel.getByRole("button", { name: "All models…", exact: true }).click();
      const all = page.getByRole("listbox", { name: "All models", exact: true });
      await all.waitFor();
      const groups = await all.getByRole("group").evaluateAll((els) => els.map((g) =>
        `${g.querySelector(".modelMenuGroupName")?.textContent}: ${[...g.querySelectorAll(".modelMenuName")].map((n) => n.textContent).join(" ")}`));
      assertEq(groups.join(" | "), "First: one two | Second: three", "both connections' models, each under its connection");
      await all.getByRole("group", { name: /^Second/ }).getByRole("option", { name: /^three/ }).click();
      await until(async () => (await chip.innerText()) === "three", { what: "the chip on the pick" });
      assertEq(JSON.stringify(puts), JSON.stringify([{ chat: "secondBB:three" }]), "the account's chat model is the other connection's entry");
      await input.fill("Which model?");
      await input.press("Enter");
      await until(() => page.evaluate(() => window.chatBodies.length === 1), { what: "the message sent" });
      assertEq(await page.evaluate(() => window.chatBodies[0].model), "secondBB:three", "the message names that entry's model");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  // A model that can't call tools on its connection (gamma/routers/ai.py
  // _checked_tools): the reply that found it out says it went without them,
  // the registry is read again so the composer's No tools chip and the menu's
  // "· no tools" show at once, and the chip checks the model again (Test with
  // tools_model), after which they go.
  await step("chat navigation: a model that can't call tools says so, and its chip checks it again", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const reason = "upstream 404: No endpoints found that support tool use";
    let registry = FAKE_AI_MODELS;
    let reads = 0;
    let checked = null;
    const ctx = await alice.context(browser);
    await ctx.route("**/api/ai/models*", (route) => { reads++; return route.fulfill({ json: registry }); });
    await ctx.route("**/api/metadata/cite", (route) => route.fulfill({ json: { citation: "" } }));
    await ctx.route("**/api/ai/providers/*/test", async (route) => {
      checked = { url: route.request().url(), body: route.request().postDataJSON() };
      registry = FAKE_AI_MODELS;
      await route.fulfill({ json: { ok: true, model: "model", latency_ms: 800,
        tools: { ok: true, reason: "", at: "2026-11-06T10:00:00.000000Z" } } });
    });
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          window.chatBody = JSON.parse(init.body);
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      const chip = page.getByRole("button", { name: "No tools on model. Check again", exact: true });
      assertEq(await chip.count(), 0, "a model not checked yet has no chip");
      // The server checks the model before this reply, and it fails.
      registry = { ...FAKE_AI_MODELS, models: [{ ...FAKE_AI_MODELS.models[0], tools: false, tools_reason: reason }] };
      const before = reads;
      await input.fill("Tidy up my library");
      await input.press("Enter");
      await page.waitForFunction(() => !!window.chatStream);
      assertEq(await page.evaluate(() => window.chatBody.agent_scope), "folder", "the chat asked for tools");
      await page.evaluate((reason) => {
        window.chatStream.push({ model: { id: "demo:model", name: "model", effort: "", speed: "", tools: false, tools_off: reason } });
        window.chatStream.push({ delta: "A plain answer." });
        window.chatStream.finish();
      }, reason);
      const pill = page.locator(".chatBubbleRow.ai .chatPill").filter({ hasText: "Answered without tools" });
      await pill.waitFor();
      assert((await pill.getAttribute("title")).includes(reason), "the pill names the reason");
      await until(() => reads > before, { what: "the registry read again" });
      await chip.waitFor();
      assert((await chip.getAttribute("title")).includes(reason), "the chip names the reason");
      assert((await input.getAttribute("placeholder")).startsWith("Ask… "), "the plain chat's placeholder");
      await page.locator(".chatModelChip .uiSelectBtn").click();
      await page.locator(".modelPanelPick").click();
      assertEq(await page.locator(".modelPanelList .modelMenuName").first().innerText(), "model · no tools");
      await page.keyboard.press("Escape");
      await chip.click();
      await until(() => !!checked, { what: "the check posted" });
      assert(checked.url.endsWith("/api/ai/providers/demo/test"), checked.url);
      assertEq(checked.body.tools_model, "model");
      await until(async () => (await chip.count()) === 0, { what: "the chip gone after the check" });
      await page.getByRole("status").filter({ hasText: "model can use tools" }).waitFor();
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  // A fetch_paper a publisher stopped (chat/FetchHandoffCards.jsx): the reply's
  // card opens the page through /go, follows the request on the server (the
  // Connector taking the tab shows), takes a PDF dropped on it — never the
  // library underneath — and then offers to continue the conversation. This
  // is the card a request left behind: while a reply is still running the
  // server waits on the card itself, which the backend tests cover
  // (backend/tests/test_fetch_handoff.py, along with these endpoints).
  await step("chat navigation: a card left behind gets the PDF from the browser and offers to continue", async () => {
    const HID = "e2eHandoffRequest01";
    const handoff = { id: HID, host: "www.science.org", wall: "captcha", source: "doi:10.1126/e2e.handoff" };
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [
      { id: "handoff-q", role: "user", text: "Read the Science paper" },
      { id: "handoff-a", role: "ai", text: "Science asked for a bot check, so I could not download it.",
        actions: [{ kind: "fetch", error: true, summary: "Needs your browser: www.science.org", tool: "fetch_paper",
          args: { source: handoff.source }, result: "error: blocked", handoff }] },
    ] } });
    let request = { ...handoff, url: "https://www.science.org/doi/10.1126/e2e.handoff", pdf_url: "", detail: "",
      status: "waiting", watched: false, pages: 0, from_url: "" };
    // This is the by-hand path: "Fetch blocked papers in the background" is
    // on by default, and would hand the request over before the user clicks.
    const { value: profile } = await alice.api("/api/prefs/profile");
    await alice.api("/api/prefs/profile", { method: "PATCH", body: { set: { fetchInBackground: false } } });
    const uploads = [], prompts = [], libraryUploads = [];
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    // Gamma Connector's content script (extension/bridge.js), answering the
    // card's probe the way it does when it can serve the request — once
    // `connectorOn` is set; until then the page hears nothing, like a browser
    // without it (or with a version from before chat fetching). It takes the
    // card's open / show / close too, noting each in `connectorAsked`.
    await ctx.addInitScript(() => {
      window.connectorAsked = [];
      window.addEventListener("message", (e) => {
        const d = e.data;
        if (!window.connectorOn || d?.source !== "gamma-app") return;
        if (d.type === "connector-probe") {
          window.postMessage({ source: "gamma-connector", type: "connector-status", id: d.id, status: "ok" }, location.origin);
        } else if (d.type === "connector-tab") {
          window.connectorAsked.push({ do: d.do, background: !!d.background });
          const status = { open: "opened", show: "shown", close: "closed" }[d.do];
          window.postMessage({ source: "gamma-connector", type: "connector-tab", id: d.id, do: d.do, status }, location.origin);
        }
      });
    });
    await ctx.route(`**/api/ai/handoffs/${HID}**`, async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/go")) return route.fulfill({ contentType: "text/html", body: "<title>Opening</title>" });
      if (path.endsWith("/pdf")) {
        uploads.push(req.postDataBuffer());
        request = { ...request, status: "done", pages: 3 };
      }
      return route.fulfill({ json: request });
    });
    await ctx.route("**/api/ai/chat", (route) => {
      prompts.push(route.request().postDataJSON().prompt);
      return route.fulfill({ contentType: "application/x-ndjson", body: '{"delta":"Reading the delivered PDF now."}\n' });
    });
    ctx.on("request", (r) => { if (r.method() === "POST" && /\/api\/uploads\b/.test(r.url())) libraryUploads.push(r.url()); });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const card = page.locator(".chatHandoff");
      await card.getByText("www.science.org asked for a CAPTCHA or bot check").waitFor();
      assert((await card.innerText()).includes(handoff.source), "the card names the paper");
      await card.getByText("Gamma Connector isn't answering in this browser").waitFor({ timeout: 8000 });
      assert((await card.innerText()).includes(`set it to ${server.base}`), "it says what address to set");
      // The Connector installed (or reloaded) meanwhile: coming back asks again.
      await page.evaluate(() => { window.connectorOn = true; window.dispatchEvent(new Event("focus")); });
      await card.getByText("Gamma Connector sends the PDF back from that tab by itself.").waitFor();

      // The Connector opens the publisher's tab itself: no Gamma page on the way.
      const pagesBefore = ctx.pages().length;
      await card.getByRole("button", { name: "Open www.science.org" }).click();
      await card.getByText("Finish in the tab that opened").waitFor();
      assertEq(JSON.stringify(await page.evaluate(() => window.connectorAsked)), JSON.stringify([{ do: "open", background: false }]));
      assertEq(ctx.pages().length, pagesBefore, "the page opened no window of its own");

      // The Connector took the tab: the card says so on its next look, and
      // brings that tab forward on request.
      request = { ...request, watched: true };
      await card.getByText("Gamma Connector is watching the tab").waitFor({ timeout: 8000 });
      await card.getByRole("button", { name: "Show the tab" }).click();
      await until(async () => (await page.evaluate(() => window.connectorAsked)).some((a) => a.do === "show"),
        { what: "the card asks to show the tab" });

      // A PDF dropped on the card goes to the request, not into the library.
      const drop = await page.evaluateHandle((bytes) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], "paper.pdf", { type: "application/pdf" }));
        return dt;
      }, [...makePdf([["Delivered handoff paper"]])]);
      await card.dispatchEvent("dragover", { dataTransfer: drop });
      await card.dispatchEvent("drop", { dataTransfer: drop });
      await card.getByText("Got the PDF from your browser (3 pages).").waitFor();
      assertEq(uploads.length, 1, "one upload to the request");
      assert(uploads[0].includes(Buffer.from("%PDF")), "the upload carries the PDF");
      assertEq(libraryUploads.length, 0, "the page underneath did not import the drop");
      await until(async () => (await page.evaluate(() => window.connectorAsked)).some((a) => a.do === "close"),
        { what: "the Connector lets its tab go" });

      // The chat never speaks in the user's name: the card offers to go on.
      const goOn = page.locator(".chatHandoffContinue");
      await goOn.waitFor();
      assertEq(prompts.length, 0, "nothing was sent for the user");
      await goOn.click();
      await until(() => prompts.length === 1, { what: "Continue asks the chat to go on" });
      assertEq(prompts[0], `I got it in my browser — ${handoff.source} is available now. Please continue.`);
      await until(async () => (await page.locator(".chatPanel").innerText()).includes("Reading the delivered PDF now."));

      // A reload shows the settled card and offers nothing again.
      await page.reload();
      await page.locator(".chatHandoff.done").waitFor();
      await page.waitForTimeout(500);
      assertEq(prompts.length, 1, "no second continuation");
      assertEq(await goOn.count(), 0, "the conversation moved on: no Continue");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PUT", body: { value: profile || {} } });
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  // A reply a limit stopped (the stream's last {"limit"} line, saved on the
  // message) or the output cap cut off ({"truncated"}) gets a pill saying
  // why and a Continue under it while it is the conversation's last reply
  // (chat/coverage.js). Continue sends a message in the user's name, as the
  // handoff card's does. Under Unlimited rounds a running reply has a row in
  // Background tasks whose Stop ends it. The server side (the limit lines,
  // Unlimited, Stop ending the loop) is backend/tests/test_ai_tool_limits.py's.
  await step("chat navigation: a reply that stopped short says why and offers Continue, which carries on as the user's message; an Unlimited reply shows in Background tasks, whose Stop ends it", async () => {
    // No title, so the tray's row is named from the first question (a save
    // without one keeps the title an earlier step gave the conversation).
    const { title: homeTitle } = await alice.api("/api/chats/home");
    await alice.api("/api/chats/home", { method: "PUT", body: { title: "", messages: [
      { id: "limit-q", role: "user", text: "Rename every page to AuthorYear" },
      { id: "limit-a", role: "ai", text: "Renamed 40 pages so far.\n\n*(stopped: tool-round limit reached)*",
        limit: { kind: "rounds", rounds: 32, changes: 40 } },
    ] } });
    const { value: profile } = await alice.api("/api/prefs/profile");
    const bodies = [];
    const answers = [
      '{"delta":"Renamed the rest."}\n{"limit":{"kind":"changes","rounds":3,"changes":200}}\n',
      '{"delta":"Renamed some more"}\n{"truncated":true}\n',
    ];
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    await ctx.route("**/api/ai/chat", async (route) => {
      const n = bodies.push(route.request().postDataJSON());
      if (n <= answers.length) return route.fulfill({ contentType: "application/x-ndjson", body: answers[n - 1] });
      // The Unlimited reply runs until it is stopped.
      await held;
      try { await route.fulfill({ contentType: "application/x-ndjson", body: '{"delta":"Too late."}\n' }); } catch { /* the page stopped it */ }
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const chat = page.locator(".chatPanel");
      const reply = (i) => chat.locator(`.chatBubbleRow[data-msg-idx="${i}"]`);
      const pill = (text) => chat.locator(".chatCoverage .chatPill", { hasText: text });
      const note = (text) => chat.locator(".chatCoverageNote", { hasText: text });
      const goOn = chat.locator(".chatLimitActions").getByRole("button", { name: "Continue", exact: true });
      const input = page.getByRole("combobox", { name: "Message AI" });
      // The one Continue there is sits under the conversation's last reply.
      const onlyUnderLast = async (last, what) => {
        await until(async () => (await goOn.count()) === 1, { what: `one Continue, ${what}` });
        assertEq(await reply(last).locator(".chatLimitActions").count(), 1, `Continue is under the last reply, ${what}`);
      };

      // The pill says which limit and where to lift it.
      await pill("Stopped at the tool-round limit").click();
      await note("used its 32 tool rounds").waitFor();
      assert((await note("used its 32 tool rounds").innerText()).includes("Settings / AI / Tools & permissions / Tool rounds"),
        "the pill names where the limit is set");

      // The chat never speaks in the user's name by itself, nor over a draft.
      await goOn.waitFor();
      assertEq(bodies.length, 0, "nothing was sent for the user");
      await input.fill("x");
      await until(async () => (await goOn.count()) === 0, { what: "a draft hides Continue" });
      await input.fill("");
      await goOn.waitFor();

      // Continue after a limit: a new message, with a fresh budget.
      await goOn.click();
      await until(() => bodies.length === 1, { what: "Continue sends a message" });
      assertEq(bodies[0].prompt, "Please continue where you stopped.");
      assertEq(bodies[0].tool_rounds, 32);
      assertEq(bodies[0].tool_rounds_unlimited, undefined, "Unlimited is off");
      await reply(3).getByText("Renamed the rest.").waitFor();
      await pill("Stopped at the change limit").click();
      await note("after 200 changes").waitFor();
      await onlyUnderLast(3, "after the change limit");

      // Continue after the output cap.
      await goOn.click();
      await until(() => bodies.length === 2, { what: "Continue after the output cap" });
      await reply(5).getByText("Renamed some more").waitFor();
      await reply(5).locator(".chatCoverage .chatPill", { hasText: "Reply cut off at the output limit" }).waitFor();
      await onlyUnderLast(5, "after the output cap");

      // A reload keeps both from the saved conversation.
      await until(async () => (await alice.api("/api/chats/home")).messages?.[5]?.truncated === true,
        { what: "the cut-off reply is saved" });
      await page.reload();
      await reply(5).getByText("Renamed some more").waitFor();
      await onlyUnderLast(5, "after a reload");
      await reply(1).locator(".chatCoverage .chatPill", { hasText: "Stopped at the tool-round limit" }).waitFor();
      assertEq(await reply(1).locator(".chatLimitActions").count(), 0, "an earlier reply offers no Continue");

      // Unlimited rounds: the request says so, and the running reply has a
      // row in Background tasks whose Stop ends it.
      await alice.api("/api/prefs/profile", { method: "PATCH", body: { set: { toolRoundsUnlimited: true } } });
      await page.reload();
      await until(async () => (await page.evaluate(() => localStorage.getItem("gamma-ai-tool-rounds-unlimited"))) === "1",
        { what: "the profile's Unlimited rounds reaches the page" });
      await goOn.click();
      await until(() => bodies.length === 3, { what: "Continue under Unlimited" });
      assertEq(bodies[2].tool_rounds_unlimited, true);
      assertEq(bodies[2].tool_rounds, 32, "the number is kept for when Unlimited is off");
      await page.click("button[aria-label='Background tasks']");
      const tray = page.locator(live(".tasksPopover"));
      const task = tray.locator(live(".taskRow"), { hasText: "AI reply — Rename every page to AuthorYear" });
      await task.waitFor();
      assert((await task.innerText()).includes("Unlimited rounds"), "the row says why it is there");
      await task.locator('button[aria-label^="Stop AI reply"]').click();
      await until(async () => (await reply(7).innerText()).includes("(stopped)"), { what: "the reply ends stopped" });
      await task.waitFor({ state: "detached" });
      await page.waitForTimeout(300);
      assertEq(await goOn.count(), 0, "Stop is no limit: no Continue");
      assertNoProblems(page);
    } finally {
      release();
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PUT", body: { value: profile || {} } });
      await alice.api("/api/chats/home", { method: "PUT", body: { title: homeTitle || "", messages: [] } });
    }
  });

  await step("chat navigation: in the background the Connector takes a blocked fetch unasked; a reply's papers save to the library", async () => {
    const HID = "e2eHandoffBackground1";
    const handoff = { id: HID, host: "www.worldscientific.com", wall: "captcha", source: "doi:10.1142/e2e.bg" };
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [
      { id: "bg-q", role: "user", text: "Find papers on proximity junctions" },
      { id: "bg-a", role: "ai",
        text: "I read [Proximity effect in superconductors](https://arxiv.org/abs/2301.01234); see also "
          + "[A junction review](https://doi.org/10.1234/e2e.review). World Scientific asked for a bot check.",
        actions: [
          { kind: "fetch", tool: "fetch_paper", summary: "Fetched “2301.01234”", args: { source: "arXiv:2301.01234" },
            result: "Fetched PDF", url: "https://arxiv.org/pdf/2301.01234", title: "", pdf: true },
          { kind: "fetch", error: true, summary: "Needs your browser: www.worldscientific.com", tool: "fetch_paper",
            args: { source: handoff.source }, result: "error: blocked", handoff },
        ] },
    ] } });
    const { value: profile } = await alice.api("/api/prefs/profile");
    await alice.api("/api/prefs/profile", { method: "PUT", body: { value: { ...(profile || {}), fetchInBackground: true } } });
    let request = { ...handoff, url: "https://www.worldscientific.com/doi/10.1142/e2e.bg", pdf_url: "", detail: "",
      status: "waiting", watched: false, note: "", background: false, pages: 0, from_url: "" };
    const clips = [];
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    await ctx.addInitScript(() => {
      window.connectorAsked = [];
      window.addEventListener("message", (e) => {
        const d = e.data;
        if (d?.source !== "gamma-app") return;
        if (d.type === "connector-probe") {
          window.postMessage({ source: "gamma-connector", type: "connector-status", id: d.id, status: "ok" }, location.origin);
        } else if (d.type === "connector-tab") {
          window.connectorAsked.push({ do: d.do, background: !!d.background });
          const status = { open: "opened", show: "shown", close: "closed" }[d.do];
          window.postMessage({ source: "gamma-connector", type: "connector-tab", id: d.id, do: d.do, status }, location.origin);
        }
      });
    });
    await ctx.route(`**/api/ai/handoffs/${HID}**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/store")) return route.fulfill({ status: 404, json: { detail: "not held" } });
      if (path.endsWith("/stop")) request = { ...request, status: "dismissed" };
      return route.fulfill({ json: request });
    });
    // Background tasks lists the request while it waits, as GET /api/jobs
    // does (routers/jobs.py _waiting_papers), named by the title the model gave.
    await ctx.route((url) => url.pathname === "/api/jobs", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const res = await route.fetch();
      const { jobs = [], ...rest } = await res.json();
      const at = new Date().toISOString();
      const row = { id: `paper-${HID}`, kind: "paper-handoff", owner: "", workspace: "", title: "A junction behind a check",
        params: { request: HID, host: handoff.host, wall: "captcha", source: handoff.source, title: "A junction behind a check" },
        state: "running", progress: { phase: request.watched ? "connector" : "browser", item: handoff.host }, error: "",
        created_at: at, started_at: at, finished_at: "", artifact: null, downloaded: false, stoppable: true, stopping: false,
        readonly: true };
      return route.fulfill({ response: res, json: { ...rest, jobs: request.status === "waiting" ? [row, ...jobs] : jobs } });
    });
    // The server's side of saving is POST /api/clip (tests/test_clip.py): here it only records.
    await ctx.route("**/api/clip", (route) => {
      const body = route.request().postDataJSON();
      clips.push(body);
      return route.fulfill({ json: { block_id: `saved-${clips.length}`, doc_id: `doc-${clips.length}`,
        title: body.title, existed: false, folder: body.folder, labels: [], open_url: "/" } });
    });
    await ctx.route("**/api/library/preview*", (route) => route.fulfill({ status: 404, json: { detail: "no registry record" } }));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const card = page.locator(".chatHandoff");
      await card.getByText("www.worldscientific.com asked for a CAPTCHA or bot check").waitFor();
      await until(async () => (await page.evaluate(() => window.connectorAsked)).length > 0,
        { what: "the card hands the request to the Connector without a click" });
      assertEq(JSON.stringify(await page.evaluate(() => window.connectorAsked)), JSON.stringify([{ do: "open", background: true }]));
      request = { ...request, watched: true, background: true };
      await card.getByText("Gamma Connector is getting it in a tab of its own").waitFor({ timeout: 8000 });
      // The page wants the user: the card says so and offers the tab.
      request = { ...request, note: "check" };
      await card.getByText("The site is showing a bot check or CAPTCHA").waitFor({ timeout: 8000 });
      await card.locator("button.primary", { hasText: "Show the tab" }).click();
      await until(async () => (await page.evaluate(() => window.connectorAsked)).some((a) => a.do === "show"),
        { what: "the card asks to show the tab" });

      // Background tasks: the request's row, named by the paper, says the
      // Connector is on it and where; its Stop lets the request go and has
      // the Connector close its tab.
      await page.click("button[aria-label='Background tasks']");
      const row = page.locator(live(".tasksPopover .taskRow"), { hasText: "Get “A junction behind a check” in your browser" });
      await row.getByText("Gamma Connector is on it · www.worldscientific.com").waitFor({ timeout: 8000 });
      await row.locator('button[aria-label^="Stop Get"]').click();
      await until(async () => (await page.evaluate(() => window.connectorAsked)).some((a) => a.do === "close"),
        { what: "the Connector lets its tab go" });
      await row.waitFor({ state: "detached", timeout: 8000 });
      await page.click("button[aria-label='Background tasks']");
      // the card hears it on its next look: settled, nothing more to do there
      await card.getByText("Dismissed.").waitFor({ timeout: 8000 });

      // The reply's papers: the one it read, the blocked one, the one it links.
      const pill = page.getByRole("button", { name: /3 papers in this reply · Save to library/ });
      await pill.click();
      const list = page.getByRole("group", { name: "Papers in this reply" });
      await list.getByText("Proximity effect in superconductors").waitFor();
      // Nothing checked: the button names where, not "0 papers".
      assert(await list.getByRole("button", { name: "Save to library", exact: true }).isDisabled(), "nothing to save yet");
      await list.getByRole("checkbox", { name: "Proximity effect in superconductors" }).check();
      await list.getByRole("checkbox", { name: "A junction review" }).check();
      await list.getByRole("button", { name: "Save 2 papers to library" }).click();
      await until(async () => (await list.getByText("Saved", { exact: true }).count()) === 2, { what: "both rows say Saved" });
      assertEq(JSON.stringify(clips.map((c) => [c.arxiv_id, c.doi, c.pdf_url, c.source_url, c.title])), JSON.stringify([
        ["2301.01234", "", "https://arxiv.org/pdf/2301.01234", "https://arxiv.org/abs/2301.01234", "Proximity effect in superconductors"],
        ["", "10.1234/e2e.review", "", "https://doi.org/10.1234/e2e.review", "A junction review"],
      ]));
      assert(clips.every((c) => c.folder === "" && c.save_copy === true && !c.doc_id), "into the library root, stored");
      assertNoProblems(page, [/api\/library\/(lookup|preview)/, /status of 404/]);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PUT", body: { value: profile || {} } });
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  // Stop lets go of the paper requests the reply asked for (the server lets
  // them go too as the reply ends: backend/tests/test_fetch_handoff.py): the
  // card it waited on, and one an earlier round left under it, each stopped
  // as Background tasks' Stop does, with the Connector closing its tab; the
  // card under the stopped reply says so without asking, and nothing hands
  // the request to the Connector after.
  await step("chat navigation: Stop lets go of the reply's paper requests: each is stopped, its Connector tab closes, and its card under the reply reads dismissed", async () => {
    const live = { id: "e2eHandoffStopLive1", host: "www.science.org", wall: "captcha", source: "doi:10.1126/e2e.live" };
    const earlier = { id: "e2eHandoffStopEarly", host: "iopscience.iop.org", wall: "login", source: "doi:10.1088/e2e.early" };
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const { value: profile } = await alice.api("/api/prefs/profile");
    await alice.api("/api/prefs/profile", { method: "PUT", body: { value: { ...(profile || {}), fetchInBackground: true } } });
    const status = { [live.id]: "waiting", [earlier.id]: "waiting" };
    const stops = [], reads = [];
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = { push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")) };
              init.signal.addEventListener("abort", () => controller.error(new DOMException("Stopped", "AbortError")));
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
      window.connectorAsked = [];
      window.addEventListener("message", (e) => {
        const d = e.data;
        if (d?.source !== "gamma-app") return;
        if (d.type === "connector-probe") {
          window.postMessage({ source: "gamma-connector", type: "connector-status", id: d.id, status: "ok" }, location.origin);
        } else if (d.type === "connector-tab") {
          window.connectorAsked.push({ id: d.id, do: d.do });
          const answer = { open: "opened", show: "shown", close: "closed" }[d.do];
          window.postMessage({ source: "gamma-connector", type: "connector-tab", id: d.id, do: d.do, status: answer }, location.origin);
        }
      });
    });
    await ctx.route("**/api/ai/handoffs/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const id = decodeURIComponent(path.split("/")[4]);
      const handoff = id === live.id ? live : earlier;
      if (path.endsWith("/stop")) { stops.push(id); status[id] = "dismissed"; } else reads.push(id);
      return route.fulfill({ json: { ...handoff, url: `https://${handoff.host}/doi/x`, pdf_url: "", detail: "",
        status: status[id], watched: false, note: "", background: false, pages: 0, from_url: "" } });
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await input.fill("Read both papers");
      await input.press("Enter");
      await page.waitForFunction(() => !!window.chatStream);
      // an earlier round's blocked fetch, then the card the reply waits on
      await page.evaluate(({ live, earlier }) => {
        window.chatStream.push({ action: { kind: "fetch", error: true, summary: `Needs your browser: ${earlier.host}`,
          tool: "fetch_paper", args: { source: earlier.source }, result: "error: blocked", handoff: earlier } });
        window.chatStream.push({ handoff: { ...live, call_id: "f2", timeout: 300 } });
      }, { live, earlier });
      await page.locator(".chatHandoff").getByText("www.science.org asked for a CAPTCHA or bot check").waitFor();
      await page.getByRole("button", { name: "Stop generating", exact: true }).click();
      await until(() => stops.length === 2, { what: "both requests stopped" });
      assertEq(JSON.stringify([...stops].sort()), JSON.stringify([earlier.id, live.id].sort()), "the reply's two requests");
      await until(async () => (await page.evaluate(() => window.connectorAsked.filter((a) => a.do === "close").length)) === 2,
        { what: "the Connector lets both tabs go" });
      const card = page.locator(".chatHandoff");
      await card.getByText("Dismissed.").waitFor();
      assertEq(await card.count(), 1, "the card of the call that ran stays under the reply; the live one went with the wait");
      const readsAfter = reads.length, asked = await page.evaluate(() => window.connectorAsked.length);
      await page.waitForTimeout(1500);
      assertEq(await page.evaluate(() => window.connectorAsked.length), asked, "nothing is handed to the Connector after Stop");
      assertEq(reads.length, readsAfter, "the settled card asks the server nothing");
      // reloaded, the card reads the same
      await page.reload();
      await page.locator(".chatHandoff").getByText("Dismissed.").waitFor();
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PUT", body: { value: profile || {} } });
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  await step("chat navigation: a change waits on its approval card; allowing for the chat, declining and always allowing", async () => {
    const notesPage = await alice.api("/api/pages", { method: "POST", body: { title: "Approvals page" } });
    const block = await alice.api("/api/blocks", { method: "POST", body: { parent_id: notesPage.id, content: "Draft summary" } });
    const { value: profile } = await alice.api("/api/prefs/profile");
    // The defaults: reading is allowed, a note edit asks.
    const { agentPerms: _perms, ...rest } = profile || {};
    await alice.api("/api/prefs/profile", { method: "PUT", body: { value: rest } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatBodies = [];
      window.approvalAnswers = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/ai/chat")) {
          window.chatBodies.push(JSON.parse(init.body));
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        if (url.includes("/api/ai/approvals/")) {
          window.approvalAnswers.push({ id: decodeURIComponent(url.split("/").pop()), ...JSON.parse(init.body) });
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${notesPage.id}`);
    const push = (event) => page.evaluate((e) => window.chatStream.push(e), event);
    const finish = () => page.evaluate(() => window.chatStream.finish());
    const input = page.getByRole("combobox", { name: "Message AI" });
    const send = async (text, n) => {
      await input.fill(text);
      await input.press("Enter");
      await until(() => page.evaluate((count) => window.chatBodies.length === count, n), { what: `message ${n} is sent` });
      return page.evaluate(() => window.chatBodies.at(-1));
    };
    const card = page.locator(".chatApproval");
    const answers = () => page.evaluate(() => window.approvalAnswers);
    const edit = { block_id: block.id, mode: "append" };
    const editCard = (id) => ({ id, call_id: `c-${id}`, tool: "edit_block", perm: "block_edit", args: edit, timeout: 600,
      preview: { page_id: notesPage.id, title: "Approvals page", block_id: block.id, mode: "append",
        diff: [["ctx", "Draft summary"], ["ins", "\nThe key result."]] } });
    const edited = (approval) => ({ action: { kind: "edit", tool: "edit_block", summary: "Appended to a note in “Approvals page”",
      page_id: notesPage.id, block_id: block.id, mode: "append", title: "Approvals page", args: edit, result: "ok", approval } });
    try {
      await input.waitFor();
      await page.waitForLoadState("networkidle");

      // 1. The note edit waits on its card; "Allow in this chat" runs it.
      const first = await send("Add the key result to my notes", 1);
      assertEq(first.permissions.block_edit, "ask", "a note edit asks by default");
      assertEq(first.permissions.read, "allow");
      assertEq(JSON.stringify(first.granted), "[]");
      await push({ step: { id: "c-a1", tool: "edit_block", args: edit } });
      await push({ approval: editCard("a1") });
      await card.getByText("Add to a note in “Approvals page”").waitFor();
      assert((await card.innerText()).includes("Approval needed · Edit note blocks"), "the card names the permission");
      assertEq((await card.locator("ins").innerText()).trim(), "The key result.");
      await page.locator(".chatSteps").getByText("Waiting for your approval").waitFor();
      assertEq(await page.locator(".chatSteps .shimmerText").count(), 0, "nothing says work is under way while the card waits");
      if (flags.keep) {
        await card.screenshot({ path: `${server.dir}/approval-card.png`, animations: "disabled" });
        await page.locator(".chatPanel").screenshot({ path: `${server.dir}/approval-panel.png`, animations: "disabled" });
      }
      await card.getByRole("button", { name: "Allow in this chat", exact: true }).click();
      await card.getByText("Allowed. Gamma AI goes on…").waitFor();
      await page.locator(".chatSteps").getByText("Appending to a note…").waitFor();
      assertEq(JSON.stringify(await answers()), JSON.stringify([{ id: "a1", decision: "chat" }]));
      await push(edited("chat"));
      await until(async () => !(await card.count()), { what: "the card goes once the call ran" });
      await push({ delta: "Added it." });
      await finish();
      const chip = page.getByRole("button", { name: "Allowed in this chat: Edit note blocks. Ask again", exact: true });
      await chip.waitFor();
      if (flags.keep) await page.locator(".chatComposer").screenshot({ path: `${server.dir}/approval-granted.png`, animations: "disabled" });
      // A narrow chat: the send button stays inside the composer.
      const composer = page.locator(".chatComposer");
      await composer.evaluate((el) => { el.style.width = "200px"; });
      const inside = await page.evaluate(() => {
        const box = document.querySelector(".chatComposer").getBoundingClientRect();
        const sendBtn = document.querySelector('.chatComposer button[aria-label="Send"]').getBoundingClientRect();
        return sendBtn.right <= box.right;
      });
      if (flags.keep) await composer.screenshot({ path: `${server.dir}/approval-granted-narrow.png`, animations: "disabled" });
      await composer.evaluate((el) => { el.style.width = ""; });
      assert(inside, "the send button stays inside a narrow composer");

      // 2. The conversation's grant rides along; a read set to ask is declined.
      await page.locator('[title^="Chat settings"]').click();
      const popover = page.locator(".chatSettingsPop");
      await popover.getByRole("button", { name: /^Each tool/ }).click();
      await popover.getByRole("button", { name: "Fetch documents", exact: true }).click();
      await page.locator(".uiSelectMenu").getByRole("menuitemradio", { name: "Ask", exact: true }).click();
      await page.locator('[title^="Chat settings"]').click();
      const second = await send("Fetch the paper it cites", 2);
      assertEq(JSON.stringify(second.granted), JSON.stringify(["block_edit"]));
      assertEq(second.permissions.web_read, "ask");
      await push({ step: { id: "c-a2", tool: "fetch_paper", args: { source: "doi:10.1234/e2e.cited" } } });
      await push({ approval: { id: "a2", call_id: "c-a2", tool: "fetch_paper", perm: "web_read",
        args: { source: "doi:10.1234/e2e.cited" }, preview: {}, timeout: 600 } });
      await card.getByText("Fetch doi:10.1234/e2e.cited").waitFor();
      // Don't allow asks, optionally, what to do instead; Back returns to the choices.
      await card.getByRole("button", { name: "Don't allow", exact: true }).click();
      const instead = card.getByRole("textbox", { name: "Tell Gamma AI why, or what to do instead (optional)" });
      await instead.fill("Use the arXiv copy");
      await card.getByRole("button", { name: "Back", exact: true }).click();
      await card.getByRole("button", { name: "Allow once", exact: true }).waitFor();
      await card.getByRole("button", { name: "Don't allow", exact: true }).click();
      await instead.fill("Use the arXiv copy");
      if (flags.keep) await card.screenshot({ path: `${server.dir}/approval-decline.png`, animations: "disabled" });
      await instead.press("Enter");
      await card.getByText("Not allowed. Gamma AI goes on without it…").waitFor();
      assertEq(JSON.stringify((await answers())[1]), JSON.stringify({ id: "a2", decision: "deny", note: "Use the arXiv copy" }));
      await push({ action: { kind: "error", tool: "fetch_paper", summary: "Not allowed: fetch_paper", error: true,
        declined: true, approval: "deny", args: { source: "doi:10.1234/e2e.cited" }, result: "declined: the user did not allow this call" } });
      await push({ delta: "I left it unfetched." });
      await finish();
      await page.locator(".chatSteps").last().getByText("1 not allowed").waitFor();
      assertEq(await page.locator(".chatStepsFailed").count(), 0, "a declined call is not a failure");
      if (flags.keep) await page.locator(".chatPanel").screenshot({ path: `${server.dir}/approval-declined.png`, animations: "disabled" });

      // 3. Asking again for the chat, then "Always allow" sets it in Settings.
      await chip.click();
      await until(async () => !(await chip.count()), { what: "the chip goes once the chat asks again" });
      const third = await send("Add one more line", 3);
      assertEq(JSON.stringify(third.granted), "[]");
      await push({ step: { id: "c-a3", tool: "edit_block", args: edit } });
      await push({ approval: editCard("a3") });
      await card.getByRole("button", { name: "Always allow", exact: true }).click();
      await until(async () => (await alice.api("/api/prefs/profile")).value?.agentPerms?.notes?.block_edit === "allow",
        { what: "Always allow sets the notes chat's note editing to Allow" });
      assertEq(JSON.stringify((await answers()).map((a) => a.decision)), JSON.stringify(["chat", "deny", "always"]));
      await push(edited("always"));
      await push({ delta: "Done." });
      await finish();
      await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()));
      // The final save queues behind the reply's checkpoints (one of which
      // held the waiting card), so it can land after Stop goes.
      const saved = await until(async () => {
        const chat = await alice.api(`/api/chats/${notesPage.id}`);
        return chat.messages.every((m) => !m.partial) && chat;
      }, { what: "the finished reply is saved" });
      assert(saved.messages.every((m) => !m.approval), "a waiting card is never saved with the reply");
      assertEq(saved.messages.filter((m) => m.role === "ai").flatMap((m) => m.actions || []).map((a) => a.approval).join(),
        "chat,deny,always");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PUT", body: { value: profile || {} } });
      await alice.api(`/api/chats/${notesPage.id}`, { method: "PUT", body: { messages: [] } });
    }
  });

  // The review steps' account: its Editing / Reviewing mode and its chat model are its own. Made once.
  let reviewer = null;
  async function reviewAccount() {
    if (!reviewer) {
      await server.manage("create-user", "cn-reviewer", "cn-reviewer-pw");
      reviewer = await new Account(server, "cn-reviewer", "cn-reviewer-pw").login();
    }
    return reviewer;
  }
  // A browser on one of the review account's pages once `ready` (a selector) shows, its chat answered through
  // the server by a scripted stand-in model (scriptedModel), so the server's own rules decide what asks:
  // `say(text, calls, answer)` sends a message whose turn makes `calls` ([name, args], one after the other's
  // answer) and then answers `answer`; `answered(answer)` waits for that answer; `text(id)` reads a note.
  async function reviewChat(pageId, ready, { suggestTours = false } = {}) {
    const me = await reviewAccount();
    const model = await scriptedModel();
    const provider = (await me.api("/api/ai/providers", { method: "POST", body: { protocol: "openai",
      name: "Stand-in model", api_key: "e2e-review-only", base_url: model.base, models: "review-model" } }))
      .providers.find((p) => p.base_url === model.base);
    const ctx = await me.context(browser, { suggestTours });
    const close = async () => {
      await ctx.close();
      await me.api(`/api/ai/providers/${provider.id}`, { method: "DELETE" });
      await me.api("/api/prefs/ai-review", { method: "PUT", body: { value: false } });
      await me.api(`/api/chats/${pageId}`, { method: "PUT", body: { messages: [] } });
      await model.close();
    };
    try {
      await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
      const page = await openPage(ctx, `${server.base}/?ws=${me.ws}&page=${pageId}`);
      await page.locator(ready).first().waitFor();
      if (!(await page.locator(".dockWindow:has(.chatPanel)").count())) {
        await page.getByRole("button", { name: "View", exact: true }).click();
        await page.locator(".menuPopover .ctxMenuItem", { hasText: "AI Chat" }).click();
        await page.keyboard.press("Escape");
      }
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.waitFor();
      const say = async (text, calls, answer) => {
        model.turn(calls, answer);
        await input.fill(text);
        await input.press("Enter");
      };
      const answered = (answer) => page.locator(".chatBubble.ai", { hasText: answer }).waitFor({ timeout: 15000 });
      const text = async (id) => (await me.api(`/api/blocks/${id}`)).content;
      return { me, model, page, say, answered, text, close };
    } catch (err) {
      await close();
      throw err;
    }
  }

  await step("chat navigation: in Editing a note edit waits on its card and lands as written, no diff in the note; its row in the reply shows the diff there, until × or Esc hides it", async () => {
    const me = await reviewAccount();
    const notesPage = await me.api("/api/pages", { method: "POST", body: { title: "Editing page" } });
    const note = await me.api("/api/blocks", { method: "POST", body: { parent_id: notesPage.id, content: "The cavity has a Q of 1e6." } });
    const row = `.blockRowWrap[data-block-id="${note.id}"]`;
    const chat = await reviewChat(notesPage.id, row);
    const { page } = chat;
    const diff = page.locator(`${row} .mdDiffView`);
    const rendered = async () => (await page.locator(`${row} .blockRendered`).innerText()).trim();
    try {
      assertEq((await page.locator(".reviewModeBtn").innerText()).trim(), "Editing", "Editing by default");
      await chat.say("Tighten the note", [["edit_block", { block_id: note.id, mode: "patch", find: "has", content: "had" }]],
        "Tightened it.");
      const card = page.locator(".chatApproval");
      await card.getByRole("button", { name: "Allow once", exact: true }).click({ timeout: 15000 });
      // (the card's answered line shows only until the reply ends, which here is at once: the approval step reads it)
      await chat.answered("Tightened it.");
      await until(async () => (await rendered()) === "The cavity had a Q of 1e6.", { what: "the allowed edit lands" });
      assertEq(await diff.count(), 0, "allowed on its card, it is drawn as written");
      assertEq(await page.locator(`${row} .reviewBtns`).count(), 0, "nothing left to decide");
      const change = page.locator(".chatChanges", { hasText: "Changed in your notes" }).locator(".chatChange");
      assertEq(await change.locator(".chatChangeTag").count(), 0, "it stands: no suggestion");
      // Its row shows it where it landed: struck where the old word stood, the new one tinted; × hides it.
      await change.locator(".chatChangeLink").click();
      await page.locator(`${row} .mdDiffView del.mdDiff`, { hasText: "has" }).waitFor();
      assertEq(await page.locator(`${row} .mdDiffView ins.mdDiff`).innerText(), "had");
      if (flags.keep) await page.locator(".blockList").screenshot({ path: `${server.dir}/shown-change.png`, animations: "disabled" });
      await page.locator(row).getByRole("button", { name: "Hide the change", exact: true }).click();
      await until(async () => !(await diff.count()), { what: "× hides it" });
      assertEq(await rendered(), "The cavity had a Q of 1e6.");
      // and again: Esc hides it, and so does a press outside it
      await change.locator(".chatChangeLink").click();
      await diff.waitFor();
      await page.keyboard.press("Escape");
      await until(async () => !(await diff.count()), { what: "Esc hides it" });
      await change.locator(".chatChangeLink").click();
      await diff.waitFor();
      await page.getByRole("combobox", { name: "Message AI" }).click();
      await until(async () => !(await diff.count()), { what: "a press outside it hides it" });
      assertEq(await chat.text(note.id), "The cavity had a Q of 1e6.", "showing a change changes nothing");
      assertNoProblems(page);
    } finally {
      await chat.close();
    }
  });

  await step("chat navigation: in Reviewing, chosen in the page header's menu, the chat's note changes are made without a card and stay suggestions where they landed, through a reload, until ✓ or ✗ — a deleted note struck at its place; the menu counts them, steps to them (a deleted note under a folded one unfolded for), each flashing, accepts or rejects them all", async () => {
    const me = await reviewAccount();
    const notesPage = await me.api("/api/pages", { method: "POST", body: { title: "Reviewing page" } });
    const add = (content, prev, extra = {}) => me.api("/api/blocks", { method: "POST",
      body: { parent_id: notesPage.id, content, ...(prev ? { before: prev.position } : {}), ...extra } });
    const a = await add("Alpha has a typo.");
    // folded, over a note the chat deletes
    const b = await add("Beta note to tidy.", a, { properties: { collapsed: true } });
    const c = await add("Gamma note to drop.", b);
    const d = await me.api("/api/blocks", { method: "POST", body: { parent_id: b.id, content: "Delta under beta." } });
    // The guide's hint on the first suggestion (docs/dev/onboarding.md): every other guide settled, so it is the load's one offer.
    const settled = Object.fromEntries(Object.values(TOURS).filter((t) => t.id !== "note-review")
      .map((t) => [t.id, { state: "dismissed", version: t.version }]));
    await me.api("/api/prefs/profile", { method: "PATCH", body: { set: { tourProgress: settled, suggestTours: true } } });
    const chat = await reviewChat(notesPage.id, `.blockRowWrap[data-block-id="${c.id}"]`, { suggestTours: true });
    const { page } = chat;
    const row = (block) => page.locator(`.blockRowWrap[data-block-id="${block.id}"]`);
    const inserted = (block, words) => row(block).locator(".mdDiffView ins.mdDiff", { hasText: words });
    const rendered = async (block) => (await row(block).locator(".blockRendered").innerText()).trim();
    const struck = page.locator(`.aiDeletedWrap[data-deleted-id="${c.id}"]`);
    const struckUnder = page.locator(`.aiDeletedWrap[data-deleted-id="${d.id}"]`);
    // a row a step of the menu landed on flashes, as a landing does (App's flashingId)
    const flashed = (where) => where.locator(".blockRow.landed").waitFor({ timeout: 5000 });
    const accept = (where) => where.getByRole("button", { name: "Accept", exact: true });
    const reject = (where) => where.getByRole("button", { name: "Reject", exact: true });
    const buttons = page.locator(".blockList .reviewBtns");
    const mode = page.locator(".reviewModeBtn");
    const menu = page.getByRole("menu", { name: "Reviewing" });
    const fromMenu = async (name) => {
      if (!(await menu.count())) await mode.click();
      await menu.getByRole("menuitem", { name, exact: true }).click();
    };
    // the row a step of the menu landed on: the notes' focused row, as a jump to a note leaves it
    const focused = (block) => row(block).locator(".blockRow.focused").count();
    try {
      // The header's button: Editing, and Reviewing from its menu, the account's.
      await mode.click();
      await page.getByRole("menuitemradio", { name: /^Reviewing/ }).click();
      await until(async () => (await me.api("/api/prefs/ai-review")).value === true, { what: "Reviewing is the account's" });
      assertEq((await mode.innerText()).trim(), "Reviewing");

      // 1. Two edits and two deletions: made at once with no card, each drawn where it landed with ✓ and ✗,
      //    the deleted note struck through at the place it had (the one under the folded note out of sight);
      //    the reply's rows say they are suggestions.
      await chat.say("Tidy my notes", [
        ["edit_block", { block_id: a.id, mode: "patch", find: "has", content: "had" }],
        ["edit_block", { block_id: b.id, mode: "patch", find: "to tidy", content: "tidied" }],
        ["delete_block", { block_id: c.id }],
        ["delete_block", { block_id: d.id }],
      ], "Tidied them.");
      await chat.answered("Tidied them.");
      assertEq(await page.locator(".chatApproval").count(), 0, "nothing asked");
      await row(a).locator(".mdDiffView del.mdDiff", { hasText: "has" }).waitFor();
      assertEq(await row(a).locator(".mdDiffView ins.mdDiff").innerText(), "had");
      await inserted(b, "tidied").waitFor();
      await struck.waitFor();
      assertEq((await struck.locator(".aiDeletedText").innerText()).trim(), "Gamma note to drop.");
      assertEq(await struck.evaluate((el) => el.previousElementSibling?.getAttribute("data-block-id")), b.id, "struck where it stood");
      assertEq(await buttons.count(), 3, "each in sight with its ✓ and ✗");
      assertEq(await struckUnder.count(), 0, "the note deleted under the folded one is folded away with it");
      const who = await accept(row(a)).getAttribute("title");
      assert(who.includes("Gamma AI") && !who.includes("cn-reviewer"), `its ✓ names the agent, not the viewer: ${who}`);
      await page.waitForSelector('[data-guide-offer="note-review"] .guideCard');
      assertEq(await page.locator('[data-guide="notes.review"][data-guide-active]').count(), 1, "the hint points at a suggestion's buttons");
      await page.getByRole("button", { name: "Got it", exact: true }).click();
      assertEq(await guideProgress(page, "cn-reviewer", "note-review"), "done");
      const rows = page.locator(".chatChanges", { hasText: "Changed in your notes" }).locator(".chatChange");
      await until(async () => (await rows.filter({ hasText: "Suggestion" }).count()) === 4, { what: "the reply's rows are suggestions" });
      if (flags.keep) await page.locator(".blockList").screenshot({ path: `${server.dir}/suggestions.png`, animations: "disabled" });

      // 2. A reload draws them again, as the journal holds them; the menu counts them and steps through them in
      //    the page's order, each row it lands on flashing; the deleted note under the folded one is reached, its
      //    parent unfolded for it.
      await page.reload();
      await inserted(a, "had").waitFor();
      await inserted(b, "tidied").waitFor();
      await struck.waitFor();
      assertEq(await struckUnder.count(), 0, "folded again after the reload");
      await mode.click();
      await menu.getByText("4 suggestions on this page", { exact: true }).waitFor();
      if (flags.keep) await page.screenshot({ path: `${server.dir}/review-menu.png`, animations: "disabled" });
      await fromMenu("Next suggestion");
      await until(async () => (await focused(a)) === 1 && !(await focused(b)), { what: "Next lands on the first" });
      await flashed(row(a));
      await fromMenu("Next suggestion");
      await until(async () => (await focused(b)) === 1, { what: "and then the second" });
      await flashed(row(b));
      await fromMenu("Next suggestion");
      await flashed(struckUnder);
      assertEq((await struckUnder.locator(".aiDeletedText").innerText()).trim(), "Delta under beta.");
      await until(() => struckUnder.evaluate((el) => {
        const r = el.getBoundingClientRect(), list = el.closest(".blockList").getBoundingClientRect();
        return r.top >= list.top && r.bottom <= list.bottom;
      }), { what: "the struck row under the unfolded note scrolled into view" });
      await page.keyboard.press("Escape");

      // 3. ✓ keeps an edit as written, and its row in the reply with it; ✗ takes one back; ✗ on the struck note
      //    puts it back.
      await accept(row(a)).click();
      await until(async () => !(await row(a).locator(".mdDiffView, .reviewBtns").count()), { what: "accepted, it is drawn as written" });
      assertEq(await rendered(a), "Alpha had a typo.");
      assertEq(await chat.text(a.id), "Alpha had a typo.");
      await until(async () => (await rows.filter({ hasText: "Suggestion" }).count()) === 3, { what: "its row in the reply is decided too" });
      await reject(row(b)).click();
      await until(async () => (await chat.text(b.id)) === "Beta note to tidy.", { what: "rejected, the edit is taken back" });
      await until(async () => !(await row(b).locator(".mdDiffView, .reviewBtns").count()) && (await rendered(b)) === "Beta note to tidy.",
        { what: "and drawn no more" });
      await reject(struck).click();
      await until(async () => !(await struck.count()) && (await row(c).count()) === 1, { what: "the deleted note is back" });
      assertEq(await rendered(c), "Gamma note to drop.");
      await reject(struckUnder).click();
      await until(async () => !(await struckUnder.count()) && (await row(d).count()) === 1, { what: "and the one under the other" });
      assertEq(await buttons.count(), 0, "nothing left to decide");

      // 4. Accept all keeps the page's suggestions; Reject all takes them back.
      await chat.say("Once more", [
        ["edit_block", { block_id: a.id, mode: "patch", find: "typo", content: "slip" }],
        ["edit_block", { block_id: b.id, mode: "patch", find: "to tidy", content: "tidied" }],
      ], "Changed both.");
      await chat.answered("Changed both.");
      await inserted(a, "slip").waitFor();
      await inserted(b, "tidied").waitFor();
      await mode.click();
      await menu.getByText("2 suggestions on this page", { exact: true }).waitFor();
      await fromMenu("Accept all");
      await until(async () => !(await buttons.count()), { what: "Accept all decides them" });
      assertEq(JSON.stringify([await chat.text(a.id), await chat.text(b.id)]), JSON.stringify(["Alpha had a slip.", "Beta note tidied."]));
      await mode.click();
      await menu.getByRole("menuitemradio", { name: /^Editing/ }).waitFor();
      assertEq(await menu.getByRole("menuitem", { name: "Accept all", exact: true }).count(), 0, "none left to count");
      await page.keyboard.press("Escape");
      await chat.say("And again", [
        ["edit_block", { block_id: a.id, mode: "patch", find: "slip", content: "flaw" }],
        ["edit_block", { block_id: b.id, mode: "patch", find: "tidied", content: "tidied up" }],
      ], "Changed them again.");
      await chat.answered("Changed them again.");
      await inserted(a, "flaw").waitFor();
      await inserted(b, "up").waitFor();
      await fromMenu("Reject all");
      await until(async () => !(await buttons.count()), { what: "Reject all decides them" });
      await until(async () => JSON.stringify([await chat.text(a.id), await chat.text(b.id)])
        === JSON.stringify(["Alpha had a slip.", "Beta note tidied."]), { what: "Reject all takes them back" });

      // Back to Editing from the menu.
      await mode.click();
      await page.getByRole("menuitemradio", { name: /^Editing/ }).click();
      await until(async () => (await me.api("/api/prefs/ai-review")).value === false, { what: "Editing again" });
      assertNoProblems(page);
    } finally {
      await chat.close();
      await me.api("/api/prefs/profile", { method: "PATCH", body: { set: { suggestTours: false } } });
    }
  });

  await step("chat navigation: in Reviewing Gamma AI's highlight and text box are made without a card and framed on their PDF pages with ✓ and ✗; the header's Next lands on each on its page; with the pen armed a press on them draws nothing, and ✗ takes the highlight back", async () => {
    const me = await reviewAccount();
    const up = await me.upload("/api/uploads", makePdf([["Reviewed paper", "page one"], ["Page two"], ["Page three", "a passage to mark"]]),
      "reviewed.pdf", "application/pdf");
    const paper = (await me.api(`/api/blocks/by-doc/${up.doc_id}`, { method: "POST",
      body: { default_title: "Reviewed paper", source_url: up.source_url } })).id;
    await me.api("/api/prefs/ai-review", { method: "PUT", body: { value: true } });
    const chat = await reviewChat(paper, '.pdfViewer [data-page="1"] .textLayer span');
    const { page } = chat;
    const layer = page.locator('.pdfPageWrap[data-page="3"] .reviewLayer');
    const marks = () => page.locator('.pdfViewer [data-page="3"] [data-hl-id]').count();
    const strokes = () => page.locator('.pdfViewer [data-page="3"] .inkLayer path').count();
    // whether the frame of the suggestion on PDF page `n` is in the viewer's sight
    const inSight = (n) => page.evaluate((n) => {
      const viewer = document.querySelector(".viewerWrap:not(.pdfHidden) .pdfViewer");
      const frame = viewer?.querySelector(`.pdfPageWrap[data-page="${n}"] .reviewObjectFrame`);
      if (!frame) return false;
      const v = viewer.getBoundingClientRect(), f = frame.getBoundingClientRect();
      return f.bottom > v.top && f.top < v.bottom;
    }, n);
    const mode = page.locator(".reviewModeBtn");
    const menu = page.getByRole("menu", { name: "Reviewing" });
    try {
      await chat.say("Mark the passage and remark on page two", [
        ["highlight", { page_id: paper, pdf_page: 3, quote: "a passage to mark" }],
        ["add_text_box", { page_id: paper, pdf_page: 2, text: "A remark on page two", at: [0.1, 0.1] }],
      ], "Marked it.");
      await chat.answered("Marked it.");
      assertEq(await page.locator(".chatApproval").count(), 0, "nothing asked");
      // Next in the header's menu lands on each where it shows, on its PDF page (a page out of sight lays out
      // its layers as it comes near, the frame with them).
      await page.locator(".viewerWrap:not(.pdfHidden) .pdfViewer").evaluate((v) => { v.scrollTop = 0; });
      await until(async () => !(await inSight(2)) && !(await inSight(3)), { what: "the PDF at its first page" });
      if (!(await mode.count())) {
        await page.getByRole("button", { name: "View", exact: true }).click();
        await page.locator(".menuPopover").getByRole("menuitemcheckbox", { name: "Notes" }).click();
        await page.keyboard.press("Escape");
      }
      await mode.click();
      await menu.getByText("2 suggestions on this page", { exact: true }).waitFor();
      const landed = async (what) => until(async () => ((await inSight(2)) ? 2 : 0) + ((await inSight(3)) ? 3 : 0), { what });
      await menu.getByRole("menuitem", { name: "Next suggestion", exact: true }).click();
      const first = await landed("Next lands on the first on its PDF page");
      assert(first === 2 || first === 3, `one of them in sight, not both: ${first}`);
      await menu.getByRole("menuitem", { name: "Next suggestion", exact: true }).click();
      await until(async () => (await inSight(5 - first)) && !(await inSight(first)), { what: "and Next on the other, on its page" });
      await page.keyboard.press("Escape");
      await layer.scrollIntoViewIfNeeded();
      await until(async () => (await marks()) > 0, { what: "the highlight on its page" });
      assertEq(await layer.locator(".reviewBtns").getByRole("button").count(), 2, "its ✓ and ✗ by the frame");
      if (flags.keep) await page.screenshot({ path: `${server.dir}/suggested-highlight.png`, animations: "disabled" });
      // With the pen armed, a press on the buttons is theirs, never a stroke.
      await page.click("button[aria-label='Handwriting tools']");
      await page.waitForSelector(".pdfInkBar .inkToolBtn.modeActive .inkToolInk");
      await layer.getByRole("button", { name: "Reject", exact: true }).click();
      await until(async () => !(await layer.locator(".reviewObjectFrame").count()) && !(await marks()),
        { what: "rejected, the highlight goes from the page" });
      await page.waitForTimeout(300); // (a stroke would be saved by now)
      assertEq(await strokes(), 0, "the press drew nothing");
      await page.click("button[aria-label='Handwriting tools']");
      assertNoProblems(page);
    } finally {
      await chat.close();
    }
  });

  await step("chat navigation: on a page its account set to Reading the chat's note edit is refused, with no card to allow it and nothing drawn", async () => {
    const me = await reviewAccount();
    const notesPage = await me.api("/api/pages", { method: "POST", body: { title: "Reading page" } });
    const note = await me.api("/api/blocks", { method: "POST", body: { parent_id: notesPage.id, content: "A note only read." } });
    await me.api(`/api/pages/${notesPage.id}/reading`, { method: "PUT", body: { on: true } });
    const row = `.blockRowWrap[data-block-id="${note.id}"]`;
    const chat = await reviewChat(notesPage.id, row);
    const { page } = chat;
    try {
      assertEq(await page.locator(".reviewModeBtn").getAttribute("aria-label"), "Reading", "the header says Reading");
      // In Editing this edit would wait on its card (the step above); on a Reading page nothing asks.
      await chat.say("Fix the note", [["edit_block", { block_id: note.id, mode: "patch", find: "only read", content: "rewritten" }]],
        "That page is set to Reading.");
      await chat.answered("That page is set to Reading.");
      assertEq(await page.locator(".chatApproval").count(), 0, "nothing asked");
      assertEq(await chat.text(note.id), "A note only read.", "the note as it was");
      assertEq(await page.locator(`${row} .mdDiffView, ${row} .reviewBtns`).count(), 0, "nothing drawn on it");
      assertEq(await page.locator(".chatChanges").count(), 0, "the reply lists no change");
      assertNoProblems(page);
    } finally {
      await chat.close();
      await me.api(`/api/pages/${notesPage.id}/reading`, { method: "PUT", body: { on: false } });
    }
  });

  await step("chat navigation: the agent's note changes revert from their rows — at once, or after asking when the note changed since", async () => {
    const notesPage = await alice.api("/api/pages", { method: "POST", body: { title: "Revert page" } });
    const one = await alice.api("/api/blocks", { method: "POST", body: { parent_id: notesPage.id, content: "First draft" } });
    const two = await alice.api("/api/blocks", { method: "POST", body: { parent_id: notesPage.id, content: "Second draft", before: one.position } });
    // What the agent's edit_block calls wrote, and what their actions recorded.
    const edited = async (block, before, after) => {
      await alice.api(`/api/blocks/${block.id}`, { method: "PUT", body: { content: after } });
      return { kind: "edit", tool: "edit_block", mode: "replace", page_id: notesPage.id, block_id: block.id,
        title: "Revert page", summary: "Edited a note in “Revert page”", args: { block_id: block.id },
        result: `ok — block [${block.id}] updated`, revert: { before, after } };
    };
    const actions = [await edited(one, "First draft", "First draft, improved by AI"),
      await edited(two, "Second draft", "Second draft, improved by AI")];
    // The user rewrote the agent's words in the second note since.
    await alice.api(`/api/blocks/${two.id}`, { method: "PUT", body: { content: "Second draft, improved by me" } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatBodies = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          window.chatBodies.push(JSON.parse(init.body));
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${notesPage.id}`);
    const input = page.getByRole("combobox", { name: "Message AI" });
    const send = async (text, n) => {
      await input.fill(text);
      await input.press("Enter");
      await until(() => page.evaluate((count) => window.chatBodies.length === count && !!window.chatStream, n), { what: `message ${n} is sent` });
    };
    const noteText = (id) => alice.api(`/api/blocks/${id}`).then((b) => b.content);
    try {
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await send("Improve both notes", 1);
      await page.evaluate((list) => {
        for (const action of list) window.chatStream.push({ action });
        window.chatStream.push({ delta: "Improved both notes." });
        window.chatStream.finish();
        window.chatStream = null;
      }, actions);
      const changes = page.locator(".chatChanges", { hasText: "Changed in your notes · 2" });
      await changes.waitFor();
      await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()));
      assertEq(await changes.getByRole("button", { name: "Undo…" }).count(), 1, "two changes offer Undo…");
      const rows = changes.locator(".chatChange");
      // A change nobody touched since goes back at once, on the open page too.
      await rows.nth(0).getByRole("button", { name: "Undo this change" }).click();
      await rows.nth(0).filter({ hasText: "Undone" }).waitFor();
      assertEq(await noteText(one.id), "First draft");
      await page.locator(".blockRow", { hasText: "First draft" }).filter({ hasNotText: "improved" }).waitFor();
      assertEq(await changes.getByRole("button", { name: "Undo…" }).count(), 0, "one change left: no Undo…");
      // A reverted change redoes from the same row, and reverts again.
      await rows.nth(0).getByRole("button", { name: "Redo this change" }).click();
      await rows.nth(0).getByRole("button", { name: "Undo this change" }).waitFor();
      assertEq(await rows.nth(0).filter({ hasText: "Undone" }).count(), 0, "a redone change is not marked");
      assertEq(await noteText(one.id), "First draft, improved by AI");
      await page.locator(".blockRow", { hasText: "First draft, improved by AI" }).waitFor();
      await rows.nth(0).getByRole("button", { name: "Undo this change" }).click();
      await rows.nth(0).getByRole("button", { name: "Redo this change" }).waitFor();
      assertEq(await noteText(one.id), "First draft");
      // One the user changed since asks first and shows what forcing it does.
      await rows.nth(1).getByRole("button", { name: "Undo this change" }).click();
      const ask = changes.locator(".chatRevertAsk");
      await ask.filter({ hasText: "The note was changed since." }).waitFor();
      assert((await ask.locator("del").innerText()).includes("improved by me"), "the diff shows the user's words going");      assertEq(await noteText(two.id), "Second draft, improved by me", "nothing is written before the user decides");
      // The page set to Reading meanwhile (from another tab): forcing is held there, and says why; lifted, it is offered again.
      const force = ask.getByRole("button", { name: "Undo anyway" });
      await alice.api(`/api/pages/${notesPage.id}/reading`, { method: "PUT", body: { on: true } });
      await until(async () => (await force.isDisabled()) && (await force.getAttribute("title") || "").includes("Reading"),
        { what: "Undo anyway held on a page set to Reading" });
      await alice.api(`/api/pages/${notesPage.id}/reading`, { method: "PUT", body: { on: false } });
      await until(() => force.isEnabled(), { what: "and offered again once Reading is lifted" });
      await force.click();
      await rows.nth(1).filter({ hasText: "Undone" }).waitFor();
      assertEq(await ask.count(), 0);
      assertEq(await noteText(two.id), "Second draft");
      // The conversation keeps the marks, and the next request tells the model.
      const saved = await until(async () => {
        const chat = await alice.api(`/api/chats/${notesPage.id}`);
        const marks = chat.messages.find((m) => m.role === "ai")?.actions?.map((a) => !!a.reverted) || [];
        return marks.length === 2 && marks.every(Boolean) && chat;
      }, { what: "the reverts are saved with the reply" });
      assert(saved.messages.find((m) => m.role === "ai").actions.every((a) => a.revert), "the saved actions keep what reverting needs");
      await send("Thanks", 2);
      const history = await page.evaluate(() => window.chatBodies.at(-1).history);
      const sent = history.find((m) => m.role === "ai").actions;
      assert(sent.every((a) => a.reverted && !("revert" in a)), "the replay carries the marks, not the texts");
      await page.evaluate(() => { window.chatStream.push({ delta: "You're welcome." }); window.chatStream.finish(); });
      await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()));
      assertNoProblems(page, ["POST /api/ai/revert -> 409"]); // the row's question, answered above
    } finally {
      await ctx.close();
      await alice.api(`/api/chats/${notesPage.id}`, { method: "PUT", body: { messages: [] } });
    }
  });

  await step("chat navigation: deleting a folder asks by default with every answer, Allow once in red, and its row puts the folder back with its pages filed", async () => {
    const name = "E2E doomed folder";
    const folder = await alice.folder(name);
    const filed = await alice.api("/api/pages", { method: "POST", body: { title: "Doomed folder page" } });
    await alice.file(filed.id, { folders: [name] });
    const { position, properties } = await alice.api(`/api/blocks/${folder}`);
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const { value: profile } = await alice.api("/api/prefs/profile");
    // The defaults: Delete folders and labels asks.
    const { agentPerms: _perms, ...rest } = profile || {};
    await alice.api("/api/prefs/profile", { method: "PUT", body: { value: rest } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatBodies = [];
      window.approvalAnswers = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/ai/chat")) {
          window.chatBodies.push(JSON.parse(init.body));
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        if (url.includes("/api/ai/approvals/")) {
          window.approvalAnswers.push({ id: decodeURIComponent(url.split("/").pop()), ...JSON.parse(init.body) });
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    const push = (event) => page.evaluate((e) => window.chatStream.push(e), event);
    const input = page.getByRole("combobox", { name: "Message AI" });
    const card = page.locator(".chatApproval");
    // The folder as the library listing shows it (list or grid).
    const listed = page.locator(".fileList, .fileGrid").getByText(name, { exact: true });
    const gone = async () => { try { await alice.api(`/api/blocks/${folder}`); return false; } catch (e) { return e.status === 404; } };
    const filedIn = async () => (await alice.api(`/api/blocks/${filed.id}`)).properties?.folders || [];
    // The deletion as the library chat's saved reply keeps it, once `reverted` is as wanted.
    const savedAs = (reverted) => until(async () => {
      const chat = await alice.api("/api/chats/home");
      const action = chat.messages.find((m) => m.role === "ai")?.actions?.find((a) => a.tool === "delete_folder");
      return action && !!action.reverted === reverted && action.revert?.tree === "folders";
    }, { what: `the saved reply marks the deletion ${reverted ? "reverted" : "not reverted"}` });
    const args = { folder: name };
    try {
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await listed.first().waitFor();
      await input.fill("Delete the doomed folder");
      await input.press("Enter");
      await until(() => page.evaluate(() => window.chatBodies.length === 1 && !!window.chatStream), { what: "the message is sent" });
      const sent = await page.evaluate(() => window.chatBodies[0]);
      assertEq(sent.permissions.organize_delete, "ask", "deleting folders asks by default");
      assertEq(sent.permissions.organize, "ask");

      // The card: the four answers, Allow once in red.
      await push({ step: { id: "c-d1", tool: "delete_folder", args } });
      await push({ approval: { id: "d1", call_id: "c-d1", tool: "delete_folder", perm: "organize_delete", args, timeout: 600,
        preview: { title: name, diff: [["del", name]], subfolders: [], subfolder_count: 0, pages: ["Doomed folder page"],
          page_count: 1, chats: 0, chat_folders: [], chat_folder_count: 0 } } });
      await card.getByText(`Delete the folder “${name}”`).waitFor();
      assert((await card.innerText()).includes("Approval needed · Delete folders and labels"), "the card names the permission");
      assertEq(await card.locator(".chatApprovalNote").innerText(), "1 page leaves it and stays in your library: Doomed folder page");
      assertEq((await card.locator("del").innerText()).trim(), name);
      assertEq(await card.getByRole("button", { name: "Allow in this chat", exact: true }).count(), 1);
      assertEq(await card.getByRole("button", { name: "Always allow", exact: true }).count(), 1);
      assertEq(await card.getByRole("button", { name: "Don't allow", exact: true }).count(), 1);
      const once = card.getByRole("button", { name: "Allow once", exact: true });
      assert((await once.getAttribute("class")).split(" ").includes("danger"), "Allow once is the red button of a deletion");
      if (flags.keep) await card.screenshot({ path: `${server.dir}/approval-delete-folder.png`, animations: "disabled" });
      await once.click();
      await card.getByText("Allowed. Gamma AI goes on…").waitFor();
      await page.locator(".chatSteps").getByText(`Deleting the folder ${name}…`).waitFor();
      assertEq(JSON.stringify(await page.evaluate(() => window.approvalAnswers)), JSON.stringify([{ id: "d1", decision: "once" }]));

      // The deletion the tool made (DELETE /api/folders runs the same ops.delete_tree), and its row.
      const deleted = await alice.api(`/api/folders/${folder}`, { method: "DELETE" });
      assertEq(JSON.stringify(deleted.pages), JSON.stringify([filed.id]));
      await push({ action: { kind: "delete", tool: "delete_folder", block_id: folder, title: name, count: 1, chats: 0,
        summary: `Deleted the folder “${name}”`, args, approval: "once",
        result: `ok — deleted the folder "${name}"; its 1 page stays in the library, filed in their other folders or at the library root. The user can revert it from the reply.`,
        revert: { tree: "folders", blocks: [[folder, "folders", position, name, JSON.stringify(properties || {})]],
          pages: { [filed.id]: [folder] } } } });
      await until(async () => !(await card.count()), { what: "the card goes once the call ran" });
      await push({ delta: "Deleted the folder; its page stays in your library." });
      await page.evaluate(() => window.chatStream.finish());
      const changes = page.locator(".chatChanges", { hasText: "Changed in your library · 1" });
      await changes.waitFor();
      await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()));
      const row = changes.locator(".chatChange");
      assertEq(await row.locator(".chatChangeText").innerText(), `Deleted the folder ${name}; its 1 page stays in your library`);
      assertEq(await page.getByRole("button", { name: "Undo…" }).count(), 0, "one change: its row's button, no dialog");
      await until(async () => !(await listed.count()), { what: "the reply's change reloads the listing" });

      // Undo puts the folder back under its id and files its page again; redo deletes it again.
      await row.getByRole("button", { name: "Undo this change" }).click();
      await row.filter({ hasText: "Undone" }).waitFor();
      const back = await alice.api(`/api/blocks/${folder}`);
      assertEq(JSON.stringify([back.content, back.page_id, back.parent_id, back.position]),
        JSON.stringify([name, "folders", "folders", position]));
      assertEq(JSON.stringify(await filedIn()), JSON.stringify([folder]));
      await listed.first().waitFor(); // the library listing reads it again
      await savedAs(true);
      await row.getByRole("button", { name: "Redo this change" }).click();
      await row.getByRole("button", { name: "Undo this change" }).waitFor();
      assertEq(await row.filter({ hasText: "Undone" }).count(), 0, "a redone change is not marked");
      assert(await gone(), "the redo deletes the folder again");
      assertEq((await filedIn()).length, 0, "and takes it off its page");
      await until(async () => !(await listed.count()), { what: "the listing loses the folder again" });
      await savedAs(false);
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PUT", body: { value: profile || {} } });
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
      if (!(await gone())) await alice.api(`/api/folders/${folder}`, { method: "DELETE" });
    }
  });

  await step("chat navigation: Undo… takes back the ticked changes of several replies, newest first, library and notes alike, and stops at one that asks", async () => {
    const notesPage = await alice.api("/api/pages", { method: "POST", body: { title: "Dialog page" } });
    const note = await alice.api("/api/blocks", { method: "POST", body: { parent_id: notesPage.id, content: "Dialog draft" } });
    const renamed = await alice.api("/api/pages", { method: "POST", body: { title: "Dialog before" } });
    const doomed = await alice.api("/api/pages", { method: "POST", body: { title: "Dialog doomed" } });
    // What the agent's calls wrote, and what their actions recorded; the user rewrote the note since.
    await alice.api(`/api/blocks/${renamed.id}`, { method: "PUT", body: { content: "Dialog after" } });
    await alice.api(`/api/blocks/${note.id}`, { method: "PUT", body: { content: "Dialog draft, improved by me" } });
    await alice.api(`/api/blocks/${doomed.id}`, { method: "DELETE" });
    const rename = { kind: "rename", tool: "rename_page", page_id: renamed.id, title: "Dialog before", from: "Dialog before",
      to: "Dialog after", summary: "Renamed “Dialog before” → “Dialog after”",
      revert: { pages: [[renamed.id, "title", "Dialog before", "Dialog after"]] } };
    const edit = { kind: "edit", tool: "edit_block", mode: "replace", page_id: notesPage.id, block_id: note.id,
      title: "Dialog page", summary: "Edited a note in “Dialog page”",
      revert: { before: "Dialog draft", after: "Dialog draft, improved by AI" } };
    const trashed = { kind: "delete", tool: "delete_page", page_id: doomed.id, title: "Dialog doomed", inside: 0,
      summary: "Deleted “Dialog doomed”", revert: { trash: [doomed.id] } };
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [
      { id: "dq1", role: "user", text: "Rename the draft" },
      { id: "dr1", role: "ai", text: "Renamed it.", actions: [rename] },
      { id: "dq2", role: "user", text: "Improve the note and delete the doomed page" },
      { id: "dr2", role: "ai", text: "Done both.", actions: [edit, trashed] },
    ] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    const title = async (id) => (await alice.api(`/api/blocks/${id}`)).content;
    try {
      const latest = page.locator(".chatChanges", { hasText: "Moved Dialog doomed to Recently deleted" });
      await latest.waitFor();
      assertEq(await page.getByRole("button", { name: "Undo…" }).count(), 2, "each reply with a change offers it");
      await latest.getByRole("button", { name: "Undo…" }).click();
      const dialog = page.getByRole("dialog", { name: "Undo the AI's changes" });
      await dialog.waitFor();
      const boxes = dialog.locator(".revertDialogRow input[type=checkbox]");
      assertEq(await boxes.count(), 3, "every change of the conversation is listed");
      assertEq(JSON.stringify(await boxes.evaluateAll((list) => list.map((b) => b.checked))), JSON.stringify([true, true, false]),
        "the reply it was opened from is ticked, newest first");
      assert((await dialog.locator(".revertDialogGroup").first().innerText()).includes("Improve the note and delete the doomed page"),
        "the changes are grouped under the message that asked for them");
      if (flags.keep) await dialog.screenshot({ path: `${server.dir}/revert-dialog.png`, animations: "disabled" });
      await dialog.getByLabel("Select all").check();
      await dialog.getByRole("button", { name: "Undo 3 changes" }).click();
      // The page deletion goes back first; the note the user rewrote stops the run and asks.
      const ask = dialog.locator(".chatRevertAsk", { hasText: "The note was changed since." });
      await ask.waitFor();
      assertEq((await alice.api(`/api/blocks/${doomed.id}`)).content, "Dialog doomed", "the deleted page is back");
      assertEq(await title(renamed.id), "Dialog after", "the run stopped before the older change");
      assertEq(await ask.getByRole("button", { name: "Undo anyway" }).count(), 1);
      await ask.getByRole("button", { name: "Skip it" }).click();
      await dialog.getByRole("button", { name: "Undo 1 change" }).click();
      await dialog.getByText("2 changes undone").waitFor();
      assertEq(await title(renamed.id), "Dialog before");
      assertEq(await title(note.id), "Dialog draft, improved by me", "the skipped note keeps the user's words");
      const saved = await until(async () => {
        const chat = await alice.api("/api/chats/home");
        const marks = chat.messages.filter((m) => m.role === "ai").flatMap((m) => m.actions.map((a) => !!a.reverted));
        return JSON.stringify(marks) === JSON.stringify([true, false, true]);
      }, { what: "the reverts are saved with their replies" });
      assert(saved, "saved");
      await dialog.getByRole("button", { name: "Done" }).click();
      await until(async () => !(await dialog.count()), { what: "the dialog closes" });
      assertEq(await latest.locator(".chatChange.reverted").count(), 1, "the reverted row is marked under its reply");
      assertNoProblems(page, ["POST /api/ai/revert -> 409"]); // the note that asked, skipped above
    } finally {
      await ctx.close();
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  await step("chat navigation: renaming several pages asks once on one card that lists them, and its row folds out to the pages and reverts them together", async () => {
    const names = ["one", "two", "three"];
    const pages = [];
    for (const name of names) pages.push(await alice.api("/api/pages", { method: "POST", body: { title: `E2E batch ${name}` } }));
    const [one, two, three] = pages;
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatBodies = [];
      window.approvalAnswers = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/ai/chat")) {
          window.chatBodies.push(JSON.parse(init.body));
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        if (url.includes("/api/ai/approvals/")) {
          window.approvalAnswers.push({ id: decodeURIComponent(url.split("/").pop()), ...JSON.parse(init.body) });
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }));
        }
        return fetch(input, init);
      };
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    const push = (event) => page.evaluate((e) => window.chatStream.push(e), event);
    const input = page.getByRole("combobox", { name: "Message AI" });
    const send = async (text, n) => {
      await input.fill(text);
      await input.press("Enter");
      await until(() => page.evaluate((count) => window.chatBodies.length === count && !!window.chatStream, n), { what: `message ${n} is sent` });
    };
    const finish = () => page.evaluate(() => { window.chatStream.finish(); window.chatStream = null; });
    const card = page.locator(".chatApproval");
    const rename = (p, title) => alice.api(`/api/blocks/${p.id}`, { method: "PUT", body: { content: title } });
    const titles = async () => JSON.stringify(await Promise.all(pages.map((p) => alice.api(`/api/blocks/${p.id}`).then((b) => b.content))));
    // What the agent's rename_page call recorded: each page as the one-page action names it, and the revert.
    const to = (i) => `E2E batch ${i + 1}`;
    const items = pages.map((p, i) => ({ page_id: p.id, title: `E2E batch ${names[i]}`, from: `E2E batch ${names[i]}`, to: to(i) }));
    const revert = { pages: pages.map((p, i) => [p.id, "title", `E2E batch ${names[i]}`, to(i)]) };
    // The rename as the library chat's saved reply keeps it, once its marks are as wanted.
    const savedAs = ({ reverted, kept }) => until(async () => {
      const chat = await alice.api("/api/chats/home");
      const action = chat.messages.find((m) => m.role === "ai")?.actions?.find((a) => a.tool === "rename_page");
      return action && action.reverted === reverted && action.kept === kept && action.revert?.pages?.length === 3;
    }, { what: `the saved reply marks the rename ${reverted ? "reverted" : "not reverted"}, ${kept || 0} kept` });
    try {
      await input.waitFor();
      await page.waitForLoadState("networkidle");
      await send("Rename the three batch pages", 1);

      // One card for the call: its pages counted, one line each, the one it leaves out named.
      await push({ step: { id: "c-b1", tool: "rename_page", args: {}, items: 3 } });
      await page.locator(".chatSteps").getByText("Renaming 3 pages…").waitFor();
      await push({ approval: { id: "b1", call_id: "c-b1", tool: "rename_page", perm: "rename", args: {}, timeout: 600,
        preview: { count: 3, diff: names.flatMap((name, i) => [...(i ? [["ctx", "\n"]] : []), ["ctx", "E2E batch "], ["del", name], ["ins", String(i + 1)]]),
          left_out: ["zzz"], left_out_count: 1, same_count: 0, digest: "0123456789abcdef" } } });
      await card.getByText("Rename 3 pages", { exact: true }).waitFor();
      assert((await card.innerText()).includes("Approval needed · Rename pages"), "the card names the permission");
      assertEq(await card.locator(".chatApprovalNote").innerText(), "1 page is left out: zzz");
      assertEq((await card.locator(".chatApprovalDiff").innerText()).split("\n").length, 3, "one line per page");
      assertEq(JSON.stringify(await card.locator(".chatApprovalDiff del").allInnerTexts()), JSON.stringify(names));
      for (const name of ["Allow once", "Allow in this chat", "Always allow", "Don't allow"]) {
        assertEq(await card.getByRole("button", { name, exact: true }).count(), 1, `the card offers ${name}`);
      }
      if (flags.keep) await card.screenshot({ path: `${server.dir}/approval-batch.png`, animations: "disabled" });
      await card.getByRole("button", { name: "Allow once", exact: true }).click();
      await card.getByText("Allowed. Gamma AI goes on…").waitFor();
      await page.locator(".chatSteps").getByText("Renaming 3 pages…").waitFor();
      assertEq(JSON.stringify(await page.evaluate(() => window.approvalAnswers)), JSON.stringify([{ id: "b1", decision: "once" }]));

      // The renames the tool made, and its row: one for the call, its pages folded under it.
      for (const [i, p] of pages.entries()) await rename(p, to(i));
      await push({ action: { kind: "rename", tool: "rename_page", summary: "Renamed 3 pages", changes: 3, items, revert,
        args: {}, result: "ok — renamed 3 pages.", approval: "once" } });
      await until(async () => !(await card.count()), { what: "the card goes once the call ran" });
      await push({ delta: "Renamed the three pages." });
      await finish();
      const changes = page.locator(".chatChanges", { hasText: "Changed in your library · 3" });
      await changes.waitFor();
      await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()));
      const row = changes.locator(".chatChange");
      assertEq(await row.count(), 1, "one call is one row");
      assertEq((await row.locator(".chatChangeText").innerText()).split("\n")[0], "Renamed 3 pages");
      const links = row.locator(".chatChangeItems .chatChangeLink");
      assertEq(await links.first().isVisible(), false, "the pages start folded");
      await row.getByText("Show the pages", { exact: true }).click();
      await links.nth(2).waitFor();
      assertEq(JSON.stringify(await links.allInnerTexts()), JSON.stringify(["E2E batch 1", "E2E batch 2", "E2E batch 3"]));
      assertEq(JSON.stringify(await row.locator(".chatChangeItems .chatChangeOld").allInnerTexts()),
        JSON.stringify(["E2E batch one", "E2E batch two", "E2E batch three"]));
      if (flags.keep) await changes.screenshot({ path: `${server.dir}/changes-batch.png`, animations: "disabled" });

      // Page one was renamed by hand since: the undo puts the other two back, leaves it and says so.
      await rename(one, "E2E batch hand");
      await row.getByRole("button", { name: "Undo this change" }).click();
      await row.filter({ hasText: "Undone" }).waitFor();
      const note = changes.locator(".chatRevertAsk");
      await note.filter({ hasText: "1 of these pages changed since, or was deleted, and was left as it is." }).waitFor();
      assertEq(JSON.stringify(await note.getByRole("button").allInnerTexts()), JSON.stringify(["Dismiss"]), "nothing to force");
      assertEq(await titles(), JSON.stringify(["E2E batch hand", "E2E batch two", "E2E batch three"]));
      await savedAs({ reverted: true, kept: 1 });
      // The next request tells the model, without the per-page lists.
      await send("Thanks", 2);
      const sent = (await page.evaluate(() => window.chatBodies.at(-1).history)).find((m) => m.role === "ai").actions
        .find((a) => a.tool === "rename_page");
      assert(sent.reverted === true && sent.kept === 1 && !("revert" in sent) && !("items" in sent),
        "the replay carries the marks and the count, not the pages");
      await push({ delta: "You're welcome." });
      await finish();
      await until(async () => !(await page.getByRole("button", { name: "Stop generating", exact: true }).count()));

      // Redo renames the two again and leaves page one: the Undone mark goes, and the count stays, now the redo's.
      await row.getByRole("button", { name: "Redo this change" }).click();
      await row.getByRole("button", { name: "Undo this change" }).waitFor();
      assertEq(await row.filter({ hasText: "Undone" }).count(), 0, "a redone change is not marked");
      await note.filter({ hasText: "1 of these pages changed since, or was deleted, and was left as it is." }).waitFor();
      assertEq(await titles(), JSON.stringify(["E2E batch hand", "E2E batch 2", "E2E batch 3"]));
      await savedAs({ kept: 1 });

      // Every page renamed by hand since: nothing is written, the row says so and stays revertible.
      await rename(two, "E2E batch hand 2");
      await rename(three, "E2E batch hand 3");
      await row.getByRole("button", { name: "Undo this change" }).click();
      const ask = changes.locator(".chatRevertAsk", { hasText: "These 3 pages changed since, or were deleted, and were left as they are." });
      await ask.waitFor();
      assertEq(JSON.stringify(await ask.getByRole("button").allInnerTexts()), JSON.stringify(["Dismiss"]), "nothing to force");
      assertEq(await row.filter({ hasText: "Undone" }).count(), 0, "an undo that wrote nothing is not marked");
      assertEq(await titles(), JSON.stringify(["E2E batch hand", "E2E batch hand 2", "E2E batch hand 3"]));
      await savedAs({ kept: 1 }); // as the redo left it
      await ask.getByRole("button", { name: "Dismiss", exact: true }).click();
      await until(async () => !(await ask.count()) && row.getByRole("button", { name: "Undo this change" }).isEnabled(),
        { what: "the row can still undo once the note is dismissed" });
      assertNoProblems(page, ["POST /api/ai/revert -> 409"]); // every page kept, answered above
    } finally {
      await ctx.close();
      await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    }
  });

  await step("chat navigation: the history popover ticks conversations and deletes them in one call", async () => {
    // Its own page: earlier steps left conversations in the other buckets.
    const histPage = await alice.api("/api/pages", { method: "POST", body: { title: "History page" } });
    const bucket = histPage.id;
    const archived = {};
    for (const title of ["Alpha talk", "Beta talk", "Gamma talk"]) {
      const r = await alice.api("/api/chat-history/archive",
        { method: "POST", body: { bucket, title, messages: [{ role: "user", text: title }] } });
      archived[title] = r.id;
    }
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${bucket}`);
    try {
      await page.getByRole("button", { name: "Chat history", exact: true }).click();
      const rows = page.locator(".chatHistRow:not(.active)");
      await until(async () => (await rows.count()) === 3, { what: "the three archived conversations list" });
      const bulk = page.locator(".chatHistBulk");
      assertEq(await bulk.count(), 0, "no bar until something is ticked");
      const tick = (text) => page.locator(".chatHistRow", { hasText: text }).locator(".chatHistPick");
      // A row's menu starts the picking; from the first tick on, every row has a box.
      await page.locator(".chatHistRow", { hasText: "Alpha talk" }).locator(".rowMenuBtn").click();
      await page.locator(".ctxMenuItem", { hasText: "Select" }).click();
      assert(await tick("Alpha talk").isChecked(), "Select ticks the row");
      await tick("Beta talk").check();
      assert((await bulk.innerText()).includes("2 selected"), "the bar counts the ticks");
      // A search that hides a ticked row drops its tick, so Delete never
      // takes a conversation the user cannot see.
      await page.locator(".chatHistoryPop .searchInput").fill("Beta");
      await until(async () => (await bulk.innerText()).includes("1 selected"), { what: "the hidden row's tick is dropped" });
      await page.locator(".chatHistoryPop .searchInput").fill("");
      await until(async () => (await rows.count()) === 3);
      await bulk.getByRole("button", { name: "Select all", exact: true }).click();
      await until(async () => (await bulk.innerText()).includes("3 selected"), { what: "Select all takes the listed rows" });
      await tick("Alpha talk").uncheck();
      await bulk.getByRole("button", { name: "Delete", exact: true }).click();
      const confirm = page.locator(".confirmModal");
      await confirm.waitFor();
      assert((await confirm.innerText()).includes("2 conversations"), "the dialog says how many");
      await confirm.getByRole("button", { name: "Delete", exact: true }).click();
      await until(async () => (await rows.count()) === 1, { what: "the ticked rows go" });
      assertEq(await bulk.count(), 0, "the bar goes with the selection");
      // The rows go as soon as Delete is confirmed (deletePicked drops them
      // before awaiting the call), so the server is checked on its own time.
      await until(async () => (await alice.api(`/api/chat-history?bucket=${bucket}`))
        .sessions.map((e) => e.id).join() === archived["Alpha talk"],
      { what: "only the unticked conversation is left on the server" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/blocks/${histPage.id}`, { method: "DELETE" });
    }
  });


  // Motion in the transcript (docs/dev/ui-design.md, "Lists that change"):
  // a context whose chat stream is faked (window.chatStream push / finish,
  // a fresh one per question), recording from before the page loads what
  // comes into the transcript and which status pill folds away.
  async function streamingContext(options = {}) {
    const ctx = await alice.context(browser, options);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem("gamma-ai-login-check", "off");
      window.chatMotion = [];
      new MutationObserver((records) => {
        for (const r of records) {
          const value = r.target.getAttribute(r.attributeName);
          if (r.attributeName === "data-entering" && value) window.chatMotion.push(`enter ${value} ${r.target.dataset.motionKey}`);
          if (r.attributeName === "data-phase" && r.target.classList.contains("chatStepsFold")) window.chatMotion.push(`fold ${value}`);
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-entering", "data-phase"] });
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input).endsWith("/api/ai/chat")) {
          return Promise.resolve(new Response(new ReadableStream({
            start(controller) {
              window.chatStream = {
                push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
                finish: () => controller.close(),
              };
            },
          }), { headers: { "Content-Type": "application/x-ndjson" } }));
        }
        return fetch(input, init);
      };
    });
    return ctx;
  }
  const chatMotion = (page) => page.evaluate(() => window.chatMotion.splice(0));
  async function ask(page, text) {
    await page.evaluate(() => { window.chatStream = null; });
    const input = page.getByRole("combobox", { name: "Message AI" });
    await input.fill(text);
    await input.press("Enter");
    await page.waitForFunction(() => !!window.chatStream);
  }
  const push = (page, ...events) => page.evaluate((list) => list.forEach((event) => window.chatStream.push(event)), events);

  await step("chat navigation: a question and its reply rise into place under one pill that morphs from Thinking to each step; a loaded conversation shows still", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [
      { role: "user", text: "Earlier question" }, { role: "ai", text: "Earlier answer" },
    ] } });
    const ctx = await streamingContext();
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      await page.locator(".chatBubbleRow.ai", { hasText: "Earlier answer" }).waitFor();
      await page.waitForLoadState("networkidle");
      assertEq((await chatMotion(page)).join(), "", "the stored conversation shows still");
      await ask(page, "Tidy up the library");
      const came = await chatMotion(page);
      assertEq(came.filter((m) => m.startsWith("enter")).join(), "enter rise 2,enter rise 3", "the question and its reply rise in");
      const reply = page.locator(".chatBubbleRow.ai").last();
      const pill = reply.locator(".chatSteps");
      await pill.filter({ hasText: "Thinking" }).waitFor();
      assertEq(await pill.locator(".shimmerText").count(), 1, "the light says work is under way");
      assert(await pill.isDisabled(), "until a step lands the pill opens nothing and takes no focus");
      const said = async () => pill.evaluate((el) => [...el.querySelectorAll("[aria-live]")].map((n) => n.className));
      assertEq((await said()).join(), "chatPillText shimmerText", "only the label is a live region");
      const morphed = page.waitForSelector(".chatSteps .morph.moving", { state: "attached" });
      await push(page, { step: { id: "c1", tool: "search_library", args: { query: "cavity" } } });
      await morphed;
      await pill.filter({ hasText: "Searching library for “cavity”…" }).waitFor();
      await push(page, { action: { kind: "search", tool: "search_library", summary: "Searched library for “cavity” — 1 hit", args: { query: "cavity" }, result: "…" } });
      await pill.filter({ hasText: "Thinking" }).waitFor();
      assert(!(await pill.isDisabled()), "with a step it opens them");
      assertEq(await pill.getAttribute("aria-expanded"), "false");
      await push(page, { delta: "Nothing to tidy." });
      await pill.filter({ hasText: "Responding" }).waitFor();
      assertEq(await pill.evaluate((el) => [...el.querySelectorAll(".chatMsgUsage.live")].every((n) => n.closest("[aria-hidden]"))), true,
        "the token count ticking beside it is not read out");
      await page.evaluate(() => window.chatStream.finish());
      await pill.filter({ hasText: "1 step" }).waitFor();
      assertEq(await pill.locator(".shimmerText").count(), 0, "a finished reply's pill is still");
      // A reply that ends without a step folds its pill away.
      await ask(page, "Thanks");
      const plain = page.locator(".chatBubbleRow.ai").last();
      await plain.locator(".chatSteps", { hasText: "Thinking" }).waitFor();
      await push(page, { delta: "You're welcome." });
      await plain.locator(".chatSteps", { hasText: "Responding" }).waitFor();
      await chatMotion(page);
      await page.evaluate(() => window.chatStream.finish());
      await until(async () => !(await plain.locator(".chatSteps").count()), { what: "the plain reply's pill goes" });
      assert((await chatMotion(page)).includes("fold closing"), "it folds away");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: under reduced motion a question and its reply come in still", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const ctx = await streamingContext({ reducedMotion: "reduce" });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      await page.getByRole("combobox", { name: "Message AI" }).waitFor();
      await page.waitForLoadState("networkidle");
      await ask(page, "Hello");
      await push(page, { delta: "Hi." });
      await page.evaluate(() => window.chatStream.finish());
      await until(async () => !(await page.locator(".chatSteps").count()), { what: "the pill goes" });
      assertEq((await chatMotion(page)).filter((m) => m.startsWith("enter")).join(), "", "nothing rises");
      assertEq(await page.locator(".chatBubbleRow").count(), 2);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // The label's hidden text, absolute while it morphs, was laid out where
  // the label stands in the transcript's content, beyond every scroller:
  // under a long conversation, far below the window, so the page took a
  // scrollbar for the morph and every column narrowed and widened again
  // (motion.css .morph.moving). The suite's browser draws no scrollbars,
  // so the step reads the page's own overflow, frame by frame.
  await step("chat navigation: the pill's label morphs at the foot of a long conversation without stretching the page past the window", async () => {
    const earlier = Array.from({ length: 6 }, (_, i) => [
      { role: "user", text: `Question ${i + 1}` },
      { role: "ai", text: "An earlier answer, long enough to wrap over several lines. ".repeat(12) },
    ]).flat();
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: earlier } });
    const ctx = await streamingContext();
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      await page.locator(".chatBubbleRow.user", { hasText: "Question 6" }).waitFor();
      await page.waitForLoadState("networkidle");
      assert(await page.locator(".chatMessages").evaluate((el) => el.scrollHeight > 2 * el.clientHeight), "the conversation runs past its window");
      await ask(page, "Tidy up the library");
      await page.locator(".chatBubbleRow.ai").last().locator(".chatSteps", { hasText: "Thinking" }).waitFor();
      await page.evaluate(() => {
        const frames = [];
        window.pageFrames = frames;
        const tick = () => {
          if (window.pageFrames !== frames) return;
          const ro = new ResizeObserver(() => {
            ro.disconnect();
            const root = document.documentElement;
            frames.push({ over: root.scrollHeight - root.clientHeight, moving: !!document.querySelector(".chatSteps .morph.moving") });
          });
          ro.observe(document.documentElement);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await push(page, { step: { id: "c1", tool: "search_library", args: { query: "cavity" } } });
      await page.waitForSelector(".chatSteps .morph.moving", { state: "attached" });
      await page.waitForSelector(".chatSteps .morph.moving", { state: "detached" });
      const frames = await page.evaluate(() => { const seen = window.pageFrames; window.pageFrames = null; return seen; });
      assert(frames.some((f) => f.moving), "a frame drew the label morphing");
      assertEq(Math.max(...frames.map((f) => f.over)), 0, "no frame lets the page scroll");
      await page.evaluate(() => window.chatStream.finish());
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: back on a page, its conversation shows at once while it is read again; the history popover keeps its list, and a quick list never shows Loading…", async () => {
    const back = await alice.api("/api/pages", { method: "POST", body: { title: "Cached chat page" } });
    // Archiving clears the bucket's active conversation: it goes first.
    await alice.api("/api/chat-history/archive", { method: "POST", body: { bucket: back.id, title: "Older talk",
      messages: [{ role: "user", text: "Older talk" }] } });
    await alice.api(`/api/chats/${back.id}`, { method: "PUT", body: { messages: [
      { role: "user", text: "What does it cite?" }, { role: "ai", text: `It cites [Linked paper](/?page=${target.id}).` },
    ] } });
    const ctx = await streamingContext();
    // Reads of this page's conversation and of its history wait while held.
    const held = { chat: null, history: null };
    const hold = (what) => { let release; held[what] = new Promise((resolve) => { release = resolve; }); return () => { held[what] = null; release(); }; };
    await ctx.route((url) => url.pathname === `/api/chats/${back.id}`, async (route) => {
      if (route.request().method() === "GET" && held.chat) await held.chat;
      await route.continue();
    });
    await ctx.route((url) => url.pathname === "/api/chat-history" && url.searchParams.get("bucket") === back.id, async (route) => {
      if (held.history) await held.history;
      await route.continue();
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${back.id}`);
    try {
      const question = page.locator(".chatBubbleRow.user", { hasText: "What does it cite?" });
      await question.waitFor();
      await page.waitForLoadState("networkidle");
      // A first look at the history: "Loading…" stays unseen for a moment.
      const releaseHistory = hold("history");
      const historyButton = page.getByRole("button", { name: "Chat history", exact: true });
      await historyButton.click();
      const hint = page.locator(".chatHistoryPop .loadingHint");
      await hint.waitFor();
      assertEq(await hint.evaluate((el) => getComputedStyle(el).opacity), "0", "an answer that comes quickly never shows Loading…");
      await until(async () => (await hint.evaluate((el) => getComputedStyle(el).opacity)) === "1", { what: "a slow one shows it" });
      releaseHistory();
      const older = page.locator(".chatHistRow:not(.active)", { hasText: "Older talk" });
      await older.waitFor();
      await historyButton.click();
      // Away to the linked page and back, with the conversation's read held.
      await page.locator(".chatPanel").getByRole("link", { name: "Linked paper" }).click();
      await until(() => new URL(page.url()).searchParams.get("block") === target.id);
      await question.waitFor({ state: "detached" });
      await chatMotion(page);
      const releaseChat = hold("chat");
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await question.waitFor();
      assert(await page.locator(".chatBubbleRow.ai", { hasText: "It cites" }).isVisible(), "the reply is back too, before the read");
      // The popover opens on the list it had while that is read again.
      const releaseAgain = hold("history");
      await historyButton.click();
      await older.waitFor();
      assertEq(await page.locator(".chatHistoryPop .loadingHint").count(), 0, "no Loading… over a list it has");
      releaseAgain();
      releaseChat();
      await page.waitForLoadState("networkidle");
      assert(await question.isVisible(), "the stored copy replaces it in place");
      assertEq((await chatMotion(page)).filter((m) => m.startsWith("enter")).join(), "", "a conversation come back to shows still");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/blocks/${back.id}`, { method: "DELETE" });
    }
  });

  await step("chat navigation: the history popover shows an open and a New chat made here at once — the conversation filed leads, the one opened is gone", async () => {
    const swap = await alice.api("/api/pages", { method: "POST", body: { title: "Swap page" } });
    await alice.api("/api/chat-history/archive", { method: "POST", body: { bucket: swap.id, title: "Older talk",
      messages: [{ role: "user", text: "Older talk question" }] } });
    await alice.api(`/api/chats/${swap.id}`, { method: "PUT", body: { title: "Current talk", messages: [
      { role: "user", text: "Current talk question" }, { role: "ai", text: "Current answer" },
    ] } });
    const ctx = await alice.context(browser);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    // The list's reads wait while held: what shows meanwhile is the list as
    // this tab changed it.
    let held = null;
    await ctx.route((url) => url.pathname === "/api/chat-history" && url.searchParams.get("bucket") === swap.id, async (route) => {
      if (held) await held.promise;
      await route.continue();
    });
    const hold = () => { let release; held = { promise: new Promise((resolve) => { release = resolve; }) }; return () => { held = null; release(); }; };
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${swap.id}`);
    const historyButton = page.getByRole("button", { name: "Chat history", exact: true });
    const listed = () => page.locator(".chatHistoryPop:not([data-leaving]) .chatHistRow:not(.active) .chatHistTitle").allInnerTexts();
    try {
      await page.locator(".chatBubbleRow.ai", { hasText: "Current answer" }).waitFor();
      await page.waitForLoadState("networkidle");
      await historyButton.click();
      await page.locator(".chatHistRow:not(.active)", { hasText: "Older talk" }).click();
      await page.locator(".chatBubbleRow.user", { hasText: "Older talk question" }).waitFor();
      let release = hold();
      await historyButton.click();
      await page.locator(".chatHistoryPop .chatHistRow.active", { hasText: "Older talk" }).waitFor();
      assertEq((await listed()).join(), "Current talk", "the conversation it replaced is listed, the one opened is not");
      // The row shown before the read is the server's own: it opens.
      await page.locator(".chatHistRow:not(.active)", { hasText: "Current talk" }).click();
      await page.locator(".chatBubbleRow.ai", { hasText: "Current answer" }).waitFor();
      release();
      await page.waitForLoadState("networkidle");
      // New chat files the conversation: it leads the list before the read.
      await page.getByRole("button", { name: "New chat", exact: true }).click();
      await page.locator(".chatBubbleRow").first().waitFor({ state: "detached" });
      release = hold();
      await historyButton.click();
      await until(async () => (await listed()).join() === "Current talk,Older talk", { what: "the conversation kept leads the list" });
      release();
      await page.waitForLoadState("networkidle");
      assertEq((await listed()).join(), "Current talk,Older talk", "the read agrees");
      assertEq((await alice.api(`/api/chat-history?bucket=${swap.id}`)).sessions.map((e) => e.title).join(), "Current talk,Older talk",
        "the server holds the same");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/blocks/${swap.id}`, { method: "DELETE" });
    }
  });

  await step("chat navigation: until the chat knows its AI it is a plain frame — no header tools, no empty-state text", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    let release, answered = false;
    const held = new Promise((resolve) => { release = resolve; });
    await ctx.route("**/api/ai/models*", async (route) => { await held; await route.fulfill({ json: FAKE_AI_MODELS }); });
    ctx.on("response", (res) => { if (new URL(res.url()).pathname === "/api/chats/home") answered = true; });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      await page.locator(".chatPanel").waitFor();
      await until(() => answered, { what: "the conversation is read" });
      await page.waitForTimeout(300); // what is absent is looked for once the read has landed
      assertEq(await page.locator(".chatEmpty").count(), 0, "no empty-state text yet");
      assertEq(await page.getByRole("button", { name: "Find in this conversation" }).count(), 0, "no header tools yet");
      const composer = page.getByRole("combobox", { name: "Message AI" });
      assertEq(await composer.getAttribute("placeholder"), "", "the field names nothing yet");
      release();
      await page.locator(".chatEmpty", { hasText: "Ask AI anything" }).waitFor();
      await page.getByRole("button", { name: "Find in this conversation" }).waitFor();
      assert(/^Ask/.test(await composer.getAttribute("placeholder")), "then it asks");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat navigation: when the read of the AI's models fails the chat stops waiting — its tools and empty-state text show", async () => {
    await alice.api("/api/chats/home", { method: "PUT", body: { messages: [] } });
    const ctx = await alice.context(browser);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    await ctx.route("**/api/ai/models*", (route) => route.fulfill({ status: 500, json: { detail: "models unavailable" } }));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      await page.locator(".chatEmpty", { hasText: "Ask AI anything" }).waitFor();
      await page.getByRole("button", { name: "Chat history", exact: true }).waitFor();
      await page.getByRole("button", { name: "Find in this conversation" }).waitFor();
      assertEq(await page.locator(".chatSetup").count(), 0, "no setup card: the chat does not know there is no AI");
      assert(await page.getByRole("combobox", { name: "Message AI" }).isEnabled(), "the message box takes a question");
      assertNoProblems(page, [/\/api\/ai\/models -> 500/]);
    } finally { await ctx.close(); }
  });

  // Pages opened from the library, each its own conversation, then walked
  // between by their tabs.
  async function openFromLibrary(page, title) {
    await page.locator('[data-guide="header.home"]').click();
    await page.locator(".fileRow", { hasText: title }).first().dblclick();
    await page.locator(".tabStrip .tab.active", { hasText: title }).waitFor();
  }
  const tabOf = (page, title) => page.locator(".tabStrip .tab[role=tab]", { hasText: title }).first();

  await step("chat navigation: switched back to a conversation seen before, its replies show still: no steps pill grows in, morphs or folds away, and none is read out", async () => {
    const pages = [];
    for (const [title, question, answer, actions] of [
      ["Switch alpha", "What is in alpha?", "Alpha holds one note.", [{ kind: "read", tool: "read_page", summary: "Read Switch alpha", ok: true }]],
      ["Switch beta", "Search for beta", "Found two.", [{ kind: "search", tool: "search_library", summary: "Searched for x", ok: true },
        { kind: "search", tool: "search_library", summary: "Searched for y", ok: true }]],
      ["Switch charlie", "Hi charlie", "Hello there.", null],
    ]) {
      const made = await alice.api("/api/pages", { method: "POST", body: { title } });
      await alice.api(`/api/chats/${made.id}`, { method: "PUT", body: { messages: [
        { role: "user", text: question }, { role: "ai", text: answer, ...(actions ? { actions } : {}) },
      ] } });
      pages.push({ id: made.id, title, answer });
    }
    const ctx = await streamingContext();
    // A steps pill growing in or folding away, a label morphing, and text
    // changing inside a live region, from any commit.
    await ctx.addInitScript(() => {
      window.chatSwitch = [];
      const look = (el) => {
        if (!(el instanceof Element)) return;
        for (const fold of [el, ...el.querySelectorAll(".chatStepsFold")]) {
          if (fold.matches(".chatStepsFold") && /opening|closing/.test(fold.dataset.phase)) window.chatSwitch.push(`fold ${fold.dataset.phase}`);
        }
        if (el.closest(".chatPanel") && (el.matches(".morph.moving") || el.querySelector(".morph.moving"))) window.chatSwitch.push("morph");
      };
      new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === "attributes") look(r.target);
          else for (const n of r.addedNodes) look(n);
          const at = r.target.nodeType === 1 ? r.target : r.target.parentElement;
          const live = r.type !== "attributes" && at?.closest('.chatPanel [aria-live="polite"]');
          if (live) window.chatSwitch.push(`said ${live.textContent}`);
        }
      }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-phase", "class"] });
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      const reply = (p) => page.locator(".chatBubbleRow.ai", { hasText: p.answer });
      for (const p of pages) {
        await openFromLibrary(page, p.title);
        await reply(p).waitFor();
      }
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(400);
      await page.evaluate(() => window.chatSwitch.splice(0));
      // from charlie: to alpha, beta, charlie, beta, alpha
      for (const p of [pages[0], pages[1], pages[2], pages[1], pages[0]]) {
        await tabOf(page, p.title).click();
        await reply(p).waitFor();
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(300);
        const seen = await page.evaluate(() => window.chatSwitch.splice(0));
        assertEq(seen.join(" | "), "", `switched to ${p.title}, its replies show still`);
      }
      assertEq(await page.locator('.chatPanel .chatPillText[aria-live="polite"]').count(), 0, "a loaded reply's label is no live region");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      for (const p of pages) await alice.api(`/api/blocks/${p.id}`, { method: "DELETE" });
    }
  });

  for (const ai of [true, false]) {
    await step(`chat navigation: a tab switched back to an empty conversation already read keeps its ${ai ? "empty line" : "setup card (no AI connected)"} while it is read again`, async () => {
      const pages = [];
      for (const title of [`Empty one ${ai}`, `Empty two ${ai}`]) {
        const made = await alice.api("/api/pages", { method: "POST", body: { title } });
        pages.push({ id: made.id, title });
      }
      const ctx = await alice.context(browser);
      if (ai) await fakeAiModels(ctx);
      await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
      // the conversations' reads from a server a little away, once both were read
      let slow = false;
      await ctx.route((url) => pages.some((p) => url.pathname === `/api/chats/${p.id}`), async (route) => {
        if (slow && route.request().method() === "GET") await new Promise((done) => setTimeout(done, 400));
        await route.continue();
      });
      const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
      const placeholder = ai ? ".chatPanel .chatEmpty" : ".chatPanel .chatSetup";
      try {
        for (const p of pages) {
          await openFromLibrary(page, p.title);
          await page.waitForLoadState("networkidle");
          await page.locator(placeholder).waitFor();
        }
        slow = true;
        for (const p of [pages[0], pages[1]]) {
          // after every change to the page, whether the placeholder stands
          await page.evaluate((placeholder) => {
            window.placeholderGone = 0;
            window.placeholderWatch?.disconnect();
            window.placeholderWatch = new MutationObserver(() => { if (!document.querySelector(placeholder)) window.placeholderGone++; });
            window.placeholderWatch.observe(document, { subtree: true, childList: true });
          }, placeholder);
          const read = page.waitForResponse((res) => res.url().endsWith(`/api/chats/${p.id}`));
          await tabOf(page, p.title).click();
          await read;
          await page.waitForTimeout(100);
          assertEq(await page.evaluate(() => window.placeholderGone), 0, `back on ${p.title}, its placeholder never went`);
        }
        assertNoProblems(page);
      } finally {
        await ctx.close();
        for (const p of pages) await alice.api(`/api/blocks/${p.id}`, { method: "DELETE" });
      }
    });
  }

  // A page whose conversation is 40 questions and their answers, far longer
  // than the chat's view.
  async function longConversation(title) {
    const made = await alice.api("/api/pages", { method: "POST", body: { title } });
    const messages = [];
    for (let k = 0; k < 40; k++) {
      messages.push({ id: `q${k}`, role: "user", text: `Question ${k}` });
      messages.push({ id: `a${k}`, role: "ai", text: `Answer ${k}: ${"The lattice sums $f_i$ over its velocities. ".repeat(12)}` });
    }
    await alice.api(`/api/chats/${made.id}`, { method: "PUT", body: { messages } });
    return made;
  }

  await step("chat navigation: a long conversation draws the rows near its view — it opens at its end, after a tab switch too; a message scrolled to, back from being edited, found or holding the selection is drawn; a selection over rows let go takes them whole; a reply is followed as the window grows", async () => {
    const made = await longConversation("Long conversation");
    const other = await alice.api("/api/pages", { method: "POST", body: { title: "A short page beside it" } });
    const ctx = await streamingContext();
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${made.id}`);
    try {
      const box = page.locator(".chatMessages");
      const row = (k) => box.locator(`.chatBubbleRow[data-msg-idx="${k}"]`);
      const drawn = (k) => row(k).evaluate((el) => el.childElementCount > 0);
      const shown = () => box.evaluate((el) => ({ fromEnd: el.scrollHeight - el.scrollTop - el.clientHeight,
        drawn: [...el.querySelectorAll(".chatBubbleRow")].filter((r) => r.childElementCount).length }));
      const opensAtItsEnd = async (what) => {
        await row(79).getByText("Answer 39").waitFor();
        const opened = await shown();
        assert(opened.fromEnd < 2, `${what}, it is at its end (${opened.fromEnd}px from it)`);
        assert(opened.drawn < 30, `${what}, it draws the rows near its view, not all 80 (${opened.drawn})`);
        assertEq(await drawn(0), false, `${what}, the first question, far up, stands empty`);
      };
      await opensAtItsEnd("opened");
      await openFromLibrary(page, "A short page beside it");
      await tabOf(page, "Long conversation").click();
      await opensAtItsEnd("switched back to from another tab");
      // A question far above where the conversation opened, edited and left:
      // it is back, drawn, in the frame it comes back in.
      await row(20).scrollIntoViewIfNeeded();
      await until(() => drawn(20), { what: "the question scrolled to drawn" });
      await row(20).hover();
      await row(20).getByTitle("Edit and re-send (removes later messages)").click();
      await page.locator(".chatEditBubble").waitFor();
      const back = await page.evaluate(() => new Promise((resolve) => {
        [...document.querySelectorAll(".chatEditBtns button")].find((b) => b.textContent === "Cancel").click();
        requestAnimationFrame(() => resolve(document.querySelector('.chatMessages .chatBubbleRow[data-msg-idx="20"]').childElementCount > 0));
      }));
      assert(back, "the question edited and left is drawn in the frame it comes back in");
      // Scrolled to the top: the first question is drawn, the last reply let go.
      await box.evaluate((el) => { el.scrollTop = 0; });
      await row(0).getByText("Question 0").waitFor();
      await until(async () => !(await drawn(79)), { what: "the last reply let go" });
      // A selection keeps its row drawn when it is scrolled far away, while
      // the rows beside it are let go.
      await until(() => drawn(1), { what: "the first answer drawn" });
      await row(1).locator(".chatBubble").evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await box.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await row(79).getByText("Answer 39").waitFor();
      await until(async () => !(await drawn(3)), { what: "the answer beside the selected one let go" });
      assert(await drawn(1), "the selected answer is still drawn");
      // Extended to the last answer (a Shift+click there), the selection
      // takes the rows between, let go a moment ago, whole.
      await page.evaluate(() => {
        const last = document.querySelector('.chatMessages .chatBubbleRow[data-msg-idx="79"] .chatBubble');
        getSelection().extend(last, last.childNodes.length);
      });
      await until(async () => (await page.evaluate(() => getSelection().toString())).includes("Answer 20"),
        { what: "the selection takes the answers between" });
      assert((await page.evaluate(() => getSelection().toString())).includes("Answer 0"), "and the first one still");
      // Let go of, the selection holds no row any more.
      await page.evaluate(() => getSelection().removeAllRanges());
      await until(async () => !(await drawn(1)), { what: "the answer selected before let go" });
      // Find reaches a question far up: drawn, with its outline, in the view.
      await page.getByRole("button", { name: "Find in this conversation" }).click();
      const find = page.getByPlaceholder("Find in chat…");
      await find.fill("Question 7");
      await find.press("Enter");
      await row(14).and(page.locator(".findHit")).getByText("Question 7").waitFor();
      await until(() => row(14).evaluate((el) => {
        const at = el.getBoundingClientRect(), view = el.closest(".chatMessages").getBoundingClientRect();
        return at.top >= view.top && at.bottom <= view.bottom;
      }), { what: "the question found in the chat's view" });
      await find.press("Escape");
      // A question sent from there snaps back to the end, and its reply is
      // followed, also as the window grows under it (the view clamped to the
      // end, which is no move away from it).
      await ask(page, "And the last one?");
      await push(page, { delta: "The last answer. ".repeat(20) });
      await until(async () => (await shown()).fromEnd < 2, { what: "the view at the reply's end" });
      await page.setViewportSize({ width: 1280, height: 1000 });
      await push(page, { delta: "Still answering. ".repeat(60) });
      await page.evaluate(() => window.chatStream.finish());
      await row(81).getByText("Still answering.", { exact: false }).first().waitFor();
      await until(async () => (await shown()).fromEnd < 2, { what: "the view at the reply's end, the window grown" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
      for (const p of [made, other]) await alice.api(`/api/blocks/${p.id}`, { method: "DELETE" });
    }
  });

  await step("chat navigation: where the browser has no scroll anchoring (Safari 26 and older), rows drawn above the view leave what it shows in place", async () => {
    const made = await longConversation("Long conversation without anchoring");
    const ctx = await streamingContext();
    // Safari 26's answer, and its scroller, which anchors nothing.
    await ctx.addInitScript(() => {
      const supports = CSS.supports.bind(CSS);
      CSS.supports = (...args) => (args.join(" ").includes("overflow-anchor") ? false : supports(...args));
    });
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${made.id}`);
    try {
      const box = page.locator(".chatMessages");
      await box.locator('.chatBubbleRow[data-msg-idx="79"]').getByText("Answer 39").waitFor();
      await box.evaluate((el) => { el.style.overflowAnchor = "none"; });
      await chatProbes(page);
      // Half a view up at a time, so the row at the top of the view is one
      // already drawn, while the rows a view above it come near and are drawn.
      let grew = 0;
      for (let k = 0; k < 8; k++) {
        const before = await box.evaluate((el) => {
          el.scrollTop -= Math.round(el.clientHeight / 2);
          return { ...window.chatPlace(), height: el.scrollHeight };
        });
        assert(before.drawn, `scrolled up ${k + 1} times, the row at the top is drawn`);
        await until(() => page.evaluate(() => window.chatSettled()), { what: "the rows near the view drawn" });
        const after = await box.evaluate((el) => ({ ...window.chatPlace(), height: el.scrollHeight }));
        if (after.height !== before.height) grew++;
        assert(after.idx === before.idx && Math.abs(after.offset - before.offset) <= 1,
          `scrolled up ${k + 1} times, the view shows what it showed: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
      }
      assert(grew > 0, "rows above were drawn at heights other than they stood at");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/blocks/${made.id}`, { method: "DELETE" });
    }
  });
}

// A chat model's API as the server reaches it (the OpenAI wire, streamed), as inkAi.mjs's drawingModel: the
// server's tool check answered with its check tool; a turn makes the calls `turn(calls, answer)` names, each
// once the one before is answered, then says `answer`.
function scriptedModel() {
  let calls = [], answer = "Done.", seq = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      if (req.method !== "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ data: [{ id: "review-model" }] }));
      }
      const body = JSON.parse(raw || "{}");
      const tools = new Set((body.tools || []).map((tool) => tool.function?.name));
      // the calls answered since the person's last message; a user message right after a tool's answer is
      // that answer's pictures (a placed text box is shown to the model so), not the person's
      let done = 0;
      (body.messages || []).forEach((m, i, all) => {
        if (m.role === "tool") done += 1;
        else if (m.role === "user" && all[i - 1]?.role !== "tool") done = 0;
      });
      const chunk = (delta, finish = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      const call = (name, args) => chunk({ tool_calls: [{ index: 0, id: `call-${++seq}-${name}`, type: "function",
        function: { name, arguments: JSON.stringify(args) } }] }) + chunk({}, "tool_calls");
      let said;
      if (tools.has("report_ok")) said = call("report_ok", { status: "ok" });
      else if (done < calls.length) {
        const [name, args] = calls[done];
        said = tools.has(name) ? call(name, args) : chunk({ content: `No ${name} offered.` }) + chunk({}, "stop");
      } else said = chunk({ content: answer }) + chunk({}, "stop");
      if (!body.stream) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: "Review" }, finish_reason: "stop" }] }));
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(`${said}data: [DONE]\n\n`);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    base: `http://127.0.0.1:${server.address().port}`,
    turn: (next, said) => { calls = next; answer = said; },
    close: () => new Promise((closed) => server.close(closed)),
  })));
}
