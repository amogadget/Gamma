// The first-run guide (docs/dev/onboarding.md): Help starts the tour (its
// Start here, from the account menu or F1), every registered anchor for the
// home view is in the DOM, the demo step adds a paper by itself (click Add,
// type the link, Enter — against an uploaded PDF so no network is needed),
// the user's highlight checks the next step off, finishing records "done"
// and its card leads to Help, Help restarts it, and Esc leaves a replay with
// its temporary selection cleared.
import { ANCHORS, anchorsForView } from "../../../src/guide/anchors.js";
import { TOURS } from "../../../src/guide/tours/index.js";
import { selectPdfText, waitForPdf } from "./pdf.mjs";
import { ABSTRACT_PASSAGE } from "../../../src/guide/previewHighlight.js";
import { readFileSync } from "node:fs";
import { Account, fakeAiModels, keyLabel } from "../harness.mjs";

// The welcome deck's slides (tours/firstRun.js).
const SLIDES = TOURS["first-run"].steps[0].slides.length;

// The tour's paper: an abstract to highlight and a formula to box.
const attentionPdf = (makePdf) => makePdf([[
  "Attention is all you need, said the transformer.",
  "We propose a new simple network architecture,",
  "the Transformer, based solely on attention",
  "mechanisms, dispensing with recurrence",
  "and convolutions entirely.",
], ["Scaled dot-product attention", "Attention(Q, K, V) = softmax(QK / d) V"]]);

// The first tour from Help: the account menu's
// Help, or F1; Start here while the tour is not done, the foot's "Your
// first paper" once it is; then the topic's Take the tour, which closes Help.
async function startFromHelp(page, { menu = false } = {}) {
  const help = page.getByRole("dialog", { name: "Help", exact: true });
  if (!(await help.count())) {
    if (menu) {
      await page.click('[data-guide="header.account"]');
      await page.getByRole("menuitem", { name: /^Help\b/ }).click();
    } else await page.keyboard.press("F1");
  }
  await help.waitFor();
  const start = help.locator(".helpStart .helpRow");
  if (await start.count()) await start.first().click();
  else await help.locator(".helpFootLink", { hasText: "Your first paper" }).click();
  await help.locator('.helpTopic[data-topic="getting-started"] button.uiBtn.primary', { hasText: "Take the tour" }).click();
  await help.waitFor({ state: "detached" });
}

