// One behaviour for mouse and finger (docs/dev/ui-design.md): a held
// finger is a right-click and a double tap a double-click (shared/ui/press.js),
// every row's menu has a visible "⋯" (MenuButton), a drag's filing has menu
// rows too, and a control is the same size whatever points at it. Each
// behaviour runs once with a mouse on a desktop and once with a finger on a
// tablet. Chromium emulates the tablet: `isMobile` gives `(hover: none)` and
// `(pointer: coarse)`, and CDP's Input.dispatchTouchEvent the finger, with
// the pointer events a real touch screen sends. That is emulation, not an
// iPad (docs/dev/ipad.md has the device checks). The last step reads the
// menus these steps open as assistive technology does: one role="menu"
// around each menu's items, named by what opens it.
import { generateNKeysBetween } from "fractional-indexing";
import { assertMenuRoles, fakeAiModels, wanted } from "../harness.mjs";
import { selectPdfText, waitForPdf } from "./pdf.mjs";
import { PNG_1PX } from "./notes.mjs";
import { chatProbes } from "./chatNavigation.mjs";
import { TOPBAR } from "../../../src/app/topbarItems.js";

// The tablet held in landscape (the docks) and upright (the compact shell).
const TABLET = { hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 1194, height: 834 } };
const UPRIGHT = { ...TABLET, viewport: { width: 834, height: 1194 } };

