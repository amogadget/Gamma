// The Help panel (frontend/src/help/, docs/dev/help.md): F1 and Ctrl+Shift+/
// open it on its home with the search focused, move the focus into it and
// close it; the account menu's Help opens it and a topic opens and goes
// back; presses inside it leave the popover behind it open; over Settings it
// sits in Settings' own column, presses inside it keep Settings, and Esc
// closes Help alone. Its search finds topics, shortcuts (the keyboard topic
// opens at one) and Settings rows (Settings opens on one). A topic's clips
// play while in view, pause on Pause or out of view, replay, seek to a
// pressed step and light their steps in turn; its needs say what is met;
// Show me rings the real control as a run with no counter, Back to Help
// returns. The (?) shows its hover card on rest and opens Help on a press,
// never a card on touch; a pane's Learn more opens its topic beside it. No
// tip is offered while Help is open. On a phone Help is a full panel whose
// Back goes topic → home → closed; under reduced motion the clips rest on
// their still. The Show tips switch is the suggestTours preference, and New
// in {version} lists what came in lately. What's new opens by itself once
// for an account on the first load of a newer version that brought a
// feature, and never for a new account or with Show tips off. Closed, it fades once
// where it stood (docked, it goes with Settings' column), never back up.
import { Account, arrived, wanted, settingsPane, sleep } from "../harness.mjs";
import { TOPICS } from "../../../src/help/topics.js";
import { compareVersions, newTopics, parseVersion, whatsNewOf } from "../../../src/help/whatsNew.js";
import { TOURS } from "../../../src/guide/tours/index.js";