export async function guideScenarios(env) {
  const { server, browser, alice, step, until, assert, assertEq, assertNoProblems, openPage, makePdf, flags } = env;
  await step("guide: first-run tour from Help — demo adds a paper, the user highlights, the finish card opens Help, Help restarts it", async () => {
    const pdf = process.env.GAMMA_GUIDE_PDF ? readFileSync(process.env.GAMMA_GUIDE_PDF) : attentionPdf(makePdf);
    const up = await alice.upload("/api/uploads", pdf, "attention.pdf", "application/pdf");
    const ctx = await alice.context(browser);
    await ctx.addInitScript((url) => localStorage.setItem("gamma-guide-vars", JSON.stringify({ demoUrl: url })), `/api/uploads/${up.doc_id}.pdf`);
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}`);
    try {
      await page.waitForSelector('[data-guide="header.home"]');
      for (const id of anchorsForView("home").filter((id) => !ANCHORS[id].open)) {
        assertEq(await page.locator(`[data-guide="${id}"]`).count(), 1, `anchor ${id} (${ANCHORS[id].description}) present once`);
      }
      // Started by name, a run opens on its first step: the welcome deck is
      // the tour's offer, never a step of the run.
      await startFromHelp(page, { menu: true });
      // The demo: Add opens, the link is typed, Enter opens the paper.
      await page.waitForSelector('[data-guide-overlay="add-demo"][data-guide-busy]');
      assertEq(await page.locator(".guideCard .guideCount").textContent(), "Step 1 of 5", "the run opens on its first step");
      assertEq(await page.locator('.guideCard .guideBtns button').count(), 0, "automatic step has no navigation buttons, including during its initial pause");
      assertEq(await page.locator('.guideCard .guideChip.watch').count(), 1, "a demo says to watch");
      assertEq(await page.locator('.guideCard .guideLink').count(), 0, "the add demo cannot be skipped: every later step needs its paper");
      await page.keyboard.press("ArrowRight");
      assertEq(await page.locator('[data-guide-overlay="add-demo"]').count(), 1, "keyboard cannot skip the automatic step");
      await page.waitForSelector(".guideCursor");
      // The pointer waits below the field, faded, so the typed link stays
      // readable; Enter shows as a key cap beside it.
      await page.waitForSelector(".guideCursor.faded");
      await until(async () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".guideCursor")).transform).f
        >= document.querySelector('[data-guide="add.urlInput"]').getBoundingClientRect().bottom), { what: "the typing pointer is off the text" });
      await until(async () => (await page.inputValue('[data-guide="add.urlInput"]')).endsWith(".pdf"), { what: "the demo typed the link" });
      await page.locator(".guideModifier", { hasText: keyLabel("Enter") }).waitFor();
      // The highlight step shows the drag first, then hands over.
      await page.waitForSelector('[data-guide-overlay="highlight"][data-guide-busy] .guideCursor.dragging', { timeout: 30000 });
      assertEq(await page.locator('.guideCard .guideLink').textContent(), "Skip this demo", "other demos can be skipped one by one");
      const firstPointer = await page.locator(".guideCursor").getAttribute("style");
      await until(async () => (await page.locator(".guideCursor").getAttribute("style")) !== firstPointer, { what: "the example pointer moves across the text" });
      await page.waitForSelector('[data-guide="pdf.highlightColor"]');
      assertEq((await page.evaluate(() => window.getSelection().toString())).replace(/\s/g, ""), ABSTRACT_PASSAGE.replace(/\s/g, ""), "demo selects the requested abstract across lines");
      if (flags.keep) await page.screenshot({ path: `${server.dir}/highlight-demo.png` });
      await page.waitForSelector('[data-guide-overlay="highlight"]:not([data-guide-busy]) .guideCard', { timeout: 30000 });
      assertEq(await page.evaluate(() => window.getSelection().toString()), "", "example selection clears before handing over");
      // A light step: the user may try it, and Next is there whether or not they do.
      assertEq(await page.locator('.guideCard .guideChip.turn').count(), 0, "a light step does not wait for the user");
      assertEq(await page.locator('.guideCard .uiBtn.primary').textContent(), "Next", "Next stays on a step that invites a try");
      assertEq(await page.locator('.guideCard .guideLink').count(), 0, "nothing to skip on a light step");
      assertEq(await page.locator("[data-hl-id]").count(), 0, "the example creates no saved highlight");
      assert(/[?&]block=/.test(page.url()), "the paper opened");
      await waitForPdf(page, 1);
      // User actions show Done, then advance without a Next click.
      await selectPdfText(page, 1, "We propose");
      await page.locator(".plainTip .colorBtn").first().click();
      await page.locator(".guideCard .guideDone").waitFor();
      assertEq(await page.locator('.guideCard .uiBtn.primary').count(), 0, "Done needs no Next button");
      await page.waitForSelector('[data-guide-overlay="area"][data-guide-busy] .guideCursor.dragging');
      await page.waitForSelector('.pdfAreaMarquee');
      await until(async () => page.evaluate(() => {
        const marquee = document.querySelector('.pdfAreaMarquee');
        const formula = [...(marquee?.parentElement.querySelectorAll('[data-guide="pdf.textLayer"] span') || [])]
          .filter((s) => s.textContent.includes("softmax"))
          .sort((a, b) => a.textContent.length - b.textContent.length)[0];
        if (!formula || !marquee) return false;
        const f = formula.getBoundingClientRect(), m = marquee.getBoundingClientRect();
        return m.left < f.left && m.top < f.top && m.right > f.right && m.bottom > f.bottom;
      }), { what: "rectangle encircles the attention formula" });
      let lastWidth = 0, stableSince = Date.now();
      await until(async () => {
        const box = await page.locator('.pdfAreaMarquee').boundingBox();
        if (!box) return false;
        if (Math.abs(box.width - lastWidth) > 0.5) { lastWidth = box.width; stableSince = Date.now(); }
        return Date.now() - stableSince > 150;
      }, { what: "the formula rectangle finishes growing" });
      assertEq(await page.locator('.guideModifier').textContent(), keyLabel("Mod"), "box demonstration shows the modifier");
      if (flags.keep) await page.screenshot({ path: `${server.dir}/area-demo.png` });
      await page.waitForSelector('[data-guide-overlay="area"]:not([data-guide-busy]) .guideCard');
      assertEq(await page.locator('.pdfAreaMarquee').count(), 0, "example rectangle is cleaned up");
      const pdfBox = await page.locator('[data-guide="pdf.page"]').first().boundingBox();
      const viewerBox = await page.locator('[data-guide="pdf.viewer"]').boundingBox();
      const x = Math.max(pdfBox.x, viewerBox.x) + 70;
      const y = Math.max(pdfBox.y, viewerBox.y) + 90;
      await page.keyboard.down("ControlOrMeta");
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 180, y + 95, { steps: 16 });
      await page.mouse.up();
      await page.keyboard.up("ControlOrMeta");
      await page.locator('.plainTip .colorBtn').first().click();
      await page.locator('.guideCard .guideDone').waitFor();
      await page.waitForSelector('[data-guide-overlay="note-label"] .guideCard');
      assertEq(await page.locator('[data-guide="dock.notes"]').count(), 1, "the notes window is anchored");
      await page.waitForSelector('[data-guide="notes.editor"]');
      await until(async () => (await page.locator('[data-guide="notes.editor"]').allTextContents()).some((t) => t.includes("Attention compares queries")), { what: "notes demo types real text" });
      const paperId = new URL(page.url()).searchParams.get("block");
      await page.waitForSelector('[data-guide-overlay="home"] .guideCard', { timeout: 20000 });
      // The label field made the llm label (a block of the label tree) and
      // filed the page under it, once.
      const saved = await until(async () => {
        const { block } = await alice.api(`/api/blocks/${paperId}/subtree`);
        const llm = (await alice.api("/api/blocks/labels/subtree")).block.children.filter((l) => l.content === "llm");
        return llm.length && block.properties.labels?.includes(llm[0].id) && block.children.some((b) => b.content.includes("Scaling keeps the scores stable.")) ? { block, llm } : null;
      }, { what: "demo note and llm label persist" });
      assertEq(saved.llm.length, 1, "llm is made once");
      assertEq(saved.block.properties.labels.filter((id) => id === saved.llm[0].id).length, 1, "llm is added once");
      await page.click('[data-guide="header.home"]');
      await page.locator('.guideCard .guideDone').waitFor();
      assert(!new URL(page.url()).searchParams.has("block"), "final step returns to the homepage");
      // The finish card: what the tour made, and what to try next.
      await page.waitForSelector('[data-guide-finish="first-run"] .guideCardFinish');
      assertEq(await page.evaluate(() => JSON.parse(localStorage.getItem("gamma-guide:alice:first-run")).state), "done", "done is recorded when the finish card shows");
      const made = await page.locator(".guideMade li").allTextContents();
      assertEq(made.length, 4, `the paper, the highlights, the note and the label: ${made.join(" | ")}`);
      assert(made[1].includes("2 highlights"), `both highlights are counted: ${made[1]}`);
      if (flags.keep) await page.screenshot({ path: `${server.dir}/finish.png` });
      // Two tiles: Ask the paper (no AI here: it connects one first) and Open Help.
      assertEq((await page.locator('.guideNext [data-finish="ai"] small').textContent()).trim(), "Connect an AI provider", "with no AI, Ask the paper connects one");
      assertEq((await page.locator('.guideNext [data-finish="help"] b').textContent()).trim(), "Open Help");
      assert((await page.locator(".guideCardFinish .guideFootnote").textContent()).includes("in Help, in the account menu"), "the footnote names Help");
      await page.locator('.guideNext [data-finish="help"]').click();
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      await help.waitFor();
      assertEq(await help.locator(".helpTopic").count(), 0, "Help opens on its home");
      await help.locator(".helpFootLink", { hasText: "Your first paper" }).waitFor();
      assertEq(await help.locator(".helpStart").count(), 0, "the tour done, Start here moved to the foot");
      assertEq(await page.locator(".guideCard").count(), 0, "a tile closes the finish card");
      assertEq(await page.evaluate(() => JSON.parse(localStorage.getItem("gamma-guide:alice:first-run")).state), "done", "closing it keeps done");
      await page.goto(`${server.base}/?ws=${alice.ws}&block=${paperId}`);
      await page.waitForSelector('[data-guide="pdf.textLayer"] span:visible');
      // Manual re-entry through Help (F1, then the foot's Your first paper).
      await startFromHelp(page);
      // Replaying with the same PDF already open must still complete.
      await page.waitForSelector('[data-guide-overlay="highlight"][data-guide-busy] .guideCursor.dragging', { timeout: 30000 });
      assertEq(new URL(page.url()).searchParams.get("block"), paperId, "replay reuses the open paper");
      await page.keyboard.press("Escape");
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertEq(await page.evaluate(() => window.getSelection().toString()), "", "dismissing a drag clears its temporary selection");
      await until(async () => await page.locator(".plainTip").count() === 0);
      // Without an override the demo paper is Attention Is All You Need on
      // arXiv, and a library that already holds it opens its own copy: no
      // resolver, no second page, no network. Here that copy is the tour's
      // own paper, given the arXiv id.
      const { block } = await alice.api(`/api/blocks/${paperId}/subtree`);
      await alice.api(`/api/blocks/${paperId}`, { method: "PUT", body: {
        properties: { ...block.properties, meta: { ...block.properties.meta, arxiv_id: "1706.03762" } },
      } });
      await page.goto(`${server.base}/?ws=${alice.ws}`);
      await page.waitForSelector('[data-guide="header.home"]');
      await page.evaluate(() => localStorage.removeItem("gamma-guide-vars"));
      const unexpected = [];
      const track = (request) => {
        if (request.url().includes("/api/resolve") || (request.method() === "POST" && /\/api\/(pages(?:\?|$)|blocks\/by-doc\/)/.test(request.url()))) unexpected.push(request.url());
      };
      page.on("request", track);
      await startFromHelp(page);
      await page.waitForSelector('[data-guide-overlay="highlight"][data-guide-busy] .guideCursor.dragging', { timeout: 30000 });
      await page.locator(".guideCard .guideLink", { hasText: "Skip this demo" }).click();
      await page.waitForSelector('[data-guide-overlay="highlight"]:not([data-guide-busy]) .guideCard');
      assertEq(await page.evaluate(() => window.getSelection().toString()), "", "skipping a demo clears its temporary selection");
      assertEq(new URL(page.url()).searchParams.get("block"), paperId, "arXiv demo opens the saved library copy");
      assertEq(unexpected.length, 0, "known paper needs no resolver or page creation");
      await page.waitForSelector('[data-guide="pdf.textLayer"] span:visible');
      page.off("request", track);
      await page.keyboard.press("Escape");
      await startFromHelp(page);
      await page.waitForSelector('[data-guide="add.urlInput"]:focus');
      await page.keyboard.press("Escape");
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("guide: a new account's empty library is offered the first tour as its welcome deck", async () => {
    await server.manage("create-user", "newcomer", "newcomer-pw");
    const newcomer = await new Account(server, "newcomer", "newcomer-pw").login();
    const ctx = await newcomer.context(browser, { suggestTours: true });
    const page = await openPage(ctx, `${server.base}/?ws=${newcomer.ws}`);
    try {
      await page.waitForSelector('[data-guide-offer="first-run"] .guideCard.welcomeDeck', { timeout: 15000 });
      assertEq(await page.locator(".guideDim").count(), 0, "the arrival offer dims nothing");
      assertEq(await page.locator(".guideCard .guideTitle").textContent(), "Welcome to Gamma");
      // What Gamma does, one slide at a time, adding a paper first; the first
      // slide carries the tour.
      assertEq(await page.locator(".welcomeStage .clip svg").count(), 1, "one drawing at a time");
      assertEq(await page.locator(".welcomeSlide").getAttribute("data-slide"), "paper-fetch");
      assertEq(await page.locator(".welcomeCount").textContent(), `1 / ${SLIDES}`);
      assertEq(await page.locator(".welcomeTour").textContent(), "Take the 2-minute tour");
      // The arrow keys and ‹ › turn the slides; no slide carries a setup
      // guide (those are in Help), and the last holds the Welcome page and Help.
      await page.keyboard.press("ArrowRight");
      assertEq(await page.locator(".welcomeCount").textContent(), `2 / ${SLIDES}`, "→ turns a slide");
      assertEq(await page.locator(".welcomeStage .clip svg").count(), 1, "the next slide's drawing in its place");
      await page.getByRole("button", { name: "Previous slide", exact: true }).click();
      assertEq(await page.locator(".welcomeCount").textContent(), `1 / ${SLIDES}`, "‹ turns back");
      const slides = [await page.locator(".welcomeSlide").getAttribute("data-slide")];
      for (let i = 1; i < SLIDES; i++) {
        await page.getByRole("button", { name: "Next slide", exact: true }).click();
        slides.push(await page.locator(".welcomeSlide").getAttribute("data-slide"));
      }
      assertEq(slides.join(), "paper-fetch,highlight-note,chat-figure,ink-pen,agent-chat", "five slides: add, highlight, ask, write, agents");
      assertEq(await page.locator(".welcomeWayIn").textContent(), "Open the Welcome page");
      assertEq(await page.locator(".welcomeHelp").textContent(), "Browse Help", "and Help beside it");
      assertEq(await page.locator(".welcomeSlide .guideFootnote").textContent(), "Everything else is in Help, in the account menu");
      assertEq(await page.getByRole("button", { name: "Next slide", exact: true }).isDisabled(), true, "the last slide ends the deck");
      await page.getByRole("button", { name: "Dismiss guide", exact: true }).click();
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertEq(await page.evaluate(() => JSON.parse(localStorage.getItem("gamma-guide:newcomer:first-run")).state), "dismissed");
      await page.reload();
      await page.waitForSelector('[data-guide="header.home"]');
      await page.waitForTimeout(4000);
      assertEq(await page.locator("[data-guide-offer]").count(), 0, "offered once per version");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("guide: the welcome deck's way in opens the seeded Welcome page and answers the offer", async () => {
    await server.manage("create-user", "arrival", "arrival-pw");
    const arrival = await new Account(server, "arrival", "arrival-pw").login();
    const ctx = await arrival.context(browser, { suggestTours: true });
    const page = await openPage(ctx, `${server.base}/?ws=${arrival.ws}`);
    try {
      await page.waitForSelector('[data-guide-offer="first-run"] .guideCard.welcomeDeck', { timeout: 15000 });
      for (let i = 1; i < SLIDES; i++) await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { name: "Open the Welcome page", exact: true }).click();
      // the deck goes; the PDF it opens may offer a tour of its own (suggestTours), so not every card
      await until(async () => await page.locator('[data-guide-offer="first-run"]').count() === 0, { what: "the welcome deck closed" });
      await until(() => new URL(page.url()).searchParams.has("block"), { what: "a page opens" });
      const { block } = await arrival.api(`/api/blocks/${new URL(page.url()).searchParams.get("block")}/subtree`);
      assertEq(block.properties?.seeded, "welcome", "the seeded Welcome page");
      assertEq(await page.evaluate(() => JSON.parse(localStorage.getItem("gamma-guide:arrival:first-run")).state), "done", "it answers the offer");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("guide: the welcome deck's Browse Help opens Help on its home and answers the offer", async () => {
    await server.manage("create-user", "browser", "browser-pw");
    const reader = await new Account(server, "browser", "browser-pw").login();
    const ctx = await reader.context(browser, { suggestTours: true });
    const page = await openPage(ctx, `${server.base}/?ws=${reader.ws}`);
    try {
      await page.waitForSelector('[data-guide-offer="first-run"] .guideCard.welcomeDeck', { timeout: 15000 });
      for (let i = 1; i < SLIDES; i++) await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { name: "Browse Help", exact: true }).click();
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      await help.waitFor();
      await until(async () => await page.locator('[data-guide-offer="first-run"]').count() === 0, { what: "the welcome deck closed" });
      await help.locator(".helpGroup").first().waitFor();
      assertEq(await help.locator(".helpTopic").count(), 0, "Help on its home");
      assertEq(await page.evaluate(() => JSON.parse(localStorage.getItem("gamma-guide:browser:first-run")).state), "done", "it answers the offer");
      assert(!new URL(page.url()).searchParams.has("block"), "no page opened");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // With AI connected, the finish card's Ask the paper opens Help on the AI
  // chat topic. The tour starts from the empty library's "Take the 2-minute
  // tour" and is walked by its Next buttons, the demos doing the rest.
  await step("guide: started from the empty library, the first tour's finish card asks the paper in Help when AI is connected", async () => {
    await server.manage("create-user", "asker", "asker-pw");
    const asker = await new Account(server, "asker", "asker-pw").login();
    const up = await asker.upload("/api/uploads", attentionPdf(makePdf), "attention.pdf", "application/pdf");
    const ctx = await asker.context(browser);
    await ctx.addInitScript((url) => {
      localStorage.setItem("gamma-guide-vars", JSON.stringify({ demoUrl: url }));
      localStorage.setItem("gamma-ai-login-check", "off");
    }, `/api/uploads/${up.doc_id}.pdf`);
    await fakeAiModels(ctx);
    const page = await openPage(ctx, `${server.base}/?ws=${asker.ws}`);
    try {
      await page.locator('[data-guide="home.empty"]').getByRole("button", { name: /Take the 2-minute tour/ }).click();
      await page.waitForSelector('[data-guide-overlay="add-demo"] .guideCard');
      for (const id of ["highlight", "area"]) {
        await page.waitForSelector(`[data-guide-overlay="${id}"]:not([data-guide-busy]) .guideCard`, { timeout: 30000 });
        await page.locator(".guideCard .uiBtn.primary", { hasText: "Next" }).click();
      }
      await page.waitForSelector('[data-guide-overlay="home"] .guideCard', { timeout: 30000 });
      await page.click('[data-guide="header.home"]');
      await page.waitForSelector('[data-guide-finish="first-run"] .guideCardFinish');
      assertEq((await page.locator('.guideNext [data-finish="ai"] small').textContent()).trim(), "How the AI chat reads it", "with AI, Ask the paper explains the chat");
      await page.locator('.guideNext [data-finish="ai"]').click();
      await page.getByRole("dialog", { name: "Help", exact: true }).locator('.helpTopic[data-topic="ai-chat"]').waitFor();
      assertEq(await page.locator(".guideCard").count(), 0, "the tile closed the finish card");
      assertEq(await page.evaluate(() => JSON.parse(localStorage.getItem("gamma-guide:asker:first-run")).state), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });
}
