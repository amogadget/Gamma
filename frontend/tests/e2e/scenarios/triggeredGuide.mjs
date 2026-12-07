// Tips and hints (docs/dev/onboarding.md "Tips"): an offer comes right after
// the thing happened, beside it, without dimming the app; a tip is one card
// of one sentence, Got it, and Learn more opening Help on its topic; each is
// offered once per version and one per page load, never with Show tips off,
// and the card never takes the caret or closes the popover it points into.
// The setup guides start from Help. A fresh account, so no earlier scenario
// has seen these offers.
import { Account, FAKE_AI_MODELS, guideProgress, keyLabel, wanted } from "../harness.mjs";
import { closeEditor, editRow } from "./notes.mjs";
import { boxFraction, lineBox, linePosition, selectPdfText, waitForPdf } from "./pdf.mjs";
import { png } from "./pictures.mjs";
import { TOURS } from "../../../src/guide/tours/index.js";

export async function triggeredGuideScenarios(env) {
  const { server, browser, step, until, assert, assertEq, assertNoProblems, openPage, makePdf } = env;
  if (!wanted("triggered guide")) return;
  await server.manage("create-user", "tourist", "tourist-pw");
  const user = await new Account(server, "tourist", "tourist-pw").login();
  // The guides offered on everyday moves — a line break, "/", a paste, a
  // closed window, a few highlights, a fourth tab — would take the load's
  // only offer from the one a case is about: each case settles them, but
  // for those it names in `offers`.
  const EVERYDAY = ["new-note-key", "slash-menu", "paste-as", "mentions", "objects", "tabs", "command-palette", "settings",
    "paper-details", "window-closed", "new-chat", "pdf-switch", "assistant-changes", "ink-selection", "bib-link",
    "highlights", "notes", "note-review"];
  const open = async (query, { setup, seen = [], offers = [], ...opts } = {}) => {
    // Progress follows the account to every browser, so each case starts
    // with the account's copy cleared as well as a fresh browser.
    await user.api("/api/prefs/profile", { method: "PATCH", body: { set: { tourProgress: {} } } });
    const ctx = await user.context(browser, { suggestTours: true, ...opts });
    // `seen` settles any other guide this case would compete with for the
    // load's one offer slot.
    const settled = [...seen, ...EVERYDAY.filter((id) => !offers.includes(id))];
    // Only where nothing is recorded: the script runs on every navigation,
    // and a tour finished in this context stays finished.
    if (settled.length) await ctx.addInitScript((rows) => {
      for (const [id, version] of rows) {
        const key = `gamma-guide:tourist:${id}`;
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version, state: "dismissed" }));
      }
    }, settled.map((id) => [id, TOURS[id].version]));
    await setup?.(ctx);
    const page = await openPage(ctx, `${server.base}/?ws=${user.ws}${query}`);
    return { ctx, page };
  };
  const progress = (page, id, who = "tourist") => guideProgress(page, who, id);
  const primary = (page) => page.locator(".guideCard .uiBtn.primary");
  // A tip's card (tours/hints.js): one sentence, no steps to walk.
  const tipCard = (page, id) => page.locator(`[data-guide-offer="${id}"] .guideCard`);
  const assertTip = async (page, id, topic) => {
    const card = tipCard(page, id);
    await card.locator(".guideChip.tip").waitFor();
    assertEq(await page.locator(".guideDim").count(), 0, `the ${id} tip dims nothing`);
    assertEq(await card.getByRole("button", { name: "Show me" }).count(), 0, `the ${id} tip has no tour to start`);
    assertEq(await card.locator(".guideSegments, .guideCount").count(), 0, `the ${id} tip has no steps`);
    await card.getByRole("button", { name: "Got it" }).waitFor();
    if (topic) assertEq(await card.locator(".guideLearnMore").getAttribute("data-topic"), topic, `the ${id} tip's Learn more names its topic`);
  };
  // A text highlight from the selection popup's first colour (the note it
  // opens for typing is left open: an Esc would dismiss a tip it brought).
  const highlightText = async (page, paperId, needle) => {
    await selectPdfText(page, 1, needle);
    await page.locator(".plainTip .colorBtn").first().click();
    const made = await until(async () => (await user.api(`/api/blocks/${paperId}/subtree`)).block.children
      .find((b) => b.properties?.quote === needle), { what: `"${needle}" highlighted` });
    return made;
  };
  const paperOf = async (name, lines) => {
    const upload = await user.upload("/api/uploads", makePdf([lines]), `${name}.pdf`, "application/pdf");
    return user.api(`/api/blocks/by-doc/${upload.doc_id}`, { method: "POST", body: { default_title: `${name} paper`, source_url: upload.source_url } });
  };

  // Type /table into the row's block and close the editor: the table renders.
  const makeTable = async (page, rowText) => {
    await editRow(page, rowText);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("/table");
    await page.locator(".slashMenu .slashMenuItem", { hasText: "2×2 table" }).click();
    await until(async () => (await page.locator(".blockEditorCm .cm-content").textContent()).includes("|"), { what: "the table source is in the editor" });
    await closeEditor(page);
    await page.waitForSelector('[data-guide="notes.table"]');
  };

  await step("triggered guide: opening a page with a table offers nothing; making one offers the tables tip on it, whose Learn more opens Help; its cells and + work", async () => {
    const existing = await user.api("/api/pages", { method: "POST", body: { title: "Table page" } });
    await user.api("/api/blocks", { method: "POST", body: { parent_id: existing.id, content: "| a | b |\n|---|---|\n| 1 | 2 |" } });
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Grid page" } });
    // An older table above: the tip points at the one made.
    await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "| old | table |\n|---|---|\n| x | y |" } });
    const grid = await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "grid here" } });
    const gridContent = async () => (await user.api(`/api/blocks/${pg.id}/subtree`)).block.children.find((b) => b.id === grid.id)?.content || "";
    const { ctx, page } = await open(`&page=${existing.id}`);
    try {
      await page.waitForSelector('[data-guide="notes.table"]');
      await page.waitForTimeout(1500);
      assertEq(await page.locator("[data-guide-offer]").count(), 0, "a table that is merely there offers nothing");
      await page.goto(`${server.base}/?ws=${user.ws}&page=${pg.id}`);
      await makeTable(page, "grid here");
      await assertTip(page, "tables", "notes");
      const tables = page.locator('[data-guide="notes.table"]');
      const pointedAt = async (el) => (await el.getAttribute("data-guide-active")) !== null;
      await until(async () => await pointedAt(tables.nth(1)), { what: "the tip points at the table just made" });
      assert(!(await pointedAt(tables.nth(0))), "not at the page's older table");
      // Learn more: the tip is settled and Help opens on its topic.
      await tipCard(page, "tables").getByRole("button", { name: "Learn more" }).click();
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      await help.locator('.helpTopic[data-topic="notes"]').waitFor();
      await until(async () => await page.locator(".guideCard").count() === 0, { what: "Learn more closes the tip" });
      assertEq(await progress(page, "tables"), "done");
      await page.keyboard.press("Escape");
      await help.waitFor({ state: "detached" });
      // What the tip says, on the table it pointed at: a cell typed into in
      // place, and + adding a row.
      await tables.nth(1).locator("td").first().click();
      await page.locator(".mdTableCellInput .cm-content").fill("42");
      await page.keyboard.press("Enter");
      await until(async () => (await gridContent()).includes("42"), { what: "the cell edit is saved" });
      const rows = (await gridContent()).split("\n").filter((l) => l.startsWith("|")).length;
      await tables.nth(1).hover();
      const add = page.locator('[data-guide="notes.tableAdd"]').nth(1);
      await until(async () => (await add.evaluate((el) => getComputedStyle(el).opacity)) === "1", { what: "the hover-only + shows" });
      await add.click();
      await until(async () => (await gridContent()).split("\n").filter((l) => l.startsWith("|")).length === rows + 1, { what: "+ added a row" });
      await makeTable(page, "grid here");
      await page.waitForTimeout(1500);
      assertEq(await page.locator("[data-guide-offer]").count(), 0, "offered once per version");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: Got it on a tip reaches the account, and the account's other browsers are not offered it again", async () => {
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Answered grid" } });
    await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "first grid" } });
    await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "second grid" } });
    const first = await open(`&page=${pg.id}`);
    try {
      await makeTable(first.page, "first grid");
      await assertTip(first.page, "tables");
      await tipCard(first.page, "tables").getByRole("button", { name: "Got it" }).click();
      await until(async () => await first.page.locator(".guideCard").count() === 0, { what: "Got it closes the tip" });
      assertEq(await progress(first.page, "tables"), "done");
      await until(async () => (await user.api("/api/prefs/profile")).value?.tourProgress?.tables?.state === "done",
        { what: "the account holds the answer" });
      assertNoProblems(first.page);
    } finally { await first.ctx.close(); }
    // A browser with nothing in its own storage: the account's copy decides.
    // (Only the hints the table's Enter and "/" would offer are settled here.)
    const ctx = await user.context(browser, { suggestTours: true });
    await ctx.addInitScript((rows) => rows.forEach(([id, version]) =>
      localStorage.setItem(`gamma-guide:tourist:${id}`, JSON.stringify({ version, state: "dismissed" }))),
    ["new-note-key", "slash-menu"].map((id) => [id, TOURS[id].version]));
    const page = await openPage(ctx, `${server.base}/?ws=${user.ws}&page=${pg.id}`);
    try {
      await makeTable(page, "second grid");
      await page.waitForTimeout(1500);
      assertEq(await page.locator('[data-guide-offer="tables"]').count(), 0, "a tip answered in another browser is not offered here");
      assertEq(await progress(page, "tables"), undefined, "nothing came from this browser's storage");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: a pasted spreadsheet becomes a table and offers the tables tip too, as html or as cells chosen as Table", async () => {
    const clips = [
      { kind: "html", data: { "text/html": "<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>", "text/plain": "a\tb\n1\t2" } },
      { kind: "cells", data: { "text/plain": "a\tb\n1\t2" }, choose: "Table" },
    ];
    for (const clip of clips) {
      const pg = await user.api("/api/pages", { method: "POST", body: { title: `Pasted ${clip.kind}` } });
      await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "paste here" } });
      const { ctx, page } = await open(`&page=${pg.id}`);
      try {
        await editRow(page, "paste here");
        await page.keyboard.press("Shift+Enter");
        await page.evaluate((data) => {
          const dt = new DataTransfer();
          for (const [type, value] of Object.entries(data)) dt.setData(type, value);
          document.querySelector(".blockEditorCm .cm-content")
            .dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
        }, clip.data);
        if (clip.choose) await page.locator(".slashMenu .slashMenuItem", { hasText: clip.choose }).first().click();
        // (the caret rests after it, so the editor shows it as a table)
        await until(async () => await page.locator(".blockEditorCm .cmTableWidget").count() === 1, { what: `the ${clip.kind} paste became a table` });
        await closeEditor(page);
        await assertTip(page, "tables");
        await tipCard(page, "tables").getByRole("button", { name: "Got it" }).click();
        await until(async () => await page.locator(".guideCard").count() === 0);
        assertNoProblems(page);
      } finally { await ctx.close(); }
    }
  });

  await step("triggered guide: the table's corner handle selects the whole table; the menu or Delete removes it", async () => {
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Table removal" } });
    const table = "| a | b |\n|---|---|\n| 1 | 2 |";
    const byMenu = await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: `before\n\n${table}\n\nafter` } });
    const byKey = await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: table } });
    const content = async (id) => (await user.api(`/api/blocks/${pg.id}/subtree`)).block.children.find((b) => b.id === id)?.content;
    const { ctx, page } = await open(`&page=${pg.id}`, { suggestTours: false });
    try {
      const corner = page.locator('[data-guide="notes.tableCorner"]');
      await corner.first().waitFor({ state: "attached" });
      assertEq(await corner.count(), 2, "every editable table has a corner handle");
      // Tips are off here; any card left would sit by the corner, and the
      // object menu it opens is taller than a card's clearance.
      if (await page.locator(".guideCard").count()) {
        await page.locator(".guideCard .guideClose").click();
        await until(async () => await page.locator(".guideCard").count() === 0);
      }
      await page.locator('[data-guide="notes.table"]').first().hover();
      await corner.first().click();
      await page.waitForSelector(".mdObjectSelected");
      await page.getByRole("menuitem", { name: "Delete table" }).click();
      await until(async () => await content(byMenu.id) === "before\n\nafter", { what: "the table left its block, the text around it stayed" });
      await page.locator('[data-guide="notes.table"]').first().hover();
      await corner.first().click();
      await page.waitForSelector(".mdObjectSelected");
      await page.keyboard.press("Delete");
      await until(async () => (await content(byKey.id)) === "", { what: "Delete removed the selected table" });
      assertEq(await page.locator('[data-guide="notes.table"]').count(), 0);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: a new share link offers the sharing tip at the link, inside the popover, which stays open", async () => {
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Shared page" } });
    const { ctx, page } = await open(`&page=${pg.id}`);
    try {
      await page.click('[data-guide="header.share"]');
      await page.locator(".sharePopover").getByRole("button", { name: "Share", exact: true }).click();
      await assertTip(page, "sharing", "sharing");
      assertEq(await page.locator('[data-guide="share.link"][data-guide-active]').count(), 1, "it points at the link");
      assertEq(await page.locator(".sharePopover").count(), 1, "the tip does not close the popover it points into");
      // the popover stays usable under the card
      await page.locator(".sharePopover").getByRole("button", { name: "Anyone", exact: true }).click();
      await page.locator(".sharePopover").getByText("Anyone with the link can read this page.").waitFor();
      await tipCard(page, "sharing").getByRole("button", { name: "Got it" }).click();
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertEq(await page.locator(".sharePopover").count(), 1, "nor does its Got it");
      assertEq(await progress(page, "sharing"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: a cited AI reply offers the citations tip at the citation", async () => {
    const quote = "Rydberg atoms interact strongly";
    const paper = await paperOf("Cited", ["Introduction", `${quote} over long distances.`]);
    const models = { enabled: true, models: [{ id: "demo:model", provider: "demo", provider_name: "Demo", model: "model" }], default: "demo:model" };
    const reply = `As the paper puts it [p. 1](/?page=${paper.id}&pdf_page=1&quote=${encodeURIComponent(quote)}).`;
    const { ctx, page } = await open(`&page=${paper.id}`, { setup: async (ctx) => {
      await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
      await ctx.route("**/api/ai/models*", (route) => route.fulfill({ json: models }));
      await ctx.route("**/api/ai/chat", (route) => route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({ delta: reply }) + "\n" }));
    } });
    try {
      await page.waitForSelector('[data-guide="pdf.textLayer"] span');
      const input = page.getByRole("combobox", { name: "Message AI" });
      await input.fill("What does it say about interactions?");
      await input.press("Enter");
      await assertTip(page, "citations", "ai-chat");
      assertEq(await page.locator('[data-guide="chat.citation"][data-guide-active]').count(), 1, "it points at the reply's citation");
      await tipCard(page, "citations").getByRole("button", { name: "Got it" }).click();
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertEq(await progress(page, "citations"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: the math hint keeps the caret in the editor", async () => {
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Math page" } });
    await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "Energy" } });
    const { ctx, page } = await open(`&page=${pg.id}`);
    try {
      await editRow(page, "Energy");
      await page.keyboard.type(" $E=mc");
      await page.waitForSelector('[data-guide-offer="math-keys"] .guideCard');
      assertEq(await page.locator(".guideCard .guideStep").textContent(), "Tip");
      await page.getByRole("button", { name: "Got it" }).click();
      await until(async () => await page.locator(".guideCard").count() === 0);
      assert(await page.evaluate(() => !!document.activeElement?.closest(".cm-content")), "the editor keeps focus");
      await page.keyboard.type("^2");
      assert((await page.locator(".blockEditorCm .cm-content").textContent()).includes("E=mc^2"), "typing goes on in place");
      assertEq(await progress(page, "math-keys"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: the fourth trip home offers the Ctrl+P hint", async () => {
    await user.api("/api/pages", { method: "POST", body: { title: "Trip page" } });
    const { ctx, page } = await open("");
    try {
      for (let trip = 1; trip <= 4; trip++) {
        await page.locator(".pageCard, .fileRow", { hasText: "Trip page" }).first().dblclick();
        await until(async () => new URL(page.url()).searchParams.has("block") || new URL(page.url()).searchParams.has("page"));
        assertEq(await page.locator("[data-guide-offer]").count(), 0, `no hint before trip ${trip} ends`);
        await page.click('[data-guide="header.home"]');
      }
      await page.waitForSelector('[data-guide-offer="quick-open"] .guideCard');
      await page.getByRole("button", { name: "Got it" }).click();
      assertEq(await progress(page, "quick-open"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: the first link jump offers the Back hint; Back returns and retires it", async () => {
    const target = await user.api("/api/pages", { method: "POST", body: { title: "Jump target" } });
    const source = await user.api("/api/pages", { method: "POST", body: { title: "Jump source" } });
    await user.api("/api/blocks", { method: "POST", body: { parent_id: source.id, content: `See [Jump target](/?page=${target.id})` } });
    const { ctx, page } = await open(`&page=${source.id}`);
    try {
      assertEq(await page.locator('[data-guide="header.back"]').count(), 0, "no Back before a jump");
      await page.locator("a.gammaLinkCard", { hasText: "Jump target" }).click();
      await until(() => new URL(page.url()).searchParams.get("page") === target.id || new URL(page.url()).searchParams.get("block") === target.id,
        { what: "the link opened its page" });
      await page.waitForSelector('[data-guide-offer="back"] .guideCard');
      assertEq(await page.locator(".guideCard .guideStep").textContent(), "Tip");
      assertEq(await page.locator(".guideDim").count(), 0, "a hint does not dim the app");
      // Going back on their own is what the hint teaches: it retires it.
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await until(() => [new URL(page.url()).searchParams.get("page"), new URL(page.url()).searchParams.get("block")].includes(source.id),
        { what: "Back returned to the source page" });
      await until(async () => await page.locator(".guideCard").count() === 0, { what: "the hint went with the first Back" });
      assertEq(await progress(page, "back"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: joining a shared workspace offers the workspaces tip at the account button; opening the menu that lists it answers it", async () => {
    await server.manage("create-workspace", "Tour lab", "tourist", "shared");
    const { ctx, page } = await open("");
    try {
      await tipCard(page, "workspaces").waitFor({ timeout: 10000 });
      await assertTip(page, "workspaces", "workspaces");
      assertEq(await page.locator('[data-guide="header.account"][data-guide-active]').count(), 1, "it points at the account button");
      await page.click('[data-guide="header.account"]');
      await until(async () => await page.locator('[data-guide-offer="workspaces"]').count() === 0, { what: "opening the menu answers the tip" });
      assertEq(await progress(page, "workspaces"), "done");
      await page.locator('[data-guide="account.workspaces"] .wsItem', { hasText: "Tour lab" }).waitFor();
      assertEq(await page.locator(".userPopover").count(), 1, "the menu stays open, the card out of its way");
      await page.keyboard.press("Escape");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: the export hint comes with the menu that holds Export, on a page worth exporting", async () => {
    const upload = await user.upload("/api/uploads", makePdf([["Annotated", "A line to mark."]]), "annotated.pdf", "application/pdf");
    const paper = await user.api(`/api/blocks/by-doc/${upload.doc_id}`, { method: "POST", body: { default_title: "Annotated paper", source_url: upload.source_url } });
    // `annotatedPage` counts what blocksToHighlights returns, which needs a
    // place on the page on each block, not just its page.
    for (let i = 0; i < 5; i++) {
      const rect = { x1: 60, y1: 60 + i * 20, x2: 480, y2: 78 + i * 20 };
      await user.api("/api/blocks", { method: "POST", body: { parent_id: paper.id, content: `Marked ${i}`,
        properties: { quote: "A line to mark.", color: "rgba(255, 229, 100, 0.55)",
          pdf_position: { pageNumber: 1, width: 612, height: 792, boundingRect: rect, rects: [rect] } } } });
    }
    const { ctx, page } = await open(`&page=${paper.id}`, { seen: ["workspaces"] });
    try {
      await waitForPdf(page);
      await page.click('[data-guide="header.view"]');
      await page.waitForSelector('[data-guide-offer="export-page"] .guideCard');
      assertEq(await page.locator(".guideDim").count(), 0, "a hint never dims the app");
      assertEq(await page.locator(".menuPopover").count(), 1, "the menu it points into stays open");
      assertEq(await page.locator(".guideCard .clip").count(), 0, "a hint is a card of words");
      await page.getByRole("button", { name: "Got it" }).click();
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertEq(await progress(page, "export-page"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: closing a window offers where it waits; bringing it back retires the hint", async () => {
    const upload = await user.upload("/api/uploads", makePdf([["Closing windows", "A page to read."]]), "closing.pdf", "application/pdf");
    const paper = await user.api(`/api/blocks/by-doc/${upload.doc_id}`, { method: "POST", body: { default_title: "Closing paper", source_url: upload.source_url } });
    const { ctx, page } = await open(`&page=${paper.id}`, { seen: ["workspaces"], offers: ["window-closed"] });
    try {
      await waitForPdf(page);
      await page.getByRole("button", { name: "Close Chat", exact: true }).click();
      await page.waitForSelector('[data-guide-offer="window-closed"] .guideCard');
      assertEq(await page.locator(".guideDim").count(), 0, "a hint never dims the app");
      assertEq(await page.locator('[data-guide="header.view"][data-guide-active]').count(), 1, "it points at the View menu");
      // Opening View, as the card says, answers it: the card goes before it
      // can cover the menu's Windows rows, and the window comes back.
      await page.click('[data-guide="header.view"]');
      await until(async () => await page.locator('[data-guide-offer="window-closed"]').count() === 0, { what: "opening View answers the card" });
      assertEq(await progress(page, "window-closed"), "done");
      await page.locator(".menuPopover").getByRole("menuitemcheckbox", { name: "AI Chat", exact: true }).click();
      await page.getByRole("button", { name: "Close Chat", exact: true }).waitFor();
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: the first New chat says the conversation is in History, and that Alt+click discards", async () => {
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Kept chat page" } });
    await user.api(`/api/chats/${pg.id}`, { method: "PUT", body: { messages: [{ role: "user", text: "Keep me" }, { role: "ai", text: "Kept for later." }] } });
    const { ctx, page } = await open(`&page=${pg.id}`, { offers: ["new-chat"], setup: async (ctx) => {
      await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
      await ctx.route("**/api/ai/models*", (route) => route.fulfill({ json: FAKE_AI_MODELS }));
    } });
    try {
      await until(async () => (await page.locator(".chatPanel").innerText()).includes("Kept for later."), { what: "the conversation shows" });
      await page.getByRole("button", { name: "New chat", exact: true }).click();
      await page.waitForSelector('[data-guide-offer="new-chat"] .guideCard');
      assertEq(await page.locator('[data-guide="chat.history"][data-guide-active]').count(), 1, "it points at History");
      assert((await page.textContent(".guideCard")).includes(keyLabel("Alt")), "and names the Alt+click");
      await page.getByRole("button", { name: "Got it" }).click();
      assertEq(await progress(page, "new-chat"), "done");
      assertEq((await user.api(`/api/chat-history?bucket=${pg.id}`)).sessions.length, 1, "the conversation went into History");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: where Enter makes a new line, a line break in a note offers the key that makes a new one, and the editor keeps its caret", async () => {
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Enter page" } });
    await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "First thought" } });
    await user.api("/api/prefs/profile", { method: "PATCH", body: { set: { enterNewBlock: false } } });
    const { ctx, page } = await open(`&page=${pg.id}`, { offers: ["new-note-key"] });
    try {
      await editRow(page, "First thought");
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.waitForSelector('[data-guide-offer="new-note-key"] .guideCard');
      assertEq(await page.locator(".guideCard kbd", { hasText: keyLabel("Shift") }).count() > 0, true, "it shows Shift+Enter as keys");
      await page.keyboard.type("same note");
      assert((await page.locator(".blockEditorCm .cm-content").textContent()).includes("same note"), "typing goes on in place");
      await page.getByRole("button", { name: "Got it" }).click();
      assertEq(await progress(page, "new-note-key"), "done");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await user.api("/api/prefs/profile", { method: "PATCH", body: { set: { enterNewBlock: true } } });
    }
  });

  const MARK_LINES = ["Alpha line to mark", "Bravo line to mark", "Charlie line to mark", "Delta line to mark",
    "Echo line to mark", "Foxtrot line to mark", "Golf line to mark"];

  await step("triggered guide: the third highlight of a load offers the highlights tip at the highlight made last", async () => {
    const paper = await paperOf("Marked", MARK_LINES);
    const { ctx, page } = await open(`&page=${paper.id}`, { seen: ["workspaces"], offers: ["highlights"] });
    try {
      await waitForPdf(page);
      let last = null;
      for (const [i, line] of MARK_LINES.slice(0, 3).entries()) {
        if (i) assertEq(await page.locator("[data-guide-offer]").count(), 0, `nothing before the third highlight (${i} made)`);
        last = await highlightText(page, paper.id, line);
      }
      await assertTip(page, "highlights", "highlights");
      await until(async () => await page.locator(`[data-guide="pdf.highlight"][data-guide-active][data-hl-id="${last.id}"]`).count() === 1,
        { what: "the tip points at the highlight made last" });
      await tipCard(page, "highlights").getByRole("button", { name: "Got it" }).click();
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertEq(await progress(page, "highlights"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: the sixth text highlight offers the highlighters tip at the strip; one turned on first retires it", async () => {
    const paper = await paperOf("Marker", MARK_LINES);
    const first = await open(`&page=${paper.id}`, { seen: ["workspaces"] });
    try {
      await waitForPdf(first.page);
      for (const line of MARK_LINES.slice(0, 6)) await highlightText(first.page, paper.id, line);
      await assertTip(first.page, "highlighters", "highlights");
      assertEq(await first.page.locator('[data-guide="viewer.highlighter"][data-guide-active]').count(), 1, "it points at the highlighters");
      await tipCard(first.page, "highlighters").getByRole("button", { name: "Got it" }).click();
      assertEq(await progress(first.page, "highlighters"), "done");
      assertNoProblems(first.page);
    } finally { await first.ctx.close(); }
    // Someone who turns one on already knows them: no tip, now or later.
    const other = await paperOf("Armed", MARK_LINES);
    const armed = await open(`&page=${other.id}`, { seen: ["workspaces"] });
    try {
      await waitForPdf(armed.page);
      const strip = armed.page.locator('[data-guide="viewer.highlighter"] button').first();
      await strip.click();
      await until(async () => (await strip.getAttribute("aria-pressed")) === "true", { what: "the highlighter is on" });
      await until(async () => await progress(armed.page, "highlighters") === "done", { what: "turning one on retires the tip" });
      await strip.click();
      await until(async () => (await strip.getAttribute("aria-pressed")) === "false", { what: "and off again" });
      for (const line of MARK_LINES.slice(0, 6)) await highlightText(armed.page, other.id, line);
      await armed.page.waitForTimeout(1000);
      assertEq(await armed.page.locator("[data-guide-offer]").count(), 0, "the sixth highlight offers nothing");
      assertNoProblems(armed.page);
    } finally { await armed.ctx.close(); }
  });

  await step("triggered guide: highlights left to check after a replacement offer the review tip at the Document button; opening a review card retires it", async () => {
    const lines1 = ["Results were measured twice", "A sentence that later changed"];
    const lines2 = ["Results were measured twice", "A sentence that was rewritten"];
    const up1 = await user.upload("/api/uploads", makePdf([lines1]), "first.pdf", "application/pdf");
    const up2 = await user.upload("/api/uploads", makePdf([lines2]), "second.pdf", "application/pdf");
    const paper = await user.api(`/api/blocks/by-doc/${up2.doc_id}`, { method: "POST", body: { default_title: "Replaced paper", source_url: up2.source_url } });
    // the second line matched roughly in the new version: dashed, to review
    await user.api("/api/blocks", { method: "POST", body: { parent_id: paper.id, content: "",
      properties: { quote: lines2[1], color: "rgba(255, 226, 143, 0.4)", pdf_position: { ...linePosition(1, lines2[1]), approx: true, match: 0.8,
        prev: { doc_id: up1.doc_id, pageNumber: 1, rects: [boxFraction(lineBox(1, lines1[1]))], quote: lines1[1] } } } } });
    const { ctx, page } = await open(`&page=${paper.id}`, { seen: ["workspaces"] });
    try {
      await waitForPdf(page);
      await tipCard(page, "highlight-review").waitFor({ timeout: 15000 });
      await assertTip(page, "highlight-review", "highlights");
      assertEq(await page.locator('[data-guide="page.document"][data-guide-active]').count(), 1, "the tip points at the Document button");
      // What it says: Review, in that menu, opens the first card. (The
      // card stays over the menu's Review row as the menu opens, so the
      // row is pressed by its event.)
      await page.click('[data-guide="page.document"]');
      await page.locator('[data-guide="page.review"]').dispatchEvent("click");
      await page.locator('[data-guide="pdf.reviewCard"]').waitFor();
      await until(async () => await page.locator('[data-guide-offer="highlight-review"]').count() === 0, { what: "opening a review card retires the tip" });
      assertEq(await progress(page, "highlight-review"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // A page's tab is emitted by another effect of the commit its page.opened
  // came with: both reach the guide (useGuide's queue keeps the later one).
  await step("triggered guide: the fourth page to get a tab offers the tabs hint; a tab's menu answers it", async () => {
    const titles = ["Tab one", "Tab two", "Tab three", "Tab four"];
    const made = [];
    for (const title of titles) made.push(await user.api("/api/pages", { method: "POST", body: { title } }));
    await user.api("/api/prefs/open-tabs", { method: "PUT", body: { value: [] } });
    const { ctx, page } = await open(`&page=${made[0].id}`, { seen: ["workspaces"], offers: ["tabs"] });
    try {
      await page.locator(".topbar .tabStrip .tab", { hasText: "Tab one" }).waitFor();
      for (const title of titles.slice(1)) {
        assertEq(await page.locator('[data-guide-offer="tabs"]').count(), 0, `not before the fourth tab (${title} next)`);
        await page.keyboard.press("ControlOrMeta+p");
        await page.getByRole("dialog", { name: "Open a page" }).getByRole("textbox").fill(title);
        await until(async () => (await page.locator('[role="option"][data-kind="page"]').count()) === 1, { what: `${title} listed` });
        await page.keyboard.press("Enter");
        await page.locator(".topbar .tabStrip .tab", { hasText: title }).waitFor();
      }
      await page.waitForSelector('[data-guide-offer="tabs"] .guideCard');
      await page.locator(".topbar .tabStrip .tab", { hasText: "Tab two" }).click({ button: "right" });
      await until(async () => await page.locator('[data-guide-offer="tabs"]').count() === 0, { what: "a tab's menu answers the hint" });
      assertEq(await progress(page, "tabs"), "done");
      await page.keyboard.press("Escape");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await user.api("/api/prefs/open-tabs", { method: "PUT", body: { value: [] } });
    }
  });

  await step("triggered guide: the Files window's first showing says what it holds, and a picture placed says how to work it", async () => {
    const upload = await user.upload("/api/uploads", makePdf([["Pictures and files", "A page to put a picture on."]]), "pics.pdf", "application/pdf");
    const paper = await user.api(`/api/blocks/by-doc/${upload.doc_id}`, { method: "POST", body: { default_title: "Picture paper", source_url: upload.source_url } });
    const files = await open(`&page=${paper.id}`, { seen: ["workspaces"], offers: ["files-window"] });
    try {
      await waitForPdf(files.page);
      // Nothing is suggested until the synced profile has loaded: a window
      // shown in that first moment is hidden and shown again (View stays open).
      await files.page.click('[data-guide="header.view"]');
      const row = files.page.locator(".menuPopover").getByRole("menuitemcheckbox", { name: "Files", exact: true });
      let offered = false;
      for (let tries = 0; tries < 5 && !offered; tries++) {
        if (tries) await row.click(); // hide it again
        await row.click();
        offered = await files.page.locator('[data-guide-offer="files-window"] .guideCard .guideChip.tip')
          .waitFor({ timeout: 3000 }).then(() => true, () => false);
      }
      assert(offered, "the Files window hint was never offered");
      assertEq(await files.page.locator('[data-guide="files.grip"][data-guide-active]').count(), 1, "it points at the Files window");
      await files.page.getByRole("button", { name: "Got it" }).click();
      assertEq(await progress(files.page, "files-window"), "done");
      assertNoProblems(files.page);
    } finally { await files.ctx.close(); }
    const pics = await open(`&page=${paper.id}`, { seen: ["workspaces"], offers: ["pictures"] });
    try {
      await waitForPdf(pics.page);
      await pics.page.click('[data-guide="pdf.inkButton"]');
      await pics.page.waitForSelector(".pdfInkBar");
      const chooser = pics.page.waitForEvent("filechooser");
      await pics.page.click(".pdfInkBar button[aria-label='Picture']");
      await (await chooser).setFiles({ name: "guide.png", mimeType: "image/png", buffer: png(120, 80) });
      await pics.page.waitForSelector('[data-guide-offer="pictures"] .guideCard .guideChip.tip', { timeout: 15000 });
      assertEq(await pics.page.locator('[data-guide="picture.toolbar"][data-guide-active]').count(), 1, "it points at the picture's bar");
      await pics.page.getByRole("button", { name: "Got it" }).click();
      assertEq(await progress(pics.page, "pictures"), "done");
      assertNoProblems(pics.page);
    } finally { await pics.ctx.close(); }
  });

  // A setup guide (docs/dev/onboarding.md, "Setup guides"), started from its
  // Help topic's Set it up: its steps open Settings at their pane, its card
  // lists them, a step ticks from its event whether or not it is showing, a
  // run the last load left comes back as a card in the corner that resumes
  // at the first step not done, and a step's card is placed from its own
  // anchor before it is painted (no frame beside the last step's place).
  await step("triggered guide: a setup guide starts from Help, opens Settings, lists its steps, resumes after a reload and ticks from its event", async () => {
    const { ctx, page } = await open("");
    try {
      await page.click('[data-guide="header.account"]');
      await page.getByRole("menuitem", { name: /^Help\b/ }).click();
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      await help.waitFor();
      await help.getByRole("searchbox").or(help.locator("input").first()).first().fill("assistant");
      await help.locator('.helpResults .helpRow[data-topic="assistants"]').click();
      await help.locator('.helpTopic[data-topic="assistants"] button.uiBtn.primary', { hasText: "Set it up" }).click();
      await page.waitForSelector('[data-guide-overlay="assistant-setup"] .guideCard .clip[data-media="assistant-connect"] svg');
      await page.waitForSelector('[data-guide="settings.assistantSetup"][data-guide-active]');
      assertEq(await help.count(), 0, "Help made way for the guide");
      assertEq(await page.locator(".guideCard .guideChecklist li").count(), 3, "the card lists the guide's steps");
      assertEq(await page.locator(".guideCard .guideSegments").count(), 0, "a list in place of the bar");
      assertEq(await page.locator(".guideCard .guideChip.turn").count(), 1, "the step waits for the connection: your turn");
      assertEq(await page.locator(".guideDim").count(), 0, "a step at a control dims nothing");
      // A dialog opened over the control (as the API key dialog opens over
      // the Zotero link dialog): the ring lets go of what cannot be seen and
      // the card waits in the corner, back beside the control once it closes.
      await page.evaluate(() => {
        const cover = document.createElement("div");
        cover.className = "reportOverlay e2eCover";
        cover.innerHTML = '<div class="reportModal" role="dialog" aria-label="Cover" style="width: 92vw; height: 92vh"></div>';
        document.body.appendChild(cover);
      });
      await page.waitForSelector('[data-guide-overlay="assistant-setup"] .guideCard.guideCardCorner');
      assertEq(await page.locator(".guideRing").count(), 0, "nothing ringed under the dialog");
      await page.evaluate(() => document.querySelector(".e2eCover").remove());
      await page.waitForSelector(".guideRing");
      assertEq(await page.locator('[data-guide-overlay="assistant-setup"] .guideCard.guideCardCorner').count(), 0, "beside the control again");
      // Left for a terminal and the browser: the next load offers to go on.
      await page.reload();
      await page.waitForSelector('[data-guide-offer="assistants"] .guideCard.guideCardCorner');
      assertEq((await page.locator('[data-guide-offer="assistants"] .guideStep').textContent()).trim(), "Setup guide · 0 of 3 done");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.waitForSelector('[data-guide-overlay="assistant-setup"] .guideCard');
      await page.waitForSelector('[data-guide="settings.assistantSetup"]');
      // The assistant connects elsewhere; Settings reads its list again when
      // the window gets the focus back, and the step is done.
      await user.api("/api/integrations/tokens", { method: "POST", body: { name: "e2e assistant", scope: "read", expires_in_days: 1 } });
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForSelector('[data-guide-overlay="assistant-setup"] .guideChip.done');
      await page.waitForSelector('[data-guide-overlay="assistant-ask"] .guideCard.guideCardCentered');
      assertEq(await page.locator(".guideChecklist li.done").count(), 1, "ticked in the list");
      // From the centred card to one beside a Settings control: its first
      // frame is already there, never where the centred card was (it may
      // follow the pane's scroll by a few pixels after).
      const centred = await page.locator(".guideCard").boundingBox();
      await page.evaluate(() => {
        window.__firstAccess = null;
        const look = () => {
          const el = document.querySelector('[data-guide-overlay="assistant-access"] .guideCard');
          const r = el?.getBoundingClientRect();
          if (r && r.width > 0 && getComputedStyle(el).visibility !== "hidden") window.__firstAccess = { x: r.left, y: r.top };
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      await primary(page).click();
      await page.waitForSelector('[data-guide-overlay="assistant-access"] .guideCard');
      const firstFrame = await until(() => page.evaluate(() => window.__firstAccess), { what: "the access card's first frame" });
      await page.waitForTimeout(800);
      const settledBox = await page.locator('[data-guide-overlay="assistant-access"] .guideCard').boundingBox();
      assert(Math.hypot(firstFrame.x - settledBox.x, firstFrame.y - settledBox.y) < 40,
        `the access card was first painted at (${firstFrame.x}, ${firstFrame.y}), settled at (${settledBox.x}, ${settledBox.y})`);
      assert(Math.hypot(firstFrame.x - centred.x, firstFrame.y - centred.y) > 40, "not first where the centred card was");
      await page.waitForSelector('[data-guide="settings.assistantAccess"][data-guide-active]');
      await primary(page).click();
      await until(async () => await page.locator(".guideCard").count() === 0);
      assertEq(await progress(page, "assistants"), "done");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("triggered guide: Show tips off in Settings stops offers on every device", async () => {
    const pg = await user.api("/api/pages", { method: "POST", body: { title: "Quiet table" } });
    await user.api("/api/blocks", { method: "POST", body: { parent_id: pg.id, content: "quiet grid" } });
    const home = await open("");
    try {
      await home.page.click('[data-guide="header.account"]');
      await home.page.getByRole("menuitem", { name: "Settings…" }).click();
      await home.page.locator(".settingsNavBtn", { hasText: "Help & diagnostics" }).click();
      const toggle = home.page.getByRole("checkbox", { name: "Show tips" });
      assert(await toggle.isChecked(), "on by default");
      await toggle.click({ force: true });
      await until(async () => (await user.api("/api/prefs/profile")).value?.suggestTours === false, { what: "the switch reaches the account" });
      assertNoProblems(home.page);
    } finally { await home.ctx.close(); }
    // Another browser still holds "on" locally; the account's "off" wins
    // there too, so making a table offers nothing.
    const { ctx, page } = await open(`&page=${pg.id}`, { setup: (ctx) => ctx.addInitScript(() => localStorage.removeItem("gamma-guide:tourist:tables")) });
    try {
      await makeTable(page, "quiet grid");
      await page.waitForTimeout(1500);
      assertEq(await page.locator("[data-guide-offer]").count(), 0, "no offer while suggestions are off");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });
}