export async function helpScenarios(env) {
  const { server, browser, alice, step, assert, assertEq, assertNoProblems, openPage, until } = env;
  if (!wanted("help")) return;
  const help = (page) => page.getByRole("dialog", { name: "Help", exact: true });
  const settingsDialog = (page) => page.getByRole("dialog", { name: "Settings", exact: true });
  const focusIn = (page, selector) => page.evaluate((sel) => !!document.activeElement?.closest(sel), selector);
  const liveCard = ".helpCard:not([data-leaving])";
  async function open(ctx, extra = "") {
    const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}${extra}`);
    await page.locator('[data-guide="header.account"]').first().waitFor();
    return page;
  }
  async function openSettings(page, pane) {
    await page.locator('[data-guide="header.account"]').first().click();
    await page.getByRole("menuitem", { name: "Settings…", exact: true }).click();
    await settingsDialog(page).waitFor();
    if (pane) await settingsPane(page, pane);
  }
  // Help on a topic, from its home's row.
  async function openTopic(page, id) {
    if (!(await help(page).count())) {
      await page.keyboard.press("F1");
      await help(page).waitFor();
    }
    const row = help(page).locator(`.helpGroup .helpRow[data-topic="${id}"]`);
    await row.scrollIntoViewIfNeeded();
    await row.click();
    await help(page).locator(`.helpTopic[data-topic="${id}"]`).waitFor();
  }
  // A part's clock (Clip.jsx: m-loop on the part's .clipClock): where it
  // stands in its loop, 0 → 1 (1 at rest), and its length in seconds.
  const clockAt = (part) => part.evaluate((el) => ({
    t: Number(getComputedStyle(el).getPropertyValue("--m-t")), len: Number(getComputedStyle(el).getPropertyValue("--m-len")),
  }));
  // Whether the clock moves between two reads `ms` apart.
  const moving = async (part, ms = 300) => {
    const a = (await clockAt(part)).t;
    await sleep(ms);
    return (await clockAt(part)).t !== a;
  };
  // Whether the clock stands still: a pause asked of a CSS animation is
  // pending until the next frame, the clock still moving till then, so its
  // m-loop is first let settle.
  const still = async (part) => {
    await part.evaluate((el) => el.getAnimations().find((a) => a.animationName === "m-loop")?.ready);
    return !(await moving(part));
  };
  // How lit each step of a part is, 0 → 1: its number disc's fill measured
  // between the plain fill and the accent (help.css --step-lit), read
  // against probes painted with the same expression at 0 % and 100 %.
  const LIT = `(part) => {
    const nums = (s) => (String(s).match(/-?\\d*\\.?\\d+(?:e-?\\d+)?/g) || []).map(Number);
    const probe = (p) => {
      const el = document.createElement("span");
      el.style.cssText = "position:absolute;width:1px;height:1px;background-color:color-mix(in srgb, var(--accent) " + p + "%, var(--help-fill))";
      part.appendChild(el);
      const c = nums(getComputedStyle(el).backgroundColor);
      el.remove();
      return c;
    };
    const off = probe(0), on = probe(100);
    const span = Math.hypot(...on.map((v, i) => v - off[i])) || 1;
    return [...part.querySelectorAll(".helpStep .helpStepNum")].map((num) => {
      const c = nums(getComputedStyle(num).backgroundColor);
      return Math.hypot(...c.map((v, i) => v - off[i])) / span;
    });
  }`;
  const litOf = (part) => part.evaluate((el, src) => (0, eval)(src)(el), LIT);
  const litIndex = (levels) => levels.findIndex((v) => v > 0.85);

  await step("help: F1 opens Help on its home with the search focused, F1 from outside moves the focus in, F1 inside closes it, Esc too", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      await page.keyboard.press("F1");
      await help(page).waitFor();
      assert(await help(page).locator(".helpGroup").count() >= 7, "the groups are listed");
      await until(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Search help"), { what: "the search has the focus" });
      assert(await page.locator(".helpPanel.floating").count() === 1, "a floating panel, the app beside it");
      // typing filters the topics, the best match first; Esc clears the
      // query first, then closes
      await page.keyboard.type("zotero");
      await until(async () => (await help(page).locator(".helpResults .helpRow[data-topic]").first().getAttribute("data-topic")) === "zotero",
        { what: "the Zotero topic first" });
      await page.keyboard.press("Escape");
      assertEq(await help(page).locator(".helpResults").count(), 0, "Esc cleared the search");
      assert(await help(page).isVisible(), "and left Help open");
      // F1 with the focus outside Help moves it in, and Help stays open
      await page.locator('[data-guide="header.search"]').first().focus();
      assert(!(await focusIn(page, ".helpPanel")), "the focus left Help");
      await page.keyboard.press("F1");
      await until(() => focusIn(page, ".helpPanel"), { what: "F1 moves the focus into Help" });
      assert(await help(page).isVisible(), "F1 from outside keeps Help open");
      // F1 with the focus inside Help closes it
      await page.keyboard.press("F1");
      await help(page).waitFor({ state: "detached" });
      // Ctrl+Shift+/ (⌘⇧/ on a Mac) opens it too, with the focus in, and Esc closes it
      await page.keyboard.press("ControlOrMeta+Shift+Slash");
      await help(page).waitFor();
      await until(() => focusIn(page, ".helpPanel"), { what: "the focus in Help" });
      await page.keyboard.press("Escape");
      await help(page).waitFor({ state: "detached" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: the account menu's Help opens it; a topic opens and goes back; a press in Help leaves a popover open", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      await page.locator('[data-guide="header.account"]').click();
      await page.getByRole("menuitem", { name: /^Help/ }).click();
      await help(page).waitFor();
      // The menu leaves with its fade (useLeave), so it is gone once that ends.
      await page.locator(".userPopover").waitFor({ state: "detached", timeout: 2000 });
      await help(page).locator('.helpRow[data-topic="synced-folders"]').click();
      await help(page).getByRole("heading", { name: "Synced folders", level: 2 }).waitFor();
      assert(await focusIn(page, ".helpTopicTitle"), "the topic's title has the focus");
      await help(page).getByRole("button", { name: "Back to Help" }).click();
      await help(page).locator('.helpRow[data-topic="synced-folders"]').waitFor();
      // The account menu opened beside Help stays open through a press inside Help.
      await page.locator('[data-guide="header.account"]').click();
      await page.locator(".userPopover").waitFor();
      // It drops over Help's corner, and over Help: its rows take presses.
      const item = await page.getByRole("menuitem", { name: "Settings…", exact: true }).boundingBox();
      assert(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".userPopover"), [item.x + item.width / 2, item.y + item.height / 2]),
        "the account menu opens over Help");
      // a press in Help where the menu leaves it: the body's lower-left edge
      const body = await help(page).locator(".helpBody").boundingBox();
      await page.mouse.click(body.x + 4, body.y + body.height - 8);
      assertEq(await page.locator(".userPopover").count(), 1, "a press inside Help closes no popover");
      await page.keyboard.press("Escape");
      await help(page).waitFor({ state: "detached" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: over Settings it sits in Settings' column; presses in it keep Settings, and Esc closes Help alone", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    const settings = settingsDialog(page);
    try {
      await openSettings(page);
      await page.keyboard.press("F1");
      await help(page).waitFor();
      assertEq(await page.locator(".settingsModal .settingsHelp .helpPanel.docked").count(), 1, "Help is in Settings' column");
      assert(await focusIn(page, ".helpPanel"), "and has the focus");
      await help(page).locator('.helpRow[data-topic="local-agents"]').click();
      await help(page).getByRole("heading", { name: "Agents on your computer", level: 2 }).waitFor();
      await help(page).locator(".helpSummary").click();
      assert(await settings.isVisible(), "a press inside Help keeps Settings");
      await page.keyboard.press("Escape");
      await help(page).waitFor({ state: "detached" });
      assert(await settings.isVisible(), "Esc in Help closes Help alone");
      await page.keyboard.press("Escape");
      await settings.waitFor({ state: "detached" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: the search finds a shortcut, which opens the keyboard topic at it, and a Settings row, which opens Settings on it", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      await page.keyboard.press("F1");
      await help(page).waitFor();
      // a shortcut: its row shows its keys, and picking it opens the
      // keyboard topic with its row centred and marked
      await page.keyboard.type("command palette");
      const shortcut = help(page).locator('.helpResults .helpKeyRow[data-command="app.commandPalette"]');
      await shortcut.waitFor();
      assert(await shortcut.locator(".helpKeys").count() === 1, "the shortcut's row shows its keys");
      await shortcut.click();
      await help(page).locator('.helpTopic[data-topic="keyboard"]').waitFor();
      const landed = help(page).locator('.helpShortcut[data-command="app.commandPalette"]');
      await until(async () => (await landed.getAttribute("data-landed")) != null, { what: "the shortcut's row marked" });
      const inView = await landed.evaluate((row) => {
        const body = row.closest(".helpBody").getBoundingClientRect(), r = row.getBoundingClientRect();
        return r.top >= body.top && r.bottom <= body.bottom;
      });
      assert(inView, "the shortcut's row is in view");
      // Back goes to the search, its query kept
      await help(page).getByRole("button", { name: "Back to Help" }).click();
      await help(page).locator(".helpResults").waitFor();
      // a Settings row: Settings opens on its pane, at the row, and Help
      // moves into its column
      const search = help(page).locator(".helpSearch input");
      await search.fill("dark pdf pages");
      const setting = help(page).locator('.helpResults [data-setting-result="appearance"]', { hasText: "Dark PDF pages" });
      await setting.waitFor();
      await setting.click();
      await settingsDialog(page).waitFor();
      const row = page.locator('.settingsPane [data-setting="Dark PDF pages"]').first();
      await until(async () => (await row.getAttribute("data-landed")) != null, { what: "Settings lands on the row" });
      assert(await row.evaluate((el) => el.contains(document.activeElement)), "the row has the focus");
      await page.locator(".settingsModal .settingsHelp .helpPanel.docked").waitFor();
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: a topic's clip plays in view and pauses on Pause or out of view, replays, a pressed step seeks, its steps light in turn, and its needs say what is met", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      // What it needs: a line per need, met or not by this account and place
      await openTopic(page, "comments");
      const needs = help(page).getByRole("list", { name: "What it needs" });
      await needs.waitFor();
      assertEq(await needs.locator('.helpNeed[data-met="yes"]', { hasText: "An account of your own" }).count(), 1, "alice's own account is met");
      assertEq(await needs.locator('.helpNeed[data-met="no"]', { hasText: "PDF open" }).count(), 1, "no PDF is open in the library");
      assertEq(await needs.locator(".helpNeed .srOnly").allTextContents().then((all) => all.map((s) => s.trim()).sort().join("|")),
        "Not yet:|Ready:", "each line says so to a screen reader");

      await help(page).getByRole("button", { name: "Back to Help" }).click();
      await openTopic(page, "highlights");
      const parts = help(page).locator(".helpPart");
      assert(await parts.count() >= 2, "the topic has parts to scroll through");
      const first = parts.first();
      await first.locator(".clip svg").waitFor();
      // The part in view plays: its clock moves, and its control pauses it
      await until(() => moving(first), { what: "the first part's clip plays" });
      assert(await first.getAttribute("data-playing") != null, "the part says it plays");
      const ctl = first.locator(".clipCtl");
      assertEq(await ctl.getAttribute("aria-label"), "Pause animation", "its control pauses it");
      await ctl.click();
      await until(async () => (await first.getAttribute("data-paused")) != null, { what: "the clock paused" });
      assert(await still(first), "a paused clip stands still");
      assertEq(await ctl.getAttribute("aria-label"), "Play animation", "and its control plays it again");
      await ctl.click();
      await until(() => moving(first), { what: "the clip plays again" });

      // Pressing a step plays the clip from its beat, and lights it
      const steps = first.locator(".helpStep[data-beat]");
      const beats = await steps.evaluateAll((all) => all.map((li) => Number(li.style.getPropertyValue("--m-at"))));
      assert(beats.length >= 2 && beats.every((b, i) => !i || b > beats[i - 1]), `the steps' beats rise: ${beats}`);
      const k = beats.length - 1;
      await steps.nth(k).locator(".helpStepBtn").click();
      const at = await clockAt(first);
      assert(at.t * at.len >= beats[k] - 0.05 && at.t * at.len <= beats[k] + 0.6, `the clip went to step ${k + 1}'s beat ${beats[k]}: ${at.t * at.len}`);
      await until(async () => litIndex(await litOf(first)) === k, { what: `step ${k + 1} lit` });

      // From the first step, the steps light one after another, each alone
      await steps.first().locator(".helpStepBtn").click();
      const seen = await first.evaluate(async (el, [src, ms]) => {
        const lit = (0, eval)(src);
        const out = [];
        const t0 = performance.now();
        while (performance.now() - t0 < ms) {
          const levels = lit(el);
          out.push({ on: levels.findIndex((v) => v > 0.85), count: levels.filter((v) => v > 0.85).length });
          await new Promise((r) => requestAnimationFrame(r));
        }
        return out;
      }, [LIT, Math.round((at.len - beats[0] - 0.4) * 1000)]);
      assert(seen.every((s) => s.count <= 1), "never two steps lit at once");
      const order = seen.map((s) => s.on).filter((i, n, all) => i >= 0 && i !== all[n - 1]);
      const stepIndex = await first.locator(".helpStep").evaluateAll((all) => all.map((li, i) => (li.hasAttribute("data-beat") ? i : -1)).filter((i) => i >= 0));
      assertEq(order.join(","), stepIndex.join(","), "the steps light in turn");

      // Replay: once its loops are done the clip rests on its finished
      // picture, every step plain, and Replay plays it again
      await first.evaluate((el) => el.getAnimations().find((a) => a.animationName === "m-loop")?.finish());
      await until(async () => (await ctl.getAttribute("aria-label")) === "Replay", { what: "Replay once the loops are done" });
      assertEq((await clockAt(first)).t, 1, "the finished picture");
      assert((await litOf(first)).every((v) => v < 0.15), "no step lit at rest");
      await ctl.click();
      await until(() => moving(first), { what: "Replay plays it" });

      // Scrolled out of view, it pauses, and the part most in view plays
      const last = parts.last();
      await last.evaluate((el) => { const body = el.closest(".helpBody"); body.scrollTop = body.scrollHeight; });
      await until(async () => (await first.getAttribute("data-playing")) == null, { what: "the first part stops" });
      assert(await still(first), "out of view, the first clip stands still");
      await until(() => moving(last), { what: "the part in view plays" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: Show me rings the topic's control with no step counter and Back to Help returns; from Settings' column it closes Settings", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    const card = page.locator('[data-guide-show="add-papers"] .guideCard');
    const anchor = page.locator('[data-guide="header.add"]').first();
    const ringsAnchor = async () => {
      const ring = await page.locator(".guideRing").boundingBox();
      const box = await anchor.boundingBox();
      return !!ring && !!box && ring.x <= box.x + 2 && ring.y <= box.y + 2
        && ring.x + ring.width >= box.x + box.width - 2 && ring.y + ring.height >= box.y + box.height - 2;
    };
    try {
      await openTopic(page, "add-papers");
      await help(page).getByRole("button", { name: "Show me", exact: true }).click();
      await card.waitFor();
      await help(page).waitFor({ state: "detached" });
      await until(ringsAnchor, { what: "the ring around Add" });
      const head = await card.locator(".guideHead").innerText();
      assert(!/\bof\b\s*\d/.test(head) && head.includes("Add papers"), `the head names the topic, no counter: ${head}`);
      assertEq(await card.locator(".guideSegments").count(), 0, "no step segments");
      await card.getByRole("button", { name: "Back to Help", exact: true }).click();
      await card.waitFor({ state: "detached" });
      await help(page).locator('.helpTopic[data-topic="add-papers"]').waitFor();

      // From Settings' column: the control is outside Settings, which closes
      await help(page).getByRole("button", { name: "Close Help" }).click();
      await help(page).waitFor({ state: "detached" });
      await openSettings(page);
      await openTopic(page, "add-papers");
      await page.locator(".settingsHelp .helpPanel.docked").waitFor();
      await help(page).getByRole("button", { name: "Show me", exact: true }).click();
      await card.waitFor();
      await settingsDialog(page).waitFor({ state: "detached" });
      await until(ringsAnchor, { what: "the ring around Add" });
      await card.getByRole("button", { name: "Done", exact: true }).click();
      await card.waitFor({ state: "detached" });
      assertEq(await help(page).count(), 0, "Done leaves Help closed");
      assertEq(await settingsDialog(page).count(), 0, "and Settings too");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: resting on a (?) shows its hover card, which stays while hovered, goes on Esc or on leaving, comes back at once, and never after a press", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      await openSettings(page, "Reading & editing");
      const btn = page.locator('.settingsPane .helpBtn[data-help="add-papers"]');
      await btn.scrollIntoViewIfNeeded();
      const b = await btn.boundingBox();
      const enter = async () => {
        await page.mouse.move(b.x - 40, b.y + b.height / 2);
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
        return Date.now();
      };
      // after a rest of about 450 ms, under the button, its clip inside
      const t0 = await enter();
      await page.locator(liveCard).waitFor({ timeout: 3000 });
      const waited = Date.now() - t0;
      assert(waited >= 300, `the card waits for a rest: ${waited} ms`);
      const card = page.locator(liveCard);
      assertEq(await card.getAttribute("data-help-card"), "add-papers", "the card of the (?)'s topic");
      assertEq(await card.getAttribute("aria-hidden"), "true", "the card is aria-hidden (the (?) names the topic)");
      assert(await card.locator(".clip[data-media]").count() === 1, "the topic's clip in it");
      const c = await card.boundingBox();
      assert(c.y >= b.y + b.height - 1 && Math.abs(c.x - b.x) < 2, `under the button, by its left edge: ${JSON.stringify(c)} / ${JSON.stringify(b)}`);
      await until(async () => (await card.getAttribute("data-landed")) != null, { what: "the card lands" });
      // hoverable: the pointer moves into it and it stays
      await page.mouse.move(c.x + 40, c.y + 12, { steps: 6 });
      await sleep(600);
      assertEq(await page.locator(liveCard).count(), 1, "the card stays under the pointer");
      // Esc closes the card, Settings stays
      await page.keyboard.press("Escape");
      await page.locator(liveCard).waitFor({ state: "detached" });
      assert(await settingsDialog(page).isVisible(), "Esc on the card keeps Settings");
      // leaving closes it after its grace; another rest within 600 ms opens at once
      await page.mouse.move(b.x - 120, b.y - 60);
      await sleep(700);
      await enter();
      await page.locator(liveCard).waitFor({ timeout: 3000 });
      const left = Date.now();
      await page.mouse.move(b.x - 120, b.y - 60, { steps: 2 });
      await page.locator(liveCard).waitFor({ state: "detached", timeout: 3000 });
      const grace = Date.now() - left;
      assert(grace >= 150, `the card waits a grace before it goes: ${grace} ms`);
      const t1 = await enter();
      await page.locator(liveCard).waitFor({ timeout: 3000 });
      assert(Date.now() - t1 < 350, `warm: the card comes back at once (${Date.now() - t1} ms)`);
      // a press opens Help on the topic in Settings' column, and no card
      await btn.click();
      await help(page).locator('.helpTopic[data-topic="add-papers"]').waitFor();
      await page.locator(".settingsHelp .helpPanel.docked").waitFor();
      await sleep(700);
      assertEq(await page.locator(liveCard).count(), 0, "no card after a press");
      assertEq(await btn.getAttribute("aria-expanded"), "true", "the (?) shows its topic open");
      assert(await btn.evaluate((el) => el.classList.contains("on")), "and is marked on");
      await page.keyboard.press("Escape");
      await help(page).waitFor({ state: "detached" });
      await page.mouse.move(5, 5);
      await sleep(700);
      assertEq(await page.locator(liveCard).count(), 0, "the focus Help hands back opens no card");
      // the keyboard: Tab onto the (?) opens its card after the same rest,
      // Tab onward takes it away
      await btn.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await page.locator(liveCard).waitFor({ timeout: 3000 });
      await page.keyboard.press("Tab");
      await page.locator(liveCard).waitFor({ state: "detached", timeout: 3000 });
      assert(await settingsDialog(page).isVisible(), "Settings stays throughout");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: a press on a (?)'s card in the Share popover opens Help and leaves the popover open", async () => {
    const made = await alice.api("/api/pages", { method: "POST", body: { title: "A page to share" } });
    const ctx = await alice.context(browser);
    const page = await open(ctx, `&page=${made.id}`);
    try {
      await page.locator('[data-guide="header.share"]').click();
      await page.locator(".sharePopover").waitFor();
      const btn = page.locator('.sharePopover .helpBtn[data-help="sharing"]');
      const b = await btn.boundingBox();
      await page.mouse.move(b.x - 40, b.y + b.height / 2);
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
      await page.locator(liveCard).waitFor({ timeout: 3000 });
      await page.locator(liveCard).click();
      await help(page).locator('.helpTopic[data-topic="sharing"]').waitFor();
      assertEq(await page.locator(".sharePopover").count(), 1, "the Share popover stays open");
      await page.locator(liveCard).waitFor({ state: "detached" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: a pane's Learn more opens its topic in Settings' column", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      await openSettings(page, "Chat");
      const link = page.locator('.settingsPane .helpLink[data-help="ai-chat"]');
      assertEq((await link.textContent()).trim(), "Learn more", "the pane's head ends with Learn more");
      await link.click();
      await page.locator('.settingsModal .settingsHelp .helpPanel.docked .helpTopic[data-topic="ai-chat"]').waitFor();
      assert(await settingsDialog(page).isVisible(), "Settings stays beside it");
      assertEq(await help(page).getByRole("button", { name: /^Open Settings › Chat$/ }).count(), 0, "no way into the pane already shown");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: under reduced motion a topic's clips rest on their still, every step plain, and Play runs one loop", async () => {
    const ctx = await alice.context(browser, { reducedMotion: "reduce" });
    const page = await open(ctx);
    try {
      await openTopic(page, "highlights");
      const first = help(page).locator(".helpPart").first();
      await first.locator(".clip svg").waitFor();
      await sleep(400);
      assertEq((await clockAt(first)).t, 1, "the still: the finished picture");
      assert(!(await moving(first)), "it stands still");
      assertEq(await first.getAttribute("data-playing"), null, "no part plays by itself");
      assert((await litOf(first)).every((v) => v < 0.15), "every step plain");
      const ctl = first.locator(".clipCtl");
      await ctl.click();
      await until(async () => (await first.getAttribute("data-once")) != null, { what: "a pressed Play runs one loop" });
      await until(() => moving(first), { what: "the loop runs" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: on a phone Help is a full panel; Back goes topic → home → closed; a tap on a (?) opens Help with no card", async () => {
    const ctx = await alice.context(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await open(ctx);
    try {
      await page.locator('[data-guide="header.account"]').first().tap();
      await page.getByRole("menuitem", { name: /^Help/ }).tap();
      await help(page).waitFor();
      const panel = page.locator(".helpPanel.phone");
      await panel.waitFor();
      const box = await panel.boundingBox();
      assert(box.width >= 389 && box.height >= 600, `a full panel: ${JSON.stringify(box)}`);
      await help(page).locator('.helpRow[data-topic="highlights"]').tap();
      await help(page).locator('.helpTopic[data-topic="highlights"]').waitFor();
      await page.goBack();
      await help(page).locator(".helpHome").waitFor();
      assertEq(await help(page).locator(".helpTopic").count(), 0, "Back: the home");
      await page.goBack();
      await help(page).waitFor({ state: "detached" });
      // A tap on a (?): Help, and no card
      await openSettings(page, "Reading & editing");
      const btn = page.locator('.settingsPane .helpBtn[data-help="add-papers"]');
      await btn.scrollIntoViewIfNeeded();
      await btn.tap();
      await help(page).locator('.helpTopic[data-topic="add-papers"]').waitFor();
      await sleep(700);
      assertEq(await page.locator(".helpCard").count(), 0, "a tap shows no card");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  // How seen Help is in each frame from `act` on, for `ms`: the most seen of
  // its panels (the live one and a leave copy), its opacity times its
  // ancestors', 0 when none shows. A close fades and never comes back up,
  // and nothing of it is left once the leave has run.
  async function closeFrames(page, act, ms = 600) {
    await page.evaluate(() => {
      const frames = [];
      const seen = (el) => {
        if (!el.getClientRects().length) return 0;
        let o = 1;
        for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (cs.visibility === "hidden") return 0;
          o *= Number(cs.opacity);
        }
        return o;
      };
      const tick = () => {
        const panels = [...document.querySelectorAll(".helpPanel")];
        frames.push({ t: performance.now(), panels: panels.length, seen: Math.max(0, ...panels.map(seen)) });
        if (!window.__helpFramesDone) requestAnimationFrame(tick);
      };
      window.__helpFramesDone = false;
      requestAnimationFrame(tick);
      window.__helpFrames = () => { window.__helpFramesDone = true; return frames; };
    });
    await act();
    await sleep(ms);
    return page.evaluate(() => window.__helpFrames());
  }
  function assertClosesClean(frames, what) {
    const trace = () => frames.map((f) => f.seen.toFixed(2)).join(" ");
    for (let i = 1; i < frames.length; i++) {
      if (frames[i].seen > frames[i - 1].seen + 0.02) {
        throw new Error(`${what}: Help came back up in frame ${i} (${trace()})`);
      }
    }
    const gone = frames.findIndex((f) => f.panels === 0);
    assert(gone >= 0, `${what}: a panel was still in the page ${Math.round(frames.at(-1).t - frames[0].t)} ms on (${trace()})`);
    // The leave (help.css: --dur-base) and a frame's slack on each side.
    const left = frames[gone].t - frames[0].t;
    assert(left <= 400, `${what}: gone after ${Math.round(left)} ms (${trace()})`);
  }

  await step("help: Help closes like the app's other surfaces in its three places: fading once, never back up, gone within its leave", async () => {
    const ctx = await alice.context(browser, { viewport: { width: 1440, height: 900 } });
    const page = await open(ctx);
    try {
      const openFloating = async () => {
        await page.keyboard.press("F1");
        await help(page).waitFor();
        await arrived(help(page));
        await until(() => focusIn(page, ".helpPanel"), { what: "the focus in Help" });
      };
      const ways = [
        ["×", () => help(page).getByRole("button", { name: "Close Help" }).click()],
        ["Esc", () => page.keyboard.press("Escape")],
        ["F1", () => page.keyboard.press("F1")],
      ];
      for (const [way, act] of ways) {
        await openFloating();
        assertClosesClean(await closeFrames(page, act), `floating, ${way}`);
      }
      // The account menu's Help over a Help already open keeps it as it stands.
      await openFloating();
      await page.locator('[data-guide="header.account"]').click();
      const again = await closeFrames(page, () => page.getByRole("menuitem", { name: /^Help/ }).click());
      assert(again.every((f) => f.seen > 0.98 && f.panels === 1), `the menu's Help keeps Help up (${again.map((f) => f.seen.toFixed(2)).join(" ")})`);
      assertClosesClean(await closeFrames(page, () => help(page).getByRole("button", { name: "Close Help" }).click()), "floating, × after the menu");
      // Docked in Settings' column, which goes with it.
      await openSettings(page);
      await arrived(settingsDialog(page));
      for (const [way, act] of ways) {
        await page.keyboard.press("F1");
        await page.locator(".settingsHelp .helpPanel.docked").waitFor();
        await until(() => focusIn(page, ".helpPanel"), { what: "the focus in Help" });
        assertClosesClean(await closeFrames(page, act), `docked, ${way}`);
        assert(await settingsDialog(page).isVisible(), `docked, ${way}: Settings stays`);
      }
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
    const phone = await alice.context(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const small = await open(phone);
    try {
      for (const way of ["×", "Back"]) {
        await small.locator('[data-guide="header.account"]').first().tap();
        await small.getByRole("menuitem", { name: /^Help/ }).tap();
        await small.locator(".helpPanel.phone").waitFor();
        await arrived(help(small));
        const act = way === "×" ? () => help(small).getByRole("button", { name: "Close Help" }).tap() : () => small.goBack();
        assertClosesClean(await closeFrames(small, act), `phone, ${way}`);
      }
      assertNoProblems(small);
    } finally {
      await phone.close();
    }
  });

  await step("help: New in {version} lists what came in lately, with the way to What's new, and none once it is old", async () => {
    const { build } = await alice.api("/api/session");
    const expected = newTopics(TOPICS, build?.version || null);
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      await page.keyboard.press("F1");
      await help(page).waitFor();
      const section = help(page).locator(".helpNew");
      if (expected.entries.length) {
        await section.waitFor();
        assertEq((await section.locator(".helpGroupLabel").textContent()).trim(), `New in ${expected.version}`, "the section names the version");
        assertEq((await section.locator(".helpNewCard").evaluateAll((all) => all.map((c) => c.dataset.topic))).join(","),
          expected.entries.map((entry) => entry.topic.id).join(","), "a card per new topic or part, newest first");
        const playing = section.locator(".helpNewCard .clip[data-mode=loop]");
        if (await playing.count()) await until(() => moving(playing.first()), { what: "the card most in view loops its clip" });
        // See what's new: the What's new view, its title the version
        await section.getByRole("button", { name: "See what's new", exact: true }).click();
        await help(page).locator(".helpWhatsNew").waitFor();
        await help(page).getByRole("button", { name: "Back to Help" }).click();
        await section.locator(".helpNewCard").first().click();
        await help(page).locator(`.helpTopic[data-topic="${expected.entries[0].topic.id}"]`).waitFor();
      } else {
        assertEq(await section.count(), 0, "nothing new in this version");
      }
      // A version long after them: nothing is new
      await page.route("**/api/session", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        await route.fulfill({ response, json: { ...body, build: { ...body.build, version: "99.0.0" } } });
      });
      await page.reload();
      await page.locator('[data-guide="header.account"]').first().waitFor();
      await page.keyboard.press("F1");
      await help(page).locator(".helpGroup").first().waitFor();
      assertEq(await section.count(), 0, "no New section for a version past them");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  // What's new by itself (help/useWhatsNew.js): an account of its own whose
  // synced profile has seen `seen`, on a build reported as `version`. With
  // `allDone`, every tour and tip is done in its browsers, so the load's one
  // automatic surface is free.
  const sinces = TOPICS.flatMap((topic) => [topic.since, ...topic.parts.map((part) => part.since)]).filter(Boolean);
  const newest = [...new Set(sinces)].sort(compareVersions).at(-1);
  const before = (() => {
    const [a, b, c] = parseVersion(newest) || [0, 0, 0];
    return c > 0 ? `${a}.${b}.${c - 1}` : b > 0 ? `${a}.${b - 1}.0` : "0.0.0";
  })();
  async function newsAccount(prefix, profile = null) {
    const name = `${prefix}-${Date.now().toString(36)}`;
    await server.manage("create-user", name, `${name}-pw`);
    const who = await new Account(server, name, `${name}-pw`).login();
    if (profile) await who.api("/api/prefs/profile", { method: "PATCH", body: { set: profile } });
    return who;
  }
  async function newsContext(who, version, { allDone = true } = {}) {
    const ctx = await who.context(browser, { suggestTours: true });
    if (allDone) {
      const done = Object.values(TOURS).map((tour) => [tour.id, tour.version]);
      await ctx.addInitScript(([user, list]) => {
        try {
          for (const [id, v] of list) localStorage.setItem(`gamma-guide:${user}:${id}`, JSON.stringify({ state: "done", version: v }));
        } catch {}
      }, [who.name, done]);
    }
    await ctx.route("**/api/session", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, build: { ...body.build, version } } });
    });
    return ctx;
  }
  const seenOf = async (who) => (await who.api("/api/prefs/profile")).value?.helpSeenVersion ?? "";
  const loadOf = async (ctx, who) => {
    const page = await openPage(ctx, `${server.base}/?ws=${who.ws}`);
    await page.locator('[data-guide="header.account"]').first().waitFor();
    return page;
  };
  // Longer than the guide's settling (3 s) and What's new's moment after it.
  const PAST_DECISION_MS = 5500;
  const whatsNew = (page) => help(page).locator(`.helpWhatsNew[data-view="whats-new"]`);

  await step("help: What's new opens by itself once, on the first load of a newer version with a feature, in no other browser", async () => {
    assert(newest, "some topic or part names the version it came in");
    const expected = whatsNewOf(TOPICS, before, newest).map(({ topic, part }) => (part == null ? topic.id : `${topic.id}#${part}`));
    assert(expected.length > 0, `something came in after ${before}`);
    const who = await newsAccount("help-news", { helpSeenVersion: before, suggestTours: true });
    const ctx = await newsContext(who, newest);
    let page = await loadOf(ctx, who);
    try {
      await whatsNew(page).waitFor({ timeout: 15000 });
      assertEq((await whatsNew(page).locator(".helpTopicTitle").textContent()).trim(), `What's new in Gamma ${newest}`, "it names the running version");
      assertEq((await whatsNew(page).locator(".helpNewCard").evaluateAll((all) => all.map((c) => c.dataset.topic + (c.dataset.part ? `#${c.dataset.part}` : "")))).join(),
        expected.join(), "a card per feature that came in since the version seen, in Help's order");
      assert(!(await focusIn(page, ".helpPanel")), "the focus stays where it was");
      await until(async () => (await seenOf(who)) === newest, { what: "the version recorded for the account" });
      assertEq(await page.locator("[data-guide-offer]").count(), 0, "no tip beside it");
      // its foot: All of Help goes to Help's home; a card opens its topic
      assert(await whatsNew(page).getByRole("button", { name: "All of Help", exact: true }).isVisible(), "All of Help");
      await whatsNew(page).locator(".helpNewCard").first().click();
      await help(page).locator(`.helpTopic[data-topic="${expected[0].split("#")[0]}"]`).waitFor();
      await help(page).getByRole("button", { name: "Close Help" }).click();
      await help(page).waitFor({ state: "detached" });
      // the next load: seen, so nothing
      await page.reload();
      await page.locator('[data-guide="header.account"]').first().waitFor();
      await sleep(PAST_DECISION_MS);
      assertEq(await help(page).count(), 0, "not on the next load");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
    // another browser of the account: its profile says seen
    const other = await newsContext(who, newest);
    try {
      page = await loadOf(other, who);
      await sleep(PAST_DECISION_MS);
      assertEq(await help(page).count(), 0, "not in a second browser of the account");
      assertNoProblems(page);
    } finally {
      await other.close();
    }
    // a version that brought nothing new: nothing, and it is recorded
    const later = await newsContext(who, "99.0.0");
    try {
      page = await loadOf(later, who);
      await until(async () => (await seenOf(who)) === "99.0.0", { what: "a version with nothing new recorded", timeout: 15000 });
      assertEq(await help(page).count(), 0, "nothing shown for it");
      assertNoProblems(page);
    } finally {
      await later.close();
    }
  });

  await step("help: What's new shows nothing on a new account (the welcome deck instead) nor with Show tips off, and records the version", async () => {
    const fresh = await newsAccount("help-news-new");
    let ctx = await newsContext(fresh, newest, { allDone: false });
    try {
      const page = await loadOf(ctx, fresh);
      await page.waitForSelector('[data-guide-offer="first-run"] .guideCard.welcomeDeck', { timeout: 15000 });
      await until(async () => (await seenOf(fresh)) === newest, { what: "the new account's version recorded", timeout: 15000 });
      assertEq(await help(page).count(), 0, "no What's new for a new account");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
    const quiet = await newsAccount("help-news-quiet", { helpSeenVersion: before, suggestTours: false });
    ctx = await newsContext(quiet, newest);
    try {
      const page = await loadOf(ctx, quiet);
      await until(async () => (await seenOf(quiet)) === newest, { what: "the version recorded with Show tips off", timeout: 15000 });
      assertEq(await help(page).count(), 0, "no What's new with Show tips off");
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  // These two let tips be offered (suggestTours): they come last, so no tip
  // covers an earlier step.
  await step("help: no tip is offered while Help is open; once it closes, one is", async () => {
    // An account of its own: alice's synced profile already says "no tips"
    // (every earlier context ran with them off), which wins over this
    // browser's. Every other guide is done, so the load's one offer is
    // left for the command palette's tip.
    const name = `help-tips-${Date.now().toString(36)}`;
    await server.manage("create-user", name, `${name}-pw`);
    const who = await new Account(server, name, `${name}-pw`).login();
    const done = Object.values(TOURS).filter((tour) => tour.id !== "command-palette").map((tour) => [tour.id, tour.version]);
    const ctx = await who.context(browser, { suggestTours: true });
    await ctx.addInitScript(([user, list]) => {
      try {
        for (const [id, version] of list) localStorage.setItem(`gamma-guide:${user}:${id}`, JSON.stringify({ state: "done", version }));
      } catch {}
    }, [name, done]);
    const page = await openPage(ctx, `${server.base}/?ws=${who.ws}`);
    await page.locator('[data-guide="header.account"]').first().waitFor();
    const tip = page.locator('[data-guide-offer="command-palette"] .guideCard');
    const palette = async () => {
      await page.keyboard.press("ControlOrMeta+p");
      await page.locator(".quickOpenOverlay").waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".quickOpenOverlay").waitFor({ state: "detached" });
    };
    try {
      await sleep(800);
      await page.keyboard.press("F1");
      await help(page).waitFor();
      // the command palette's tip comes on its third opening
      for (let i = 0; i < 3; i++) await palette();
      await sleep(1200);
      assertEq(await page.locator("[data-guide-offer]").count(), 0, "no tip while Help is open");
      await help(page).getByRole("button", { name: "Close Help" }).click();
      await help(page).waitFor({ state: "detached" });
      await page.keyboard.press("ControlOrMeta+p");
      await page.locator(".quickOpenOverlay").waitFor();
      await tip.waitFor({ timeout: 6000 });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });

  await step("help: the Show tips switch in Help's foot is the Show tips preference", async () => {
    const ctx = await alice.context(browser);
    const page = await open(ctx);
    try {
      await page.keyboard.press("F1");
      await help(page).waitFor();
      const toggle = help(page).locator(".helpHomeFoot").getByRole("checkbox", { name: "Show tips", exact: true });
      await toggle.scrollIntoViewIfNeeded();
      assert(!(await toggle.isChecked()), "off, as this browser has it");
      await toggle.check({ force: true });
      await until(() => page.evaluate(() => localStorage.getItem("gamma-suggest-tours") === "1"), { what: "the preference on" });
      await openSettings(page, "Help & diagnostics");
      const own = page.locator(".settingsPane").getByRole("checkbox", { name: "Show tips", exact: true });
      assert(await own.isChecked(), "Settings' Show tips is on too");
      await toggle.uncheck({ force: true });
      await until(() => page.evaluate(() => localStorage.getItem("gamma-suggest-tours") === "0"), { what: "the preference off again" });
      await until(async () => !(await own.isChecked()), { what: "Settings' Show tips off with it" });
      assertNoProblems(page);
    } finally {
      await ctx.close();
    }
  });
}
