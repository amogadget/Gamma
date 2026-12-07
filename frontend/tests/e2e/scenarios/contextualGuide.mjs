// The guide beside what the user is doing (docs/dev/onboarding.md): a tip
// comes beside its anchor, painted there first, dims nothing, and its
// Learn more opens Help on its topic. And the window moves the windows tour
// used to teach, kept with no tour: a double-click on a window's title
// folds it, a drag docks it, View brings a closed one back.
import { TOURS } from "../../../src/guide/tours/index.js";
import { assertOpensInPlace, guideProgress } from "../harness.mjs";

export async function contextualGuideScenarios(env) {
  const { server, browser, alice, step, until, assertEq, assertNoProblems, openPage, makePdf } = env;
  const paperOf = async (name, line) => {
    const up = await alice.upload("/api/uploads", makePdf([[line]]), `${name}.pdf`, "application/pdf");
    return alice.api(`/api/blocks/by-doc/${up.doc_id}`, { method: "POST", body: { default_title: name, source_url: up.source_url } });
  };

  await step("guide: double-clicking Chat's title folds it, a drag docks it at the bottom, and View brings closed windows back", async () => {
    const paper = await paperOf("Window paper", "Arrange your reading windows.");
    const ctx = await alice.context(browser);
    await ctx.route("**/api/ai/models*", (route) => route.fulfill({ json: { enabled: false, models: [], default: "" } }));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&block=${paper.id}`);
    try {
      await page.locator('[data-guide="notes.grip"]').waitFor();
      const grip = page.locator('[data-guide="chat.grip"]');
      await grip.waitFor();
      await grip.dblclick();
      await page.locator('.dockWindow.collapsed [data-guide="chat.grip"]').waitFor();
      await grip.dblclick();
      await until(async () => await page.locator('.dockWindow.collapsed [data-guide="chat.grip"]').count() === 0, { what: "a second double-click unfolds it" });
      // A press soon after the double-click that unfolded Chat reads as its
      // echo (Widgets.jsx, UNFOLD_ECHO_MS): the drag comes a moment later,
      // as a hand's would.
      await page.waitForTimeout(1000);
      const box = await grip.boundingBox();
      const viewport = page.viewportSize();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(viewport.width * 0.4, viewport.height * 0.85, { steps: 12 });
      await page.mouse.up();
      await page.locator('[data-panel-id="slot-bottom"] [data-guide="chat.grip"]').waitFor();
      // Both titles stay usable where they are.
      await page.locator('[data-guide="notes.grip"]').dblclick();
      await page.locator('.dockWindow.collapsed [data-guide="notes.grip"]').waitFor();
      await page.locator('[data-guide="notes.grip"]').dblclick();
      for (const [title, menu] of [["Chat", "AI Chat"], ["Notes", "Notes"]]) {
        await page.getByRole("button", { name: `Close ${title}`, exact: true }).click();
        await page.click('[data-guide="header.view"]');
        await page.locator(".menuPopover").getByRole("menuitemcheckbox", { name: menu, exact: true }).click();
        await page.getByRole("button", { name: `Close ${title}`, exact: true }).waitFor();
        await page.keyboard.press("Escape"); // the menu, which reaches over the window's header
      }
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // Every other guide settled, so the closed window's tip is the load's one
  // offer (and Show tips on, the account's copy too).
  await step("guide: a tip opens beside its anchor without dimming, and its Learn more opens Help on its topic", async () => {
    const paper = await paperOf("Tip paper", "A page to close a window on.");
    const settled = Object.fromEntries(Object.values(TOURS).filter((t) => t.id !== "window-closed")
      .map((t) => [t.id, { state: "dismissed", version: t.version }]));
    await alice.api("/api/prefs/profile", { method: "PATCH", body: { set: { tourProgress: settled, suggestTours: true } } });
    const ctx = await alice.context(browser, { suggestTours: true });
    await ctx.route("**/api/ai/models*", (route) => route.fulfill({ json: { enabled: false, models: [], default: "" } }));
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&block=${paper.id}`);
    try {
      await page.locator('[data-guide="chat.grip"]').waitFor();
      // the offer waits for the synced profile; a moment for it to load
      await page.waitForTimeout(1500);
      await assertOpensInPlace(page, '[data-guide-offer="window-closed"] .guideCard',
        () => page.getByRole("button", { name: "Close Chat", exact: true }).click(), { ms: 1500, what: "the tip's card" });
      const card = page.locator('[data-guide-offer="window-closed"] .guideCard');
      assertEq(await card.locator(".guideChip.tip").count(), 1, "a tip");
      assertEq(await page.locator(".guideDim").count(), 0, "it dims nothing");
      assertEq(await page.locator('[data-guide="header.view"][data-guide-active]').count(), 1, "beside the View button");
      const [c, v] = [await card.boundingBox(), await page.locator('[data-guide="header.view"]').boundingBox()];
      assertEq(c.y >= v.y + v.height - 1, true, "below it, as placed");
      await card.getByRole("button", { name: "Learn more" }).click();
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      await help.locator('.helpTopic[data-topic="windows-tabs"]').waitFor();
      await until(async () => await page.locator(".guideCard").count() === 0, { what: "Learn more closes the tip" });
      assertEq(await guideProgress(page, "alice", "window-closed"), "done", "and settles it");
      await page.keyboard.press("Escape");
      await help.waitFor({ state: "detached" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PATCH", body: { set: { tourProgress: {}, suggestTours: false } } });
    }
  });
}