export async function touchScenarios({ server, browser, alice, makePdf, step, until, sleep, assert, assertEq, assertNoProblems, openPage }) {
  if (!wanted("touch")) return;

  // The press every bar button and window grip makes, on a bare page. iOS
  // sends this click and Chromium does too. Playwright's WebKit does not
  // (e2e/webkit.mjs), so there the click comes from the harness. Its
  // absence is asserted, so a Playwright that starts sending it fails here
  // rather than running each bar tap twice.
  await step("touch: a tap on a button that cancels its pointerdown clicks it once, with no mouse events (under WebKit the click is the harness's)", async () => {
    const webkit = browser.browserType().name() === "webkit";
    const tapped = async (options) => {
      const ctx = await browser.newContext({ ...TABLET, ...options });
      try {
        const page = await ctx.newPage();
        // A document of its own: setContent's document.open() would drop
        // the listeners the harness put on the window.
        await page.route("**/tap-probe", (route) => route.fulfill({ contentType: "text/html",
          body: "<!doctype html><button style='width:200px;height:80px'>Press</button>" }));
        await page.goto(`${server.base}/tap-probe`);
        await page.evaluate(() => {
          window.seen = [];
          const button = document.querySelector("button");
          button.addEventListener("pointerdown", (e) => e.preventDefault());
          for (const type of ["mousedown", "mouseup", "click"]) button.addEventListener(type, () => window.seen.push(type));
        });
        await page.locator("button").tap();
        await sleep(150);
        return (await page.evaluate(() => window.seen)).join();
      } finally { await ctx.close(); }
    };
    if (webkit) assertEq(await tapped({ bareWebkitTap: true }), "", "Playwright's own tap in WebKit: if it clicks now, retire clickAfterCancelledTap");
    assertEq(await tapped(), "click", "the tap");
    return webkit ? "WebKit sent no click: the harness's stood in for the one iOS is meant to send" : "";
  });

  // A paper with notes, for the docks, the menus and the editor.
  const up = await alice.upload("/api/uploads", makePdf([["One behaviour for mouse and finger", "A second line"], ["Page two"]]),
    "touch.pdf", "application/pdf");
  const paper = await alice.api(`/api/blocks/by-doc/${up.doc_id}`, { method: "POST", body: { default_title: "Touch paper", source_url: up.source_url } });
  for (const text of ["First touch note", "Second touch note", "Third touch note"]) {
    await alice.api("/api/blocks", { method: "POST", body: { parent_id: paper.id, content: text } });
  }
  const paperUrl = `${server.base}/?ws=${alice.ws}&page=${paper.id}`;
  // A folder of its own for the library steps (other groups' pages share the
  // account's root): three pages and two subfolders.
  const libFolder = await alice.folder("Touch library");
  const alpha = await alice.folder("Touch library/Alpha");
  const beta = await alice.folder("Touch library/Beta");
  const libPages = {};
  for (const title of ["Touch page one", "Touch page two", "Touch page three"]) {
    libPages[title] = (await alice.api("/api/blocks", { method: "POST", body: { parent_id: "root", content: title } })).id;
    await alice.file(libPages[title], { folders: ["Touch library"] });
  }
  const libUrl = `${server.base}/?ws=${alice.ws}&folder=${libFolder}`;
  // A notebook of five blank A4 sheets, in the page's order.
  const SHEET = { width: 595.28, height: 841.89, color: "#ffffff", pattern: "blank", spacing: 24, line: "#c8d1dc" };
  const book = await alice.api("/api/pages", { method: "POST", body: { title: "Touch notebook" } });
  for (let i = 0; i < 5; i++) {
    await alice.api("/api/blocks", { method: "POST", body: { parent_id: book.id, content: "", properties: { sheet: SHEET, collapsed: true } } });
  }
  const bookUrl = `${server.base}/?ws=${alice.ws}&page=${book.id}`;
  // A page of its own for the chat, with two earlier conversations in its history.
  const chatPage = await alice.api("/api/pages", { method: "POST", body: { title: "Touch chat page" } });
  for (const title of ["Earlier talk one", "Earlier talk two"]) {
    await alice.api("/api/chat-history/archive", { method: "POST", body: { bucket: chatPage.id, title,
      messages: [{ role: "user", text: `${title}?` }, { role: "ai", text: "An earlier answer." }] } });
  }
  const chatUrl = `${server.base}/?ws=${alice.ws}&page=${chatPage.id}`;
  // The folder tree as the server holds it: a folder's children by name.
  const folderNode = async (id) => {
    const find = (node) => node.id === id ? node : (node.children || []).map(find).find(Boolean);
    return find((await alice.api("/api/blocks/folders/subtree")).block);
  };
  // Tabs other groups left open would crowd the strip.
  await alice.api("/api/prefs/open-tabs", { method: "PUT", body: { value: [] } });

  // --- the finger, through CDP -------------------------------------------------

  // A finger at (x, y) held for `ms`, then lifted: press.js's long press when
  // `ms` passes HOLD_MS (500).
  const hold = async (cdp, x, y, ms = 650) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await sleep(ms); // the gesture IS the wait: a finger held still
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  // A finger dragged from `from` to `to` in `n` moves; `midway(i)` runs
  // after each move, while the finger is still down.
  const drag = async (cdp, from, to, { n = 16, midway } = {}) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let i = 1; i <= n; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove",
        touchPoints: [{ x: from.x + (to.x - from.x) * i / n, y: from.y + (to.y - from.y) * i / n }] });
      await sleep(16);
      if (midway) await midway(i);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const centre = async (locator) => {
    const b = await locator.boundingBox();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  };

  // --- 1. dock windows ---------------------------------------------------------

  const chatGrip = (page) => page.locator('[data-guide="chat.grip"]');
  const chatWindow = (page) => page.locator(".dockWindow", { has: chatGrip(page) });
  const chatFolded = async (page) => (await chatWindow(page).getAttribute("class")).includes("collapsed");

  await step("touch: two taps on the Chat grip fold it, one tap on the folded header opens it", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      await chatGrip(page).waitFor();
      assert(!(await chatFolded(page)), "Chat starts open");
      // A double tap: two releases on the grip within 400 ms (press.js
      // counts them; a touch screen's own dblclick is not dependable).
      const at = await centre(chatGrip(page));
      await page.touchscreen.tap(at.x, at.y);
      await page.touchscreen.tap(at.x, at.y);
      await until(() => chatFolded(page), { what: "two taps fold Chat" });
      // Folded, ONE tap on the header opens it: no second tap to wait for.
      await sleep(450); // past the double tap's window, so this tap is a first one
      const folded = await centre(chatGrip(page));
      await page.touchscreen.tap(folded.x, folded.y);
      await until(async () => !(await chatFolded(page)), { what: "one tap on the folded header opens Chat" });
      await sleep(900); // the tap that opened it must not count as half of a fold
      assert(!(await chatFolded(page)), "Chat stays open after the opening tap");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // Notes, first in the column, fold to a bar right where their grip was:
  // the second tap's click lands on it and must not open it again.
  await step("touch: two taps on the Notes grip fold them where the bar takes the grip's place, closing a note's editor open there", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      const grip = page.locator('[data-guide="notes.grip"]');
      await page.locator(".blockRow", { hasText: "First touch note" }).first().locator(".blockBody").tap();
      await page.locator(".editBar").waitFor();
      const at = await centre(grip);
      await page.touchscreen.tap(at.x, at.y);
      await page.touchscreen.tap(at.x, at.y);
      await page.locator('.dockWindow.collapsed [data-guide="notes.grip"]').waitFor();
      await sleep(500); // the second tap's click has long come
      assertEq(await page.locator('.dockWindow.collapsed [data-guide="notes.grip"]').count(), 1, "Notes stay folded");
      assertEq(await page.locator(".blockEditorCm").count(), 0, "the editor closed with the fold");
      assertEq(await page.locator(".editBar").count(), 0, "and the editing bar with it");
      const folded = await centre(grip);
      await page.touchscreen.tap(folded.x, folded.y);
      await page.locator('.dockWindow:not(.collapsed) [data-guide="notes.grip"]').waitFor();
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // A folded window holds its rows but opens no editor there (ui-design.md
  // "Dock windows"): a highlight made on the PDF by mouse with Notes folded
  // opens its note's editor when they open, as it did when a fold unmounted
  // them. A finger's opens none (touchTyping: it would raise the keyboard),
  // not even as Notes open; a tap on its row does.
  await step("touch: a mouse's highlight made while Notes are folded opens its note's editor only as they open, with the focus, and no editing bar or cursor chip before; a finger's opens none until its row is tapped", async () => {
    const hup = await alice.upload("/api/uploads", makePdf([["Highlight me while the notes are folded", "And me, with a mouse"]]), "folded.pdf", "application/pdf");
    const hpaper = await alice.api(`/api/blocks/by-doc/${hup.doc_id}`, { method: "POST", body: { default_title: "Folded highlight paper", source_url: hup.source_url } });
    await alice.api("/api/blocks", { method: "POST", body: { parent_id: hpaper.id, content: "A note already here" } });
    for (const finger of [true, false]) {
      const ctx = await alice.context(browser, finger ? TABLET : undefined);
      try {
        const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${hpaper.id}`);
        await waitForPdf(page);
        await page.locator(".sidebar .blockRow", { hasText: "A note already here" }).waitFor();
        const grip = page.locator('[data-guide="notes.grip"]');
        if (finger) {
          const at = await centre(grip);
          await page.touchscreen.tap(at.x, at.y);
          await page.touchscreen.tap(at.x, at.y);
        } else await grip.dblclick();
        await page.locator('.dockWindow.collapsed [data-guide="notes.grip"]').waitFor();
        await sleep(500); // past the fold's echo
        const rows = await page.locator(".sidebar .blockRowWrap").count();
        await selectPdfText(page, 1, finger ? "Highlight me" : "And me");
        await page.locator(".plainTip .colorBtn").first().click();
        await until(async () => (await page.locator(".sidebar .blockRowWrap").count()) > rows, { what: "the highlight's note is in the folded Notes" });
        await sleep(600); // past the editing bar's wait for the keyboard
        assertEq(await page.locator(".blockEditorCm").count(), 0, "no editor opens in the folded Notes");
        assertEq(await page.locator(".editBar").count(), 0, "nor its editing bar over the PDF");
        assertEq(await page.locator(".chatSelChip.isCursor").count(), 0, "nor the chat's chip for a block out of sight");
        const bar = await centre(grip);
        if (finger) await page.touchscreen.tap(bar.x, bar.y); else await grip.click();
        await page.locator('.dockWindow:not(.collapsed) [data-guide="notes.grip"]').waitFor();
        if (finger) {
          await sleep(600); // past the editing bar's wait for the keyboard
          assertEq(await page.locator(".blockEditorCm").count(), 0, "a finger's highlight opens no editor as Notes open");
          assertEq(await page.locator(".editBar").count(), 0, "nor the editing bar");
          await page.locator(".sidebar .blockRowWrap", { hasText: "Highlight me" }).locator(".blockBody").tap();
          await page.locator(".editBar:not(.moving)").waitFor();
        }
        await until(() => page.evaluate(() => !!document.activeElement?.closest(".blockEditorCm")), { what: finger ? "a tap on the new row opens its note's editor" : "the new note's editor takes the focus as Notes open" });
        await page.locator(".chatSelChip.isCursor").waitFor();
        const typed = finger ? "written by finger as Notes opened" : "written by mouse as Notes opened";
        await page.keyboard.type(typed);
        await page.locator(".sidebar .blockRowWrap", { hasText: typed }).waitFor();
        assertNoProblems(page);
      } finally { await ctx.close(); }
    }
  });

  await step("touch: a double-click on the Chat grip folds it, a click on the folded header opens it", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      await chatGrip(page).dblclick();
      await until(() => chatFolded(page), { what: "a double-click folds Chat" });
      await sleep(450);
      await chatGrip(page).click();
      await until(async () => !(await chatFolded(page)), { what: "a click on the folded header opens Chat" });
      await sleep(900);
      assert(!(await chatFolded(page)), "Chat stays open after the opening click");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // A fold keeps the window (ui-design.md "Dock windows"): Chat and Notes
  // folded and opened again are the same windows, at the same place, with
  // nothing read again.
  await step("touch: a fold keeps the window: Chat opens again at once on the place it was read, with its draft and no new read, and Notes keep their scroll", async () => {
    const fup = await alice.upload("/api/uploads", makePdf([["A paper to fold windows over"]]), "fold.pdf", "application/pdf");
    const fold = await alice.api(`/api/blocks/by-doc/${fup.doc_id}`, { method: "POST", body: { default_title: "Fold paper", source_url: fup.source_url } });
    await alice.api(`/api/pages/${fold.id}/ops`, { method: "POST", body: { client: "e2e", ops: generateNKeysBetween(null, null, 30).map((position, i) => (
      { op: "insert", id: `fold${i}`, parent: fold.id, position, content: `Fold note ${i}: a line long enough to wrap once in the notes window` })) } });
    await alice.api(`/api/chats/${fold.id}`, { method: "PUT", body: { messages: Array.from({ length: 12 }, (_, i) => [
      { role: "user", text: `Question ${i} about the paper?` },
      { role: "ai", text: `Answer ${i}. ${"A reply long enough to wrap over a few lines of the chat window. ".repeat(3)}` }]).flat() } });
    const ctx = await alice.context(browser);
    try {
      await fakeAiModels(ctx);
      await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
      const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${fold.id}`);
      await waitForPdf(page);
      await page.locator(".chatBubbleRow").nth(23).waitFor({ state: "attached" });
      await page.locator(".sidebar .blockRowWrap", { hasText: "Fold note 29" }).waitFor({ state: "attached" });
      const reads = [];
      page.on("request", (r) => { if (r.url().includes("/api/chats/")) reads.push(r.url()); });
      // The chat's place is the row at the top of its view and how far into
      // it the view starts: a row drawn above as the window grows (Notes
      // folded) moves scrollTop, not what is shown (ChatTranscript).
      await chatProbes(page);
      const place = () => page.evaluate(() => ({ chat: window.chatPlace(),
        notes: Math.round(document.querySelector(".sidebar .blockList").scrollTop), draft: document.querySelector(".chatInputArea").value }));
      const samePlace = (a, b, what) => assert(a.idx === b.idx && a.drawn && Math.abs(a.offset - b.offset) <= 1,
        `${what}: ${JSON.stringify(b)} → ${JSON.stringify(a)}`);
      await page.evaluate(() => {
        const msgs = document.querySelector(".chatMessages");
        msgs.scrollTop = Math.round((msgs.scrollHeight - msgs.clientHeight) / 2);
        document.querySelector(".sidebar .blockList").scrollTop = 300;
      });
      await page.getByRole("combobox", { name: "Message AI" }).fill("half a thought");
      await until(() => page.evaluate(() => window.chatSettled()), { what: "the rows near the chat's view drawn" });
      const before = await place();
      const chatTop = await page.evaluate(() => document.querySelector(".chatMessages").scrollTop);
      assert(chatTop > 100 && before.notes > 100 && before.chat.drawn, `scrolled into both windows: ${chatTop}, ${JSON.stringify(before)}`);
      await chatGrip(page).dblclick();
      await until(() => chatFolded(page), { what: "Chat folded" });
      assert(!(await page.locator(".chatBubbleRow").first().isVisible()), "folded, the conversation is out of sight");
      await sleep(900); // past the fold's echo
      // The frame the click paints: the conversation is there, where it was.
      const opened = await page.evaluate(() => new Promise((resolve) => {
        document.querySelector('.collapsedBar [data-guide="chat.grip"]').closest(".dockWindowHeader").click();
        requestAnimationFrame(() => {
          const msgs = document.querySelector(".chatMessages");
          resolve({ bubbles: msgs.querySelectorAll(".chatBubbleRow").length, height: Math.round(msgs.clientHeight), chat: window.chatPlace() });
        });
      }));
      assertEq(opened.bubbles, 24, "the first frame open shows the whole conversation");
      assert(opened.height > 100, `and its transcript has its room: ${opened.height}px`);
      samePlace(opened.chat, before.chat, "at the place it was read, drawn");
      await sleep(900); // past the opening click's echo
      await page.locator('[data-guide="notes.grip"]').dblclick();
      await page.locator('.dockWindow.collapsed [data-guide="notes.grip"]').waitFor();
      await sleep(900);
      await page.locator('[data-guide="notes.grip"]').click();
      await page.locator('.dockWindow:not(.collapsed) [data-guide="notes.grip"]').waitFor();
      const after = await place();
      samePlace(after.chat, before.chat, "the chat keeps its place");
      assertEq(JSON.stringify({ ...after, chat: null }), JSON.stringify({ ...before, chat: null }), "the notes keep theirs, and the draft stays");
      assertEq(reads.length, 0, `nothing is read again: ${reads.join(", ")}`);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: a folded Chat closed and shown again from the View menu comes back open", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      await chatGrip(page).dblclick();
      await until(() => chatFolded(page), { what: "Chat folded" });
      await page.getByRole("button", { name: "Close Chat", exact: true }).click();
      await until(async () => (await chatGrip(page).count()) === 0, { what: "Chat closed" });
      await page.locator('[data-guide="header.view"]').click();
      await page.locator(".menuPopover .ctxMenuItem", { hasText: "AI Chat" }).click();
      await chatGrip(page).waitFor();
      assert(!(await chatFolded(page)), "a closed window forgets its fold");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // The Notes/Chat splitter sits right above Chat's header and takes a press
  // 6 px past itself: a finger on the grip's upper part must still move the
  // window, not the split.
  if (browser.browserType().name() === "chromium") await step("touch: a finger drag from the top of the Chat grip docks Chat on the left and leaves the split alone", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      await chatGrip(page).waitFor();
      const cdp = await ctx.newCDPSession(page);
      const notes = page.locator('[data-panel-id="notes"]');
      const notesHeight = async () => Math.round((await notes.boundingBox()).height);
      const before = await notesHeight();
      const g = await chatGrip(page).boundingBox();
      // A quarter of the way down the grip: its upper part, clear of the
      // splitter's own 5 px and the 6 px it takes past them (SASH_MARGINS).
      const from = { x: Math.round(g.x + g.width / 2), y: Math.round(g.y + g.height / 4) };
      const sash = await page.locator('[data-panel-id="slot-right"] .sash-vertical').boundingBox();
      const geometry = `grip ${Math.round(g.y)}..${Math.round(g.y + g.height)}, splitter ${Math.round(sash.y)}..${Math.round(sash.y + sash.height)}, finger at ${from.y}`;
      // Up and to the left: a split taken by mistake would follow the finger up.
      const heights = [];
      await drag(cdp, from, { x: 200, y: Math.max(120, from.y - 200) },
        { midway: async (i) => { if (i <= 6) heights.push(await notesHeight()); } });
      assert(heights.every((h) => Math.abs(h - before) <= 1), `the Notes/Chat split moved under the finger (${geometry}): Notes ${before} -> ${heights.join(",")}`);
      await until(async () => (await page.locator('[data-panel-id="slot-left"] [data-guide="chat.grip"]').count()) === 1,
        { what: "Chat docked in the left slot" });
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: the compact shell's panels have no grip to drag", async () => {
    const ctx = await alice.context(browser, UPRIGHT);
    try {
      const page = await openPage(ctx, paperUrl);
      await page.waitForSelector(".app.phoneUI .phoneBottomBar");
      await page.getByRole("button", { name: "Notes", exact: true }).tap();
      const grip = page.locator(".phonePanel:not(.phonePanelHidden) .dockGrip");
      await grip.waitFor();
      assertEq((await grip.innerText()).trim(), "Notes", "a plain label");
      assert(!(await grip.innerText()).includes("⠿"), "no drag dots");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // --- 2. a held finger is a right-click ------------------------------------------

  const menu = (page) => page.locator(".ctxMenu").first();
  const menuRows = async (page) => (await page.locator(".ctxMenu > .ctxMenuItem .ctxMenuText, .ctxMenu > .ctxSubWrap .ctxMenuText")
    .allInnerTexts()).map((s) => s.trim());
  const closeMenu = async (page) => {
    await page.keyboard.press("Escape");
    await until(async () => (await page.locator(".ctxMenu").count()) === 0, { what: "the menu closes" });
  };
  const fileRow = (page, title) => page.locator(".fileRow", { hasText: title }).first();
  const folderRow = (page, name) => page.locator(".folderRow:not(.folderNewBtn)", { hasText: name }).first();
  const notOpened = (page) => {
    const u = new URL(page.url());
    return !u.searchParams.get("block") && !u.searchParams.get("page");
  };

  if (browser.browserType().name() === "chromium") await step("touch: a held finger opens a page's, a folder's and a tab's menu, and opens nothing; a short tap still opens the page", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, libUrl);
      const cdp = await ctx.newCDPSession(page);
      await fileRow(page, "Touch page one").waitFor();
      let at = await centre(fileRow(page, "Touch page one"));
      await hold(cdp, at.x, at.y);
      await menu(page).waitFor();
      const pageMenu = await menuRows(page);
      for (const row of ["Open", "Rename", "Duplicate"]) assert(pageMenu.includes(row), `the page menu has ${row}: ${pageMenu.join(" | ")}`);
      await sleep(300); // the lifted finger's click, had it gone through, would be opening the page now
      assert(notOpened(page), `the hold opened nothing: ${page.url()}`);
      await closeMenu(page);

      at = await centre(folderRow(page, "Alpha"));
      await hold(cdp, at.x, at.y);
      await menu(page).waitFor();
      const folderMenu = await menuRows(page);
      for (const row of ["Rename", "Delete", "Move to"]) assert(folderMenu.includes(row), `the folder menu has ${row}: ${folderMenu.join(" | ")}`);
      await sleep(300);
      assert(!page.url().includes(`folder=${alpha}`), `the hold did not open the folder: ${page.url()}`);
      await closeMenu(page);

      // A short tap opens the page, as on a phone's file manager.
      await fileRow(page, "Touch page one").tap();
      await until(() => page.url().includes(`block=${libPages["Touch page one"]}`), { what: "a tap opens the page" });
      const tab = page.locator(".tabStrip .tab", { hasText: "Touch page one" });
      await tab.waitFor();
      at = await centre(tab);
      await hold(cdp, at.x, at.y);
      await menu(page).waitFor();
      const tabMenu = await menuRows(page);
      for (const row of ["Pin tab", "Close tab"]) assert(tabMenu.includes(row), `the tab menu has ${row}: ${tabMenu.join(" | ")}`);
      await closeMenu(page);
      assertEq(await tab.count(), 1, "the tab is still there");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // --- 3. the row's "⋯" -------------------------------------------------------------

  const opacity = (locator) => locator.evaluate((el) => getComputedStyle(el).opacity);

  await step("touch: a row's ⋯ opens the page menu: shown on hover with a mouse, always with a finger; a card's corner ⋯ too", async () => {
    const desk = await alice.context(browser);
    try {
      const page = await openPage(desk, libUrl);
      const row = fileRow(page, "Touch page two");
      await row.waitFor();
      const dots = row.locator(".rowMenuBtn");
      await page.mouse.move(2, 600);
      await until(async () => (await opacity(dots)) === "0", { what: "the ⋯ hidden while the row is not hovered" });
      await row.hover();
      await until(async () => (await opacity(dots)) === "1", { what: "the ⋯ shows on hover" });
      await dots.click();
      await menu(page).waitFor();
      const rows = await menuRows(page);
      for (const r of ["Open", "Rename", "Duplicate"]) assert(rows.includes(r), `the ⋯ opens the page menu: ${rows.join(" | ")}`);
      assert(notOpened(page), "the ⋯ opened nothing");
      await closeMenu(page);
      // The grid: the card's corner.
      await page.getByRole("button", { name: "Grid view", exact: true }).click();
      const card = page.locator(".pageCard", { hasText: "Touch page two" }).first();
      await card.hover();
      await card.locator(".rowMenuBtn").click();
      await menu(page).waitFor();
      assert((await menuRows(page)).includes("Duplicate"), "the card's ⋯ opens the page menu");
      await closeMenu(page);
      assertNoProblems(page);
    } finally { await desk.close(); }

    const tablet = await alice.context(browser, TABLET);
    try {
      const page = await openPage(tablet, libUrl);
      const dots = fileRow(page, "Touch page two").locator(".rowMenuBtn");
      await dots.waitFor();
      await until(async () => (await opacity(dots)) === "1", { what: "the ⋯ shows at rest where nothing hovers" });
      await dots.tap();
      await menu(page).waitFor();
      assert((await menuRows(page)).includes("Rename"), "a tap on the ⋯ opens the page menu");
      await sleep(300);
      assert(notOpened(page), "the tap on the ⋯ opened nothing");
      await closeMenu(page);
      assertNoProblems(page);
    } finally { await tablet.close(); }
  });

  // --- 4. what a drag files, the folder menu does too -------------------------------

  await step("touch: the folder menu's Move down swaps it with the next folder in Custom order; Move to nests it", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, libUrl);
      await folderRow(page, "Alpha").waitFor();
      const childNames = async () => ((await folderNode(libFolder)).children || []).map((c) => c.content);
      assertEq((await childNames()).join(), "Alpha,Beta", "the two folders in order");
      // Custom order: the listing shows the tree's order, and the menu steps through it.
      await page.locator(".homeListBar .uiSelectBtn").first().click();
      await page.locator(".uiSelectMenu .ctxMenuItem", { hasText: "Custom order" }).click();
      await folderRow(page, "Alpha").click({ button: "right" });
      await menu(page).waitFor();
      assert(!(await page.locator(".ctxMenu .ctxMenuItem", { hasText: "Move up" }).isEnabled()), "the first folder cannot go up");
      await page.locator(".ctxMenu .ctxMenuItem", { hasText: "Move down" }).click();
      await until(async () => (await childNames()).join() === "Beta,Alpha", { what: "Move down swaps Alpha with Beta" });
      await until(async () => (await page.locator(".folderRow .folderName").allInnerTexts()).filter((n) => ["Alpha", "Beta"].includes(n)).join() === "Beta,Alpha",
        { what: "the listing shows the new order" });
      // Move to → Beta: Alpha goes inside it.
      await folderRow(page, "Alpha").click({ button: "right" });
      await page.locator(".ctxMenu .ctxSubTrigger", { hasText: "Move to" }).click();
      await page.locator(".ctxSubMenu .ctxMenuItem", { hasText: "Beta" }).click();
      await until(async () => ((await folderNode(beta)).children || []).some((c) => c.id === alpha), { what: "Alpha nested in Beta" });
      await until(async () => (await folderRow(page, "Alpha").count()) === 0, { what: "Alpha leaves the listing" });
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // --- 5. Select mode ---------------------------------------------------------------

  for (const finger of [false, true]) {
    await step(`touch: Select mode picks two pages by ${finger ? "tap" : "click"} and its ⋯ acts on both; Done leaves`, async () => {
      const ctx = await alice.context(browser, finger ? TABLET : {});
      try {
        const page = await openPage(ctx, libUrl);
        const press = (locator) => (finger ? locator.tap() : locator.click());
        const bar = page.locator(".homeListBar");
        await fileRow(page, "Touch page one").waitFor();
        await press(bar.getByRole("button", { name: "Select", exact: true }));
        await press(fileRow(page, "Touch page one"));
        await press(fileRow(page, "Touch page three"));
        await bar.locator(".homeSelectCount", { hasText: "2 selected" }).waitFor();
        await sleep(300);
        assert(notOpened(page), `a ${finger ? "tap" : "click"} in Select mode ticks, it does not open: ${page.url()}`);
        await press(bar.locator(".rowMenuBtn"));
        await menu(page).waitFor();
        const rows = await menuRows(page);
        assert(rows.includes("Duplicate 2 pages") && rows.includes("Delete 2 pages"), `the menu acts on both: ${rows.join(" | ")}`);
        await closeMenu(page);
        await press(bar.getByRole("button", { name: "Done", exact: true }));
        await bar.getByRole("button", { name: "Select", exact: true }).waitFor();
        assertEq(await page.locator(".fileRow.selected").count(), 0, "Done clears the selection");
        assertNoProblems(page);
      } finally { await ctx.close(); }
    });
  }

  // --- 6. the View menu: the keyboard's commands without a keyboard ----------------

  const viewMenu = (page) => page.locator(".menuPopover");
  const viewRow = (page, label) => viewMenu(page).locator(".ctxMenuItem", { has: page.locator(".ctxMenuText", { hasText: new RegExp(`^${label}$`) }) });

  await step("touch: the View menu has Undo, Redo, Go to page and Command palette with their keys; Command palette opens it", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      await page.locator('[data-guide="header.view"]').click();
      await viewMenu(page).waitFor();
      for (const label of ["Undo", "Redo", "Go to page", "Command palette"]) {
        const row = viewRow(page, label);
        assertEq(await row.count(), 1, `the View menu has ${label}`);
        assert((await row.locator(".ctxMenuKey").innerText()).trim(), `${label} shows its key`);
      }
      await viewRow(page, "Command palette").click();
      await page.getByRole("dialog", { name: "Command palette" }).waitFor();
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: a share view's View menu has no Undo", async () => {
    const { token } = await alice.api(`/api/share/${paper.id}`, { method: "POST" });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    try {
      const page = await openPage(ctx, `${server.base}/?share=${token}`);
      await page.waitForSelector(".readOnlyTitle");
      await page.locator('[data-guide="header.view"]').click();
      await viewMenu(page).waitFor();
      assertEq(await viewRow(page, "Undo").count(), 0, "nothing to undo on a read-only page");
      assertEq(await viewRow(page, "Redo").count(), 0, "nor to redo");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/share-settings/${paper.id}`, { method: "DELETE" });
    }
  });

  // --- 7. the pill's Undo -------------------------------------------------------------

  await step("touch: a note deleted from its handle menu leaves a pill whose Undo brings it back", async () => {
    const doomed = await alice.api("/api/blocks", { method: "POST", body: { parent_id: paper.id, content: "A note to delete and bring back" } });
    const onServer = async () => ((await alice.api(`/api/blocks/${paper.id}/subtree`)).block.children || []).some((b) => b.content === "A note to delete and bring back");
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, paperUrl);
      const wrap = page.locator(".sortableBlockWrap", { hasText: "A note to delete and bring back" }).first();
      await wrap.waitFor();
      // A finger has no hover: the row's ⋮⋮ is there at rest.
      await wrap.locator(".dragHandle").first().tap();
      await page.locator(".ctxMenu .ctxMenuItem", { hasText: /^Delete$/ }).tap();
      await until(async () => !(await onServer()), { what: "the note deleted on the server" });
      const pill = page.locator(".statusPill", { hasText: "Block deleted." });
      await pill.waitFor();
      await pill.getByRole("button", { name: "Undo", exact: true }).tap();
      await until(onServer, { what: "Undo brings the note back on the server" });
      await page.locator(".blockRow", { hasText: "A note to delete and bring back" }).waitFor();
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/blocks/${doomed.id}`, { method: "DELETE" }).catch(() => {});
    }
  });

  // --- 8. a notebook's two views keep the reader's place ------------------------------

  const NB = ".nbViewer .nbSheet";    // the notebook view's sheets
  const NOTES = ".noteSheet .nbSheet"; // the notes view's
  // The sheet (1 = the first) at the top of the view that scrolls `scope`'s
  // sheets; given `n`, after a scroll that puts sheet `n` there, a little
  // way down it.
  const sheetAtTop = (page, scope, n = 0) => page.evaluate(([scope, n]) => {
    const sheets = [...document.querySelectorAll(scope)];
    let el = sheets[0]?.parentElement;
    while (el && !(/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)) el = el.parentElement;
    if (!el) return 0;
    const top = el.getBoundingClientRect().top;
    if (n) el.scrollTop += sheets[n - 1].getBoundingClientRect().top - top + 60;
    return sheets.findIndex((s) => s.getBoundingClientRect().bottom > top + 40) + 1;
  }, [scope, n]);
  const scrollToSheet = (page, scope, n) => sheetAtTop(page, scope, n);
  const atSheet = (page, scope, n, what) => until(async () => (await page.locator(scope).count()) === 5 && (await sheetAtTop(page, scope)) === n,
    { what, timeout: 10000 });
  const titleNotebookBtn = (page) => page.locator(".pageActionCol button", { hasText: "Notebook" });
  const notesViewBtn = (page) => page.locator(".pdfZoomOverlay button[aria-label='Notes view']");

  await step("touch: a notebook's views open at the sheet in view: the title row's Notebook, Notes view, a sheet's own Notebook view", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, bookUrl);
      await atSheet(page, NOTES, 1, "the notes view draws the five sheets");
      await scrollToSheet(page, NOTES, 3);
      await atSheet(page, NOTES, 3, "the notes scrolled to sheet 3");
      await titleNotebookBtn(page).click();
      await atSheet(page, NB, 3, "the title row's Notebook opens the notebook view at sheet 3, the one in view");
      await scrollToSheet(page, NB, 4);
      await atSheet(page, NB, 4, "the notebook view scrolled to sheet 4");
      await notesViewBtn(page).click();
      await until(async () => (await page.locator(NB).count()) === 0, { what: "the notebook view gives way" });
      await atSheet(page, NOTES, 4, "Notes view shows sheet 4 at the top, not sheet 1");
      // A sheet's own switch opens the notebook view at that sheet.
      await page.locator(".noteSheet").nth(1).locator(".noteSheetBar button[aria-label='Notebook view']").click();
      await atSheet(page, NB, 2, "sheet 2's Notebook view opens at sheet 2");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: with the Notes window closed, Notes view still shows the sheets", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, bookUrl);
      await atSheet(page, NOTES, 1, "the notes view");
      await titleNotebookBtn(page).click();
      await atSheet(page, NB, 1, "the notebook view");
      await page.getByRole("button", { name: "Close Notes", exact: true }).click();
      await until(async () => (await page.locator('[data-guide="notes.grip"]').count()) === 0, { what: "the Notes window closed" });
      await notesViewBtn(page).click();
      await atSheet(page, NOTES, 1, "the notes view draws the sheets in the centre");
      const box = await page.locator(NOTES).first().boundingBox();
      assert(box && box.width > 300 && box.height > 300, `a sheet on screen: ${JSON.stringify(box)}`);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: a notebook left at sheet 3 for a PDF tab is at sheet 3 on coming back", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      await page.goto(bookUrl);
      await atSheet(page, NOTES, 1, "the notes view");
      await titleNotebookBtn(page).click();
      await atSheet(page, NB, 1, "the notebook view");
      await scrollToSheet(page, NB, 3);
      await atSheet(page, NB, 3, "the notebook at sheet 3");
      await page.locator(".tabStrip .tab", { hasText: "Touch paper" }).click();
      await waitForPdf(page);
      await page.locator(".tabStrip .tab", { hasText: "Touch notebook" }).click();
      await atSheet(page, NB, 3, "back on the notebook, at sheet 3");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: a notebook made while a PDF is zoomed in opens no wider than its viewer", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      const width = async () => (await page.locator('[data-page="1"]').boundingBox()).width;
      for (let i = 0; i < 4; i++) {
        const was = await width();
        await page.getByRole("button", { name: "Zoom in", exact: true }).click();
        await until(async () => Math.abs(await width() - was) > 1, { what: "Zoom in resizes the page" });
      }
      await page.click("button[aria-label='Add']");
      await page.getByRole("menuitem", { name: "New notebook" }).or(page.locator("button", { hasText: "New notebook" })).first().click();
      await page.waitForSelector(NB, { timeout: 15000 });
      await page.keyboard.type("Zoomed notebook");
      await page.keyboard.press("Enter");
      const fit = await until(() => page.locator(".nbViewer").evaluate((v) => {
        const s = v.querySelector(".nbSheet").getBoundingClientRect();
        return s.width > 0 ? { sheet: Math.round(s.width), view: v.clientWidth } : null;
      }), { what: "the new notebook's sheet" });
      assert(fit.sheet <= fit.view, `the sheet (${fit.sheet} px) fits its viewer (${fit.view} px)`);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: in the notes view a sheet's tools sit above the paper at the right, its + under it at the right", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, bookUrl);
      await atSheet(page, NOTES, 1, "the notes view");
      const sheet = page.locator(".noteSheet").first();
      const [block, bar, paperBox, plus] = await Promise.all([
        sheet.locator("xpath=..").boundingBox(), sheet.locator(".noteSheetBar").boundingBox(),
        sheet.locator(".nbSheet").boundingBox(), sheet.locator(".noteSheetFoot button").boundingBox(),
      ]);
      const r = (b) => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;
      const geometry = `block ${r(block)}, bar ${r(bar)}, paper ${r(paperBox)}, + ${r(plus)}`;
      assert(bar.y + bar.height <= paperBox.y + 1, `the tools sit above the paper's top edge: ${geometry}`);
      assert(Math.abs(bar.x + bar.width - (block.x + block.width)) <= 2, `the tools sit at the block's right: ${geometry}`);
      assert(bar.y <= block.y + 4, `the tools sit at the block's top: ${geometry}`);
      assert(plus.y >= paperBox.y + paperBox.height - 1, `the + sits under the paper: ${geometry}`);
      assert(Math.abs(plus.x + plus.width - (block.x + block.width)) <= 2, `the + sits at the right: ${geometry}`);
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: upright, the notebook's bar reads Library, Notebook, Notes, Chat in both views, and its two tabs switch them", async () => {
    const ctx = await alice.context(browser, UPRIGHT);
    try {
      const page = await openPage(ctx, bookUrl);
      await page.waitForSelector(".app.phoneUI .phoneBottomBar");
      const tabs = async () => (await page.locator(".phoneTabBar .phoneTab").allInnerTexts()).map((s) => s.trim()).join(" ");
      const tab = (name) => page.locator(".phoneTabBar .phoneTab", { hasText: new RegExp(`^${name}$`) });
      await atSheet(page, NOTES, 1, "the notes view");
      assertEq(await tabs(), "Library Notebook Notes Chat", "the notes view's bar");
      await tab("Notebook").tap();
      await atSheet(page, NB, 1, "the Notebook tab shows the notebook view");
      assertEq(await tabs(), "Library Notebook Notes Chat", "the notebook view's bar");
      await tab("Notes").tap();
      await atSheet(page, NOTES, 1, "the Notes tab shows the notes view");
      assertEq(await page.locator(NB).count(), 0, "the notebook view gave way");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // --- 9. the viewer ------------------------------------------------------------------

  await step("touch: the text / rectangle toggle is in a touch screen's viewer and not in a desktop's", async () => {
    for (const [opts, want] of [[TABLET, 1], [{}, 0]]) {
      const ctx = await alice.context(browser, opts);
      // The machine running the suite may have a touch screen of its own;
      // the desktop here is one without.
      if (!want) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 0 }));
      try {
        const page = await openPage(ctx, paperUrl);
        await waitForPdf(page);
        await page.locator('[data-guide="viewer.zoom"]').waitFor();
        assertEq(await page.locator('[data-guide="viewer.selectMode"]').count(), want, `the toggle ${want ? "on a touch screen" : "with a mouse"}`);
        assertNoProblems(page);
      } finally { await ctx.close(); }
    }
  });

  // Pen only, a pen tool armed: a finger scrolls instead of drawing, which
  // the pill explains once a session, offering finger drawing.
  if (browser.browserType().name() === "chromium") await step("touch: a finger scrolling under an armed pen in pen-only mode explains itself once; Draw with finger draws", async () => {
    const ctx = await alice.context(browser, TABLET);
    await ctx.addInitScript(() => { if (!sessionStorage.getItem("e2e-pen-only")) { localStorage.setItem("gamma-ink-pen-only", "1"); sessionStorage.setItem("e2e-pen-only", "1"); } });
    try {
      const page = await openPage(ctx, paperUrl);
      await waitForPdf(page);
      const cdp = await ctx.newCDPSession(page);
      const pill = page.locator(".statusPill", { hasText: "Fingers scroll while a pen draws" });
      const box = await page.locator(".pdfViewer").boundingBox();
      const swipe = () => drag(cdp, { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height * 0.7) },
        { x: Math.round(box.x + box.width / 2 + 10), y: Math.round(box.y + box.height * 0.4) });
      await page.getByRole("button", { name: "Handwriting tools", exact: true }).tap();
      await page.locator(".pdfInkBar").waitFor();
      await swipe();
      await pill.waitFor();
      await pill.getByRole("button", { name: "Draw with finger", exact: true }).waitFor();
      // Once a session: gone (it stays 8 s for its button), a second swipe brings no new one.
      await pill.waitFor({ state: "detached", timeout: 12000 });
      await swipe();
      await sleep(1500); // a negative check: nothing to wait for
      assertEq(await pill.count(), 0, "the hint shows once a session");
      // A new session: the hint again, and its button turns finger drawing on.
      await page.reload();
      await waitForPdf(page);
      await page.getByRole("button", { name: "Handwriting tools", exact: true }).tap();
      await page.locator(".pdfInkBar").waitFor();
      await swipe();
      await pill.waitFor();
      // (a click: after a CDP touch scroll, Chromium's emulated taps make no click, docs/dev/debugging.md)
      await pill.getByRole("button", { name: "Draw with finger", exact: true }).click();
      await until(() => page.evaluate(() => localStorage.getItem("gamma-ink-pen-only") === "0"), { what: "pen only turned off" });
      const strokes = () => page.locator(".pdfViewer .inkLayer path").count();
      const before = await strokes();
      await page.locator(".pdfViewer").evaluate((el) => el.scrollTo(0, 0));
      await swipe();
      await until(async () => (await strokes()) > before, { what: "a finger now draws a stroke" });
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // --- 10. the notes editor under a finger ----------------------------------------------

  const image = await alice.upload("/api/upload-image", PNG_1PX, "touch-dot.png", "image/png");
  const notePage = await alice.api("/api/pages", { method: "POST", body: { title: "Touch editor page" } });
  const noteIds = {};
  for (const text of ["Code me", "Strike me", "Math $\\frac{a}{b}$", `![|120](${image.url})`]) {
    noteIds[text] = (await alice.api("/api/blocks", { method: "POST", body: { parent_id: notePage.id, content: text } })).id;
  }
  const noteContent = async (id) => ((await alice.api(`/api/blocks/${notePage.id}/subtree`)).block.children || []).find((b) => b.id === id)?.content;
  const noteUrl = `${server.base}/?ws=${alice.ws}&page=${notePage.id}`;
  // The open editor's CodeMirror view (what EditorView.findFromDOM reads off
  // the content element): its selection, set and read. A math source shows
  // as a widget where the caret is not, so arrow keys cannot walk into it.
  const caret = (page, anchor, head = anchor) => page.evaluate(([anchor, head]) => {
    const view = document.querySelector(".blockEditorCm .cm-content").cmTile.root.view;
    view.dispatch({ selection: { anchor, head } });
    view.focus();
  }, [anchor, head]);
  const selection = (page) => page.evaluate(() => {
    const { from, to } = document.querySelector(".blockEditorCm .cm-content").cmTile.root.view.state.selection.main;
    return [from, to];
  });

  await step("touch: under a finger every row's handle shows at 40 %, and the focused row keeps its ×", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, noteUrl);
      await page.locator(".blockRow", { hasText: "Code me" }).waitFor();
      const handles = await page.locator(".rowHandles > .dragHandle").evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity));
      assert(handles.length >= 4 && handles.every((o) => o === "0.4"), `every ⋮⋮ at 40 % at rest: ${handles.join(",")}`);
      await page.locator(".blockRow", { hasText: "Strike me" }).locator(".blockBody").tap();
      await page.waitForSelector(".blockEditorCm .cm-content");
      const del = page.locator(".blockRow.focused .blockDeleteBtn");
      assertEq(await del.count(), 1, "the focused row has its ×");
      await until(async () => (await opacity(del)) === "1", { what: "the × shows on the focused row" });
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // A row CodeMirror takes for a scroller cuts the bar's margin off the
  // caret's scroll target, as a "+" hanging past a one-line row once did:
  // writing block after block ended up behind the bar.
  for (const [device, viewport] of [["a phone", { width: 390, height: 844 }], ["an upright tablet", UPRIGHT.viewport]]) {
    await step(`touch: on ${device}, Enter near the editing bar keeps each new row's caret above it, and so does the bar's New block`, async () => {
      const made = await alice.api("/api/pages", { method: "POST", body: { title: `Touch long page ${device}` } });
      const rows = Array.from({ length: 45 }, (_, i) => `Long page row ${i + 1}`);
      const positions = generateNKeysBetween(null, null, rows.length);
      await alice.api(`/api/pages/${made.id}/ops`, { method: "POST", body: { client: "e2e",
        ops: rows.map((content, i) => ({ op: "insert", id: `lp${viewport.width}x${i}`, parent: made.id, position: positions[i], content })) } });
      const ctx = await alice.context(browser, { ...TABLET, viewport });
      try {
        const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${made.id}`);
        const bar = page.locator(".editBar:not(.moving)");
        await page.locator(".blockRow", { hasText: rows[0] }).first().locator(".blockBody").tap();
        await bar.waitFor();
        const barTop = () => bar.evaluate((el) => el.getBoundingClientRect().top);
        // The last row wholly above the bar.
        const low = await page.evaluate((top) => [...document.querySelectorAll(".blockRowWrap")]
          .filter((el) => el.getBoundingClientRect().bottom <= top).pop()?.dataset.blockId, await barTop());
        await page.locator(`.blockRowWrap[data-block-id="${low}"] > .blockRow .blockBody`).tap();
        await until(() => page.evaluate((id) => document.activeElement?.closest(".blockRowWrap")?.dataset.blockId === id, low), { what: "the low row's editor is open" });
        await page.keyboard.press("End");
        const open = () => page.evaluate(() => document.activeElement?.closest(".blockRowWrap")?.dataset.blockId);
        const clear = async (what) => {
          const fits = async () => {
            const bottom = await page.evaluate(() => document.activeElement?.querySelector(".cm-line:last-child")?.getBoundingClientRect().bottom);
            return bottom != null && bottom <= await barTop();
          };
          await until(fits, { what: `the caret above the bar ${what}` });
          await sleep(150);
          assert(await fits(), `the caret stays above the bar ${what}`);
        };
        const pressed = async (press, n) => {
          const was = await open();
          await press();
          await until(async () => { const id = await open(); return !!id && id !== was; }, { what: `new block ${n}'s editor` });
          await clear(`after new block ${n}`);
          await page.keyboard.type("x");
          await clear(`typing in new block ${n}`);
        };
        for (let n = 1; n <= 8; n++) await pressed(() => page.keyboard.press("Enter"), n);
        await pressed(() => page.locator('.editBar [data-command="block.newBelow"]').tap(), 9);
        assertNoProblems(page);
      } finally { await ctx.close(); }
    });

    // An editor mounts with its caret at the end and App then places it, so
    // a row taller than the pane once scrolled to its end, the caret thrown
    // out of view above.
    await step(`touch: on ${device}, a row taller than the pane keeps the caret in view on a hop, Enter inside it, a bar Move and Tab`, async () => {
      const made = await alice.api("/api/pages", { method: "POST", body: { title: `Touch tall row ${device}` } });
      const tall = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(" ");
      const rows = ["Tall above", tall, "Tall below"];
      const positions = generateNKeysBetween(null, null, rows.length);
      const ids = rows.map((_, i) => `tr${viewport.width}x${i}`);
      await alice.api(`/api/pages/${made.id}/ops`, { method: "POST", body: { client: "e2e",
        ops: rows.map((content, i) => ({ op: "insert", id: ids[i], parent: made.id, position: positions[i], content })) } });
      const ctx = await alice.context(browser, { ...TABLET, viewport });
      try {
        const page = await openPage(ctx, `${server.base}/?ws=${alice.ws}&page=${made.id}`);
        const bar = page.locator(".editBar:not(.moving)");
        await page.locator(".blockRow", { hasText: rows[0] }).first().locator(".blockBody").tap();
        await bar.waitFor();
        // The caret's line as the page draws it, and what it has to stay
        // between: the pane's top and the bar's.
        const inView = () => page.evaluate(() => {
          const sel = getSelection(), node = sel.focusNode;
          const pane = document.activeElement?.closest(".blockList");
          if (!pane || node?.nodeType !== Node.TEXT_NODE || sel.focusOffset >= node.length) return false;
          const range = document.createRange();
          range.setStart(node, sel.focusOffset);
          range.setEnd(node, sel.focusOffset + 1);
          const caret = range.getClientRects()[0];
          return !!caret && caret.top >= pane.getBoundingClientRect().top
            && caret.bottom <= document.querySelector(".editBar").getBoundingClientRect().top;
        });
        const clear = async (what) => {
          await until(inView, { what: `the caret in view ${what}` });
          await sleep(200); // the scroll a mount asks for lands on a later frame
          assert(await inView(), `the caret stays in view ${what}`);
        };
        const openRow = () => page.evaluate(() => document.activeElement?.closest(".blockRowWrap")?.dataset.blockId);
        await page.keyboard.press("ArrowDown");
        await until(async () => await openRow() === ids[1], { what: "the hop opened the tall row" });
        await clear("after a hop into it");
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Enter");
        await until(async () => { const id = await openRow(); return !!id && id !== ids[1]; }, { what: "Enter's new row" });
        const tail = await openRow();
        await clear("after Enter inside it");
        await page.locator('.editBar [data-command="block.moveUp"]').tap();
        await until(() => page.evaluate(({ tail, cut }) => {
          const rows = [...document.querySelectorAll(".blockRowWrap")].map((el) => el.dataset.blockId);
          return rows.indexOf(tail) >= 0 && rows.indexOf(tail) < rows.indexOf(cut);
        }, { tail, cut: ids[1] }), { what: "the bar moved the tail up" });
        await until(async () => await openRow() === tail, { what: "the editor back open after the move" });
        await clear("after a bar Move");
        await page.keyboard.press("Tab");
        await until(() => page.evaluate((id) => document.querySelector(`.sortableBlockWrap[data-block-id="${id}"]`)?.dataset.depth === "1", tail),
          { what: "Tab indented the tail" });
        await until(async () => await openRow() === tail, { what: "the editor back open after Tab" });
        await clear("after Tab");
        assertNoProblems(page);
      } finally { await ctx.close(); }
    });
  }

  await step("touch: the editing bar's inline code and strikethrough wrap a selection; prose gets autocorrect", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, noteUrl);
      const bar = page.locator(".editBar");
      for (const [text, command, want] of [["Code me", "block.code", "`Code me`"], ["Strike me", "block.strike", "~~Strike me~~"]]) {
        await page.locator(".blockRow", { hasText: text }).first().locator(".blockBody").tap();
        await page.waitForSelector(".blockEditorCm .cm-content");
        await bar.waitFor();
        if (command === "block.code") {
          assertEq(await page.locator(".blockEditorCm .cm-content").getAttribute("autocorrect"), "on", "prose gets the system's autocorrect");
        }
        await caret(page, 0, text.length);
        await bar.locator(`[data-command="${command}"]`).tap();
        await until(async () => (await noteContent(noteIds[text])) === want, { what: `${command} wraps the selection: ${want}` });
        await bar.getByRole("button", { name: "Done", exact: true }).tap();
        await page.waitForSelector(".blockEditorCm", { state: "detached", timeout: 5000 });
      }
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: the editing bar's next-argument key shows only inside a math argument and hops to the next", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, noteUrl);
      const text = "Math $\\frac{a}{b}$";
      const next = page.locator('.editBar [data-command="block.nextSlot"]');
      await page.locator(".blockRow", { hasText: "Math" }).first().locator(".blockBody").tap();
      await page.waitForSelector(".blockEditorCm .cm-content");
      await page.locator(".editBar").waitFor();
      await caret(page, 2);
      await sleep(300); // the bar re-renders on the selection; a negative check
      assertEq(await next.count(), 0, "not in prose");
      const a = text.indexOf("{a}") + 1;
      await caret(page, a);
      await next.waitFor();
      assertEq(await page.locator(".blockEditorCm .cm-content").getAttribute("autocorrect"), "off", "no autocorrect inside math (CodeMirror's own default)");
      await next.tap();
      const b = text.indexOf("{b}") + 1;
      await until(async () => (await selection(page)).join() === `${b},${b + 1}`, { what: "the hop selects the next argument" });
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("touch: a tapped picture is selected and its toolbar's ⋯ opens the object menu", async () => {
    const ctx = await alice.context(browser, TABLET);
    try {
      const page = await openPage(ctx, noteUrl);
      const frame = page.locator(`.blockRowWrap[data-block-id="${noteIds[`![|120](${image.url})`]}"] .mdObject-image`);
      await frame.locator("img.mdImg").waitFor();
      await frame.locator("img.mdImg").tap();
      await page.locator(".mdObjectSelected").waitFor();
      const tools = frame.locator(".mdImgTools");
      await until(async () => (await opacity(tools)) === "1", { what: "the selected picture shows its toolbar" });
      await tools.locator(".rowMenuBtn").tap();
      await page.locator(".ctxMenu .ctxMenuItem", { hasText: "Edit markdown source" }).waitFor();
      assert((await menuRows(page)).includes("Delete image"), "the object menu");
      assertEq(await page.locator(".blockEditorCm").count(), 0, "no editor opened");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // --- 11. the chat's composer and history ------------------------------------------

  // A chat context with a model to talk to and every /api/ai/chat answered
  // at once; `sent` collects the prompts.
  const chatContext = async (opts) => {
    const ctx = await alice.context(browser, opts);
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const sent = [];
    await ctx.route("**/api/ai/chat", (route) => {
      sent.push(route.request().postDataJSON().prompt);
      return route.fulfill({ contentType: "application/x-ndjson", body: '{"delta":"A fake answer."}\n' });
    });
    return { ctx, sent };
  };
  const composer = (page) => page.getByRole("combobox", { name: "Message AI" });

  await step("touch: with a keyboard Enter sends from the composer", async () => {
    const { ctx, sent } = await chatContext({});
    try {
      const page = await openPage(ctx, chatUrl);
      await composer(page).waitFor();
      await page.waitForLoadState("networkidle");
      await composer(page).fill("Asked with a keyboard");
      await composer(page).press("Enter");
      await until(() => sent.length === 1, { what: "Enter sends" });
      assertEq(sent[0], "Asked with a keyboard");
      await page.locator(".chatBubble.ai", { hasText: "A fake answer." }).waitFor();
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/chats/${chatPage.id}`, { method: "PUT", body: { messages: [] } });
    }
  });

  await step("touch: on a touch screen Enter is a line break and Send sends; a draft survives turning the tablet upright", async () => {
    const { ctx, sent } = await chatContext(TABLET);
    try {
      const page = await openPage(ctx, chatUrl);
      await composer(page).waitFor();
      await page.waitForLoadState("networkidle");
      await composer(page).tap();
      await page.keyboard.type("First line");
      await page.keyboard.press("Enter");
      await page.keyboard.type("second line");
      assertEq(await composer(page).inputValue(), "First line\nsecond line", "Enter added a line break");
      await sleep(300); // nothing to wait for: Enter must not have sent
      assertEq(sent.length, 0, "Enter did not send");
      await page.locator(".chatComposerBar").getByRole("button", { name: "Send", exact: true }).tap();
      await until(() => sent.length === 1, { what: "Send sends" });
      assertEq(sent[0], "First line\nsecond line");
      await page.locator(".chatBubble.ai", { hasText: "A fake answer." }).waitFor();
      // A draft, then the tablet turned upright: the chat moves from its dock
      // to the compact shell's Chat panel, and the draft goes with it.
      await composer(page).fill("A draft typed in landscape");
      await page.setViewportSize({ width: 834, height: 1194 });
      await page.waitForSelector(".app.phoneUI .phoneBottomBar");
      await page.locator(".phoneTabBar .phoneTab", { hasText: "Chat" }).tap();
      await composer(page).waitFor();
      assertEq(await composer(page).inputValue(), "A draft typed in landscape", "the draft survived the rotation");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api(`/api/chats/${chatPage.id}`, { method: "PUT", body: { messages: [] } });
    }
  });

  await step("touch: a history row's ⋯ renames, exports, selects and deletes, the current one only renames and exports; a rename kept by clicking away", async () => {
    const { ctx } = await chatContext({});
    try {
      const page = await openPage(ctx, chatUrl);
      await composer(page).waitFor();
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: "Chat history", exact: true }).click();
      const pop = page.locator(".chatHistoryPop");
      const archived = pop.locator(".chatHistRow:not(.active)", { hasText: "Earlier talk one" });
      await archived.waitFor();
      await archived.hover();
      await archived.locator(".rowMenuBtn").click();
      await menu(page).waitFor();
      assertEq((await menuRows(page)).join(" | "), "Rename | Export | Select | Delete", "an earlier conversation's menu");
      await closeMenu(page);
      const current = pop.locator(".chatHistRow.active");
      await current.hover();
      await current.locator(".rowMenuBtn").click();
      await menu(page).waitFor();
      assertEq((await menuRows(page)).join(" | "), "Rename | Export", "the current conversation's menu");
      await closeMenu(page);
      // Rename, then a click elsewhere: the name is kept.
      await archived.hover();
      await archived.locator(".rowMenuBtn").click();
      await page.locator(".ctxMenu .ctxMenuItem", { hasText: "Rename" }).click();
      const field = pop.locator(".chatHistRow.renaming input");
      await field.waitFor();
      await field.fill("A renamed talk");
      await pop.locator(".searchInput").click();
      const titles = async () => (await alice.api(`/api/chat-history?bucket=${encodeURIComponent(chatPage.id)}`)).sessions.map((s) => s.title);
      await until(async () => (await titles()).includes("A renamed talk"), { what: "the rename saved" });
      await pop.locator(".chatHistRow", { hasText: "A renamed talk" }).waitFor();
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  // --- 12. one size set ---------------------------------------------------------------

  await step("touch: a topbar button, a viewer button and a window's close are the same size for a mouse and a finger", async () => {
    const sizes = {};
    for (const [name, opts] of [["mouse", {}], ["finger", TABLET]]) {
      const ctx = await alice.context(browser, opts);
      try {
        const page = await openPage(ctx, paperUrl);
        await waitForPdf(page);
        const size = async (sel) => {
          const b = await page.locator(sel).first().boundingBox();
          return `${Math.round(b.width)}x${Math.round(b.height)}`;
        };
        sizes[name] = {
          topbar: await size(".topbar .iconBtn"),
          viewer: await size(".pdfZoomOverlay button"),
          close: await size(".dockWindowHeader .uiClose"),
        };
        assertNoProblems(page);
      } finally { await ctx.close(); }
    }
    const want = { topbar: "35x35", viewer: "29x29", close: "26x26" };
    for (const name of ["mouse", "finger"]) {
      for (const [k, v] of Object.entries(want)) assertEq(sizes[name][k], v, `${name}: ${k}`);
    }
    return JSON.stringify(sizes.finger);
  });

  // Settings › Toolbars' tiles (settings/TileEditor.jsx): a held finger
  // drags one, a swipe over them scrolls the pane.
  if (browser.browserType().name() === "chromium") await step("touch: a held finger drags a Toolbars tile into the account menu's zone, and a swipe over the tiles scrolls the pane", async () => {
    const ctx = await alice.context(browser, UPRIGHT);
    const topbar = () => alice.api("/api/prefs/profile").then((r) => r.value?.topbar);
    try {
      const page = await openPage(ctx, `${server.base}/?settings=toolbars`);
      const cdp = await ctx.newCDPSession(page);
      const card = page.locator('.settingsPane .setSection[data-setting="Top bar"] + .tileCard');
      const tile = card.locator('.tile[data-order-id="search"]');
      await tile.waitFor();
      const tray = card.locator('.tileZone[data-zone="menu"]');
      await tray.scrollIntoViewIfNeeded();
      const from = await centre(tile), to = await centre(tray);
      // a swipe up from a tile, no hold: the pane scrolls, nothing moves
      const pane = page.locator(".settingsPane");
      const before = await pane.evaluate((el) => el.scrollTop);
      await drag(cdp, from, { x: from.x, y: from.y - 240 }, { n: 8 });
      await until(async () => (await pane.evaluate((el) => el.scrollTop)) > before + 40, { what: "the pane scrolled under the swipe" });
      assertEq((await topbar())?.modes?.search ?? "always", "always", "the swipe moved no tile");
      await pane.evaluate((el, y) => { el.scrollTop = y; }, before);
      await sleep(200);
      // held, then dragged into the tray: hidden
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
      await sleep(650); // the gesture IS the wait: a finger held still
      for (let i = 1; i <= 12; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove",
          touchPoints: [{ x: from.x + (to.x - from.x) * i / 12, y: from.y + (to.y - from.y) * i / 12 }] });
        await sleep(16);
      }
      await card.locator('.tileZone[data-zone="menu"].dropping').waitFor();
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await until(async () => (await topbar())?.modes?.search === "hidden", { what: "Search hidden by the held drag" });
      assertEq(await page.getByRole("menu", { name: /^Actions for / }).count(), 0, "the hold opened no menu");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      await alice.api("/api/prefs/profile", { method: "PATCH", body: { set: { topbar: TOPBAR.DEFAULT } } });
    }
  });

  // --- 13. a menu as assistive technology reads it ------------------------------------

  // WAI-ARIA's menu (ui-design.md, "Menus and submenus"): the surface is the
  // one role="menu" around its items, a flyout a menu of its own inside its
  // parent menu, and a menu a control opens is named by that control
  // (harness.mjs assertMenuRoles reads an open menu so; the handwriting and
  // replay steps read the strip's, the selection's and the player's menus).
  const named = (page, name) => page.getByRole("menu", { name, exact: true });
  // Menus open and in no other menu (a flyout the pointer rests on is in
  // its parent's).
  const topMenus = (page) => page.evaluate(() => [...document.querySelectorAll('[role="menu"]')]
    .filter((m) => !m.parentElement.closest('[role="menu"]')).length);
  const hasItem = (items, text, what) => assert(items.some((i) => i.text === text), `${what} has ${text}: ${items.map((i) => i.text).join(" | ")}`);

  await step("touch: every menu is one role=menu around its items, named by what opens it: a page's ⋯ and its flyout, the sort, the account menu and its Help row, View, a note's handle", async () => {
    const ctx = await alice.context(browser);
    try {
      const page = await openPage(ctx, libUrl);
      // A page's ⋯ opens the menu its right-click does: a context menu, with
      // no control of its own to name it. Its Move to folder flyout is
      // named by its row, which says it opens a menu and is open.
      const row = fileRow(page, "Touch page two");
      await row.waitFor();
      await row.hover();
      await row.locator(".rowMenuBtn").click();
      await menu(page).waitFor();
      assertEq(await topMenus(page), 1, "the page menu is the one menu open");
      const pageItems = await assertMenuRoles(menu(page), "the page menu");
      for (const text of ["Open", "Rename", "Duplicate"]) hasItem(pageItems, text, "the page menu");
      const flyoutRow = page.locator(".ctxMenu .ctxSubTrigger", { hasText: "Move to folder" });
      await flyoutRow.click();
      const flyout = named(page, "Move to folder");
      await flyout.waitFor();
      assertEq(await flyoutRow.getAttribute("aria-haspopup"), "menu", "the flyout's row says it opens a menu");
      assertEq(await flyoutRow.getAttribute("aria-expanded"), "true", "and that it is open");
      await assertMenuRoles(flyout, "the Move to folder flyout", 1);
      await closeMenu(page);

      // The sort: a select named by its button, its choices radios with the
      // current one checked.
      const sort = page.locator(".homeListBar .uiSelectBtn").first();
      assertEq(await sort.getAttribute("aria-haspopup"), "menu", "the sort's button says it opens a menu");
      await sort.click();
      const sortName = await sort.getAttribute("aria-label");
      await named(page, sortName).waitFor();
      assertEq(await sort.getAttribute("aria-expanded"), "true", "the sort's button is expanded while its menu is open");
      const choices = await assertMenuRoles(named(page, sortName), "the sort menu");
      assert(choices.every((c) => c.role === "menuitemradio"), `the sort's choices are radios: ${JSON.stringify(choices)}`);
      const current = choices.filter((c) => c.checked === "true");
      assertEq(current.length, 1, "one choice is checked");
      assert(sortName.startsWith(`${current[0].text} — `), `the checked choice is the current one: ${current[0].text} / ${sortName}`);
      await closeMenu(page);
      assertEq(await sort.getAttribute("aria-expanded"), "false", "and collapsed once it closes");

      // The account menu, named by its button: the open workspace the one
      // checked radio; its Help row, a plain item that opens Help.
      const account = page.locator('[data-guide="header.account"]');
      await account.click();
      const accountMenu = named(page, "Account & settings");
      await accountMenu.waitFor();
      assertEq(await account.getAttribute("aria-expanded"), "true", "the account button is expanded while its menu is open");
      const accountItems = await assertMenuRoles(accountMenu, "the account menu");
      for (const text of ["Settings…", "Log out"]) hasItem(accountItems, text, "the account menu");
      const workspaces = accountItems.filter((i) => i.role === "menuitemradio");
      assert(workspaces.length && workspaces.filter((w) => w.checked === "true").length === 1,
        `the open workspace is the one checked radio: ${JSON.stringify(workspaces)}`);
      const helpRow = accountMenu.getByRole("menuitem", { name: /^Help\b/ });
      assertEq(await helpRow.getAttribute("aria-haspopup"), null, "Help is no flyout");
      await helpRow.click();
      await accountMenu.waitFor({ state: "detached" });
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      await help.waitFor();
      await page.keyboard.press("Escape");
      await help.waitFor({ state: "detached" });
      assertNoProblems(page);

      // On a page: View, named by its button, a window a checkbox row; a
      // note's handle opens its context menu at the pointer.
      const paperPage = await openPage(ctx, paperUrl);
      await waitForPdf(paperPage);
      const view = paperPage.locator('[data-guide="header.view"]');
      await view.click();
      const viewMenu = named(paperPage, "View");
      await viewMenu.waitFor();
      assertEq(await view.getAttribute("aria-expanded"), "true", "the View button is expanded while its menu is open");
      const viewItems = await assertMenuRoles(viewMenu, "the View menu");
      assert(viewItems.some((i) => i.text === "Notes" && i.role === "menuitemcheckbox"), `a window's row is a checkbox: ${JSON.stringify(viewItems)}`);
      hasItem(viewItems, "Command palette", "the View menu");
      await paperPage.keyboard.press("Escape");
      await viewMenu.waitFor({ state: "detached" });
      const wrap = paperPage.locator(".sortableBlockWrap", { hasText: "First touch note" }).first();
      await wrap.hover();
      await wrap.locator(".dragHandle").first().click();
      await menu(paperPage).waitFor();
      assertEq(await topMenus(paperPage), 1, "the handle menu is the one menu open");
      hasItem(await assertMenuRoles(menu(paperPage), "a note's handle menu"), "Copy link to block", "a note's handle menu");
      await closeMenu(paperPage);
      assertNoProblems(paperPage);
    } finally { await ctx.close(); }
  });
}
