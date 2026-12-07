// Suggestions everyone makes, reviewed together, and Reading a page
// (docs/dev/ai.md): two members of a shared workspace on one page. alice,
// Reviewing from the page header's menu, edits a note, adds one, pastes an
// outline and deletes one: each is written at once and drawn as a
// suggestion once her editor closes, named as hers, the outline's buttons
// on its top note alone; bob sees them named alice with ✓
// and ✗, rejects one and accepts the rest from the header's menu, and both
// trees end as the server's. On a PDF page alice draws and moves a text box
// while reviewing: each is framed with its buttons (none on her own while her
// pen is armed), the box's old place ghosted, and bob's ✗ takes them back.
// Last, Reading: alice sets a page to Reading for herself, and on it no
// editor opens, the title stays, the ink strip and the highlighters go, the
// PDF's selection popup keeps its read tools alone, notes are still selected
// and copied, a fold is kept, Ctrl+Z says why nothing is undone, bob's
// suggestion shows with who made it and no buttons (the label leaving the
// note its room), the menu keeps Previous and Next alone, and bob edits on
// and she sees it; Editing gives the page back. A viewer's PDF popup is the
// read-only one, and a viewer sees no suggestions. The rules behind it are
// backend/tests/test_change_tracking.py, test_page_reading.py,
// test_ai_changes.py and frontend/tests/noteReview.test.mjs,
// pageReading.test.mjs, collabSession.test.mjs.
import { Account, live, wanted } from "../harness.mjs";
import { closeEditor, editRow, same, tree } from "./notes.mjs";
import { selectPdfText, waitForPdf } from "./pdf.mjs";

// Two frames: what a press or a fold makes has rendered by then (React
// commits a click's state before the next frame).
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

export async function reviewScenarios({ server, browser, alice, bob, makePdf, step, until, assert, assertEq, assertNoProblems, openPage, flags }) {
  if (!wanted("review")) return;
  // A shared workspace: alice owns it, bob edits, vic views (manage.py: admin-only setup).
  const out = await server.manage("create-workspace", "Review team", "alice", "shared");
  const teamId = (out.match(/workspace (\S+)/) || [])[1];
  assert(teamId, `shared workspace id from: ${out}`);
  await server.manage("set-member", teamId, "bob", "editor");
  await server.manage("create-user", "rv-vic", "rv-vic-pw");
  await server.manage("set-member", teamId, "rv-vic", "viewer");
  const as = (account, ws) => Object.assign(Object.create(Object.getPrototypeOf(account)), account, { ws });
  const aliceT = as(alice, teamId), bobT = as(bob, teamId);
  const vic = as(await new Account(server, "rv-vic", "rv-vic-pw").login(), teamId);
  const reviewing = (account, value) => account.api("/api/prefs/ai-review", { method: "PUT", body: { value } });
  const urlOf = (pageId) => `${server.base}/?page=${pageId}&ws=${teamId}`;
  const rowOf = (p, id) => p.locator(`.blockRowWrap[data-block-id="${id}"]`).first();
  const accept = (where) => where.getByRole("button", { name: "Accept", exact: true });
  const reject = (where) => where.getByRole("button", { name: "Reject", exact: true });
  // the page header's Editing / Reviewing / Reading button and its menu
  const mode = (p) => p.locator(".reviewModeBtn");
  // its choice, by its name (a narrow pane shows the glyph alone)
  const modeIs = async (p) => mode(p).getAttribute("aria-label");
  // (open: a menu on its way out after Escape or a press elsewhere is not)
  const modeMenu = (p) => p.locator(live(".reviewModeMenu"));
  const closeMenu = async (p) => {
    await p.keyboard.press("Escape");
    await modeMenu(p).waitFor({ state: "detached" });
  };
  const choose = async (p, name) => {
    await mode(p).click();
    await p.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click();
  };
  const fromMenu = async (p, name) => {
    if (!(await modeMenu(p).count())) await mode(p).click();
    await modeMenu(p).getByRole("menuitem", { name, exact: true }).click();
  };
  // The PDF page's notes beside it, shown when the View menu has them off.
  const showNotes = async (p) => {
    if (await mode(p).count()) return;
    await p.getByRole("button", { name: "View", exact: true }).click();
    const item = p.locator(".menuPopover").getByRole("menuitemcheckbox", { name: "Notes" });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    await p.keyboard.press("Escape");
    await mode(p).waitFor();
  };

  await step("review: alice in Reviewing edits, adds, pastes and deletes notes; once her editor closes each is a suggestion named as hers, an outline's buttons on its top note; bob sees them named alice, rejects one, accepts the rest from the header's menu, and both trees end as the server's", async () => {
    const pg = await aliceT.api("/api/pages", { method: "POST", body: { title: "Reviewed together" } });
    const [edited, dropped, stays] = [{ id: "rvEdited" }, { id: "rvDropped" }, { id: "rvStays" }];
    await aliceT.api(`/api/pages/${pg.id}/ops`, { method: "POST", body: { client: "e2e", ops: [
      { op: "insert", id: edited.id, parent: pg.id, position: "a0", content: "The cavity has a Q of 1e6." },
      { op: "insert", id: dropped.id, parent: pg.id, position: "a1", content: "A note to drop." },
      { op: "insert", id: stays.id, parent: pg.id, position: "a2", content: "A note that stays." }] } });
    const ctxA = await aliceT.context(browser), ctxB = await bobT.context(browser);
    try {
      const A = await openPage(ctxA, urlOf(pg.id)), B = await openPage(ctxB, urlOf(pg.id));
      for (const p of [A, B]) await rowOf(p, stays.id).waitFor({ timeout: 15000 });
      // Reviewing from the header's menu: the account's, so bob's tab is untouched.
      assertEq(await modeIs(A), "Editing", "Editing by default");
      await choose(A, "Reviewing");
      await until(async () => (await aliceT.api("/api/prefs/ai-review")).value === true, { what: "Reviewing is alice's" });
      assertEq(await modeIs(B), "Editing", "bob's tab is still in Editing");

      // 1. An edit: the open editor says what is typed is tracked; once it closes, the diff, named as hers.
      await editRow(A, "The cavity has a Q");
      await A.keyboard.type(" Measured twice.");
      assertEq(await A.locator(".blockEditorCm.tracked").count(), 1, "the open editor is marked as tracked");
      await closeEditor(A);
      await rowOf(A, edited.id).locator(".mdDiffView ins.mdDiff", { hasText: "Measured twice." }).waitFor();
      const mine = await accept(rowOf(A, edited.id)).getAttribute("title");
      assert(mine.includes("Edited by you"), `her ✓ names her as you: ${mine}`);

      // 2. A new note, then an outline pasted as blocks under it: its notes made with it carry no buttons of their own.
      await editRow(A, "A note that stays.");
      await A.keyboard.press("Enter");
      await A.keyboard.type("A new idea.");
      await A.keyboard.press("Enter");
      await A.evaluate((text) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        document.querySelector(".blockEditorCm .cm-content")
          .dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      }, "# Pasted topic\n- sub one\n- sub two");
      await A.locator(".slashMenu .slashMenuItem", { hasText: "Blocks" }).first().click({ timeout: 5000 });
      // (split on the server and put in as notes; the editor stays open on the last until then)
      const pasted = await until(async () => {
        const t = (await aliceT.api(`/api/blocks/${pg.id}/subtree`)).block.children;
        const topic = t.find((b) => b.content === "# Pasted topic");
        return topic?.children?.length === 2 && t.some((b) => b.content === "A new idea.") ? { t, topic } : null;
      }, { what: "the new note and the pasted outline, split into notes, on the server" });
      await closeEditor(A);
      const added = pasted.t.find((b) => b.content === "A new idea.");
      const topic = pasted.topic, subs = topic.children;
      await rowOf(A, added.id).locator(".mdDiffView.mdDiffNew").waitFor();

      // 3. A deletion: struck through where the note stood.
      const wrap = A.locator(".sortableBlockWrap", { hasText: "A note to drop." }).first();
      await wrap.hover();
      await wrap.locator(".dragHandle").click();
      await A.locator(".ctxMenuItem", { hasText: "Delete" }).click();
      const struck = (p) => p.locator(`.aiDeletedWrap[data-deleted-id="${dropped.id}"]`);
      await struck(A).waitFor();
      await until(async () => !(await tree(aliceT, pg.id)).some((b) => b.content === "A note to drop."), { what: "the deletion written at once" });

      // What each sees: alice her own as "you", bob each named alice with ✓ and ✗; the outline's buttons on its top note.
      const expectShown = async (p, who) => {
        await rowOf(p, edited.id).locator(".mdDiffView ins.mdDiff", { hasText: "Measured twice." }).waitFor();
        await rowOf(p, added.id).locator(".mdDiffView.mdDiffNew").waitFor();
        await struck(p).waitFor();
        const titles = [await accept(rowOf(p, edited.id)).getAttribute("title"), await accept(rowOf(p, added.id)).getAttribute("title"),
          await accept(rowOf(p, topic.id)).getAttribute("title"), await accept(struck(p)).getAttribute("title")];
        const said = ["Edited by", "Added by", "Added by", "Deleted by"].map((did) => `${did} ${who}`);
        titles.forEach((title, i) => assert(title.includes(said[i]), `"${said[i]}" in ${title}`));
        for (const sub of subs) {
          await rowOf(p, sub.id).locator(".blockRow.aiReview").waitFor();
          assertEq(await rowOf(p, sub.id).locator(".reviewBtns").count(), 0, "a note pasted under the top one carries no buttons of its own");
        }
        assertEq(await p.locator(".blockList .reviewBtns").count(), 4, "four pairs of buttons: one per suggestion");
      };
      await expectShown(A, "you");
      await expectShown(B, "alice");
      assert(!(await accept(rowOf(B, edited.id)).getAttribute("title")).includes("by you"), "bob is not named as you");
      await mode(B).click();
      await modeMenu(B).getByText("4 suggestions on this page", { exact: true }).waitFor();
      await closeMenu(B);
      if (flags.keep) await B.locator(".blockList").screenshot({ path: `${server.dir}/review-suggestions-bob.png`, animations: "disabled" });

      // bob rejects the edit, then accepts the rest from the header's menu.
      await reject(rowOf(B, edited.id)).click();
      await until(async () => (await aliceT.api(`/api/blocks/${edited.id}`)).content === "The cavity has a Q of 1e6.", { what: "the edit taken back" });
      await fromMenu(B, "Accept all");
      const want = [
        { content: "The cavity has a Q of 1e6.", children: [] },
        { content: "A note that stays.", children: [] },
        { content: "A new idea.", children: [] },
        { content: "# Pasted topic", children: [{ content: "- sub one", children: [] }, { content: "- sub two", children: [] }] },
      ];
      await until(async () => same(await tree(aliceT, pg.id), want), { what: `the server's tree ${JSON.stringify(want)}` });
      const shown = (p) => p.locator(".blockList .blockRowWrap .blockRendered").allInnerTexts();
      for (const [p, who] of [[A, "alice"], [B, "bob"]]) {
        await until(async () => !(await p.locator(".blockList .reviewBtns, .blockList .aiReview, .aiDeletedWrap").count()),
          { what: `nothing left to decide on ${who}'s screen` });
        await until(async () => same((await shown(p)).map((s) => s.trim()), ["The cavity has a Q of 1e6.", "A note that stays.", "A new idea.",
          "Pasted topic", "sub one", "sub two"]), { what: `${who}'s screen shows the server's tree` });
      }
      assertEq(await aliceT.api("/api/ai/changes?page_id=" + pg.id).then((r) => r.changes.length), 0, "no suggestion left open");

      // Back to Editing from the menu.
      await choose(A, "Editing");
      await until(async () => (await aliceT.api("/api/prefs/ai-review")).value === false, { what: "Editing again" });
      assertNoProblems(A); assertNoProblems(B);
    } finally {
      await ctxA.close(); await ctxB.close();
      await reviewing(aliceT, false);
    }
  });

  await step("review: alice in Reviewing draws on a PDF page and moves a text box: each is framed with its buttons (none on her own while her pen is armed), the box's old place ghosted; bob's ✗ takes them back", async () => {
    const up = await aliceT.upload("/api/uploads", makePdf([["A paper marked up together", "with a line of text"]]), "review-drawn.pdf", "application/pdf");
    const paper = (await aliceT.api(`/api/blocks/by-doc/${up.doc_id}`, { method: "POST",
      body: { default_title: "Drawn together", source_url: up.source_url } })).id;
    // A text box alice made while editing: no suggestion.
    const box0 = { x: 100, y: 200, w: 60, h: 23, auto: true, size: 12, color: "#1f1f1f", bg: null };
    await aliceT.api(`/api/pages/${paper}/ops`, { method: "POST", body: { client: "e2e", ops: [{ op: "insert", id: "rvBox", parent: paper,
      content: "A margin box", props: { text_box: box0, pdf_page: 1 } }] } });
    const children = async () => (await aliceT.api(`/api/blocks/${paper}/subtree`)).block.children || [];
    const stored = async () => (await children()).find((b) => b.id === "rvBox")?.properties.text_box;
    const inkBlocks = async () => (await children()).filter((b) => b.properties?.ink_url);
    await reviewing(aliceT, true);
    const ctxA = await aliceT.context(browser), ctxB = await bobT.context(browser);
    try {
      const A = await openPage(ctxA, urlOf(paper)), B = await openPage(ctxB, urlOf(paper));
      for (const p of [A, B]) { await waitForPdf(p, 1); await p.locator('[data-box-id="rvBox"]').waitFor({ timeout: 15000 }); }
      const layer = (p) => p.locator('.pdfPageWrap[data-page="1"] .reviewLayer');
      const strokes = (p) => p.locator('.pdfViewer [data-page="1"] .inkLayer path').count();
      assertEq(await layer(A).locator(".reviewObjectFrame").count(), 0, "a box made while editing is no suggestion");

      // A stroke drawn with the pen armed: framed, but no buttons on her own under the pen.
      await A.click("button[aria-label='Handwriting tools']");
      await A.waitForSelector(".pdfInkBar .inkToolBtn.modeActive .inkToolInk");
      const pdfBox = await A.locator('[data-page="1"]').boundingBox();
      await A.mouse.move(pdfBox.x + 300, pdfBox.y + 400);
      await A.mouse.down();
      await A.mouse.move(pdfBox.x + 420, pdfBox.y + 430, { steps: 12 });
      await A.mouse.up();
      await until(async () => (await inkBlocks()).length === 1, { what: "the drawing saved at once" });
      await layer(A).locator(".reviewObjectFrame").waitFor();
      assertEq(await layer(A).locator(".reviewBtns").count(), 0, "no buttons on her own drawing while her pen is armed");
      await A.click("button[aria-label='Handwriting tools']");
      await A.waitForSelector(".pdfInkBar", { state: "detached" });
      await layer(A).locator(".reviewBtns").waitFor();
      assert((await accept(layer(A)).getAttribute("title")).includes("Added by you"), "her drawing's ✓ names her as you");

      // The box dragged: framed where it is, its old place ghosted.
      const r = await A.locator('[data-box-id="rvBox"]').boundingBox();
      await A.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      await A.mouse.down();
      await A.mouse.move(r.x + r.width / 2 + 120, r.y + r.height / 2 + 60, { steps: 8 });
      await A.mouse.up();
      await until(async () => (await stored()).x !== box0.x, { what: "the move saved at once" });
      await until(async () => (await layer(A).locator(".reviewObjectFrame:not(.was)").count()) === 2
        && (await layer(A).locator(".reviewObjectFrame.was").count()) === 1, { what: "both framed on her page, the box's old place ghosted" });

      // bob: both named alice, with ✓ and ✗; his ✗ takes each back.
      const added = (p) => layer(p).locator('button[aria-label="Reject"][title^="Reject: Added by alice"]');
      const changed = (p) => layer(p).locator('button[aria-label="Reject"][title^="Reject: Changed by alice"]');
      await added(B).waitFor();
      await changed(B).waitFor();
      await layer(B).locator(".reviewObjectFrame.was").waitFor();
      if (flags.keep) await B.screenshot({ path: `${server.dir}/review-frames-bob.png`, animations: "disabled" });
      await added(B).click();
      await until(async () => !(await inkBlocks()).length, { what: "the drawing rejected" });
      for (const p of [A, B]) await until(async () => !(await strokes(p)), { what: "and gone from both screens" });
      await changed(B).click();
      await until(async () => { const tb = await stored(); return tb.x === box0.x && tb.y === box0.y; }, { what: "the box back where it was" });
      for (const p of [A, B]) {
        await until(async () => !(await layer(p).locator(".reviewObjectFrame").count()), { what: "no frame left" });
        await until(async () => {
          const pg = await p.locator('[data-page="1"]').boundingBox(), rb = await p.locator('[data-box-id="rvBox"]').boundingBox();
          return Math.abs((rb.x - pg.x) / (pg.width / 612) - box0.x) < 6;
        }, { what: "the box drawn back at its place" });
      }
      assertNoProblems(A); assertNoProblems(B);
    } finally {
      await ctxA.close(); await ctxB.close();
      await reviewing(aliceT, false);
    }
  });

  await step("review: Reading, alice's alone: no editor, title, ink strip or highlighters, a read-only PDF popup, notes selected and copied, a fold kept, Ctrl+Z says why, bob's suggestion named without buttons and the menu without Accept all; bob edits on and she sees it; Editing gives the page back; a viewer's popup is the read-only one and shows no suggestion", async () => {
    const up = await aliceT.upload("/api/uploads", makePdf([["A paper to read", "a passage to copy"]]), "review-read.pdf", "application/pdf");
    const paper = (await aliceT.api(`/api/blocks/by-doc/${up.doc_id}`, { method: "POST",
      body: { default_title: "Read alone", source_url: up.source_url } })).id;
    const note = (content, parent = paper) => aliceT.api("/api/blocks", { method: "POST", body: { parent_id: parent, content } });
    const one = await note("Reading note one");
    const two = await note("Reading note two");
    await note("under two", two.id);
    const three = await note("A note bob suggests on");
    // A suggestion of bob's, and alice's on it, made while each reviews (a label long enough to need its cap);
    // then both edit again.
    await reviewing(bobT, true);
    await bobT.api(`/api/blocks/${three.id}`, { method: "PUT", body: { content: "A note bob suggests on, rewritten." } });
    await reviewing(bobT, false);
    await reviewing(aliceT, true);
    await aliceT.api(`/api/blocks/${three.id}`, { method: "PUT", body: { content: "A note bob suggests on, rewritten twice." } });
    await reviewing(aliceT, false);
    const readingNow = async () => (await aliceT.api("/api/reading")).pages.includes(paper);
    const ctxA = await aliceT.context(browser, { permissions: ["clipboard-read", "clipboard-write"] });
    const ctxB = await bobT.context(browser), ctxV = await vic.context(browser);
    try {
      const A = await openPage(ctxA, urlOf(paper));
      await waitForPdf(A, 1);
      await showNotes(A);
      const ink = () => A.locator("button[aria-label='Handwriting tools']").count();
      const highlighters = () => A.getByRole("group", { name: "Text highlighters" }).count();
      const marking = () => A.locator('.plainTip [role="toolbar"][aria-label="Mark the selection"]').count();
      // a press on the page away from the text closes the popup and the selection
      const closeTip = async (p) => {
        const pg = await p.locator('[data-page="1"]').boundingBox();
        await p.mouse.click(pg.x + pg.width / 2, pg.y + pg.height - 40);
        await p.locator(".plainTip").waitFor({ state: "detached" });
      };
      // In Editing: the strip, the highlighters, the popup's marks, bob's suggestion with ✓ and ✗.
      await accept(rowOf(A, three.id)).waitFor();
      assertEq(await ink(), 1, "the ink strip's button while editing");
      assertEq(await highlighters(), 1, "the highlighters while editing");
      await selectPdfText(A, 1, "a passage to copy");
      await A.locator(".plainTip").waitFor();
      assertEq(await marking(), 1, "the popup marks while editing");
      await closeTip(A);

      // Reading from the header's menu: this page, for alice alone.
      await choose(A, "Reading");
      await until(readingNow, { what: "the page is Reading for alice" });
      await until(async () => (await modeIs(A)) === "Reading", { what: "the header says Reading" });
      assertEq((await bobT.api("/api/reading")).pages.length, 0, "not for bob");
      // bob's suggestion: drawn, with who made it, no buttons; the label leaves the note its room.
      const label = rowOf(A, three.id).locator(".reviewBtns.reviewWho");
      await label.waitFor();
      assert((await label.getAttribute("title")).includes("Edited by bob and you"), `who made it: ${await label.getAttribute("title")}`);
      assertEq(await accept(rowOf(A, three.id)).count(), 0, "no ✓ on a Reading page");
      const room = await rowOf(A, three.id).locator(".blockRow").first().evaluate((row) => {
        const w = (sel) => row.querySelector(sel)?.getBoundingClientRect().width || 0;
        return { row: row.getBoundingClientRect().width, label: w(":scope > .reviewBtns"), body: w(":scope > .blockBody") };
      });
      assert(room.label > 0 && room.label <= room.row * 0.3 + 1, `the label takes at most 30% of the row: ${JSON.stringify(room)}`);
      assert(room.body > room.label, `the note keeps more of the row than the label: ${JSON.stringify(room)}`);
      // the menu: Previous and Next stay, Accept all and Reject all go
      await mode(A).click();
      await modeMenu(A).getByRole("menuitem", { name: "Next suggestion", exact: true }).waitFor();
      assertEq(await modeMenu(A).getByRole("menuitem", { name: /^(Accept|Reject) all$/ }).count(), 0, "no Accept all or Reject all");
      assertEq(await modeMenu(A).getByRole("menuitemradio", { name: /^Reading/ }).getAttribute("aria-checked"), "true", "Reading is checked");
      if (flags.keep) await A.screenshot({ path: `${server.dir}/reading-menu.png`, animations: "disabled" });
      await closeMenu(A);

      // Nothing to write with: no editor on a press, no title to change, no strip, no highlighters.
      await rowOf(A, one.id).locator(".blockBody").click();
      await frames(A);
      assertEq(await A.locator(".blockEditorCm").count(), 0, "a press opens no editor");
      assertEq(await A.locator(".titleText.editable").count(), 0, "the title is not offered to rename");
      await A.locator(".titleText").click();
      await frames(A);
      assertEq(await A.locator(".titleEdit").count(), 0, "a press on the title changes nothing");
      assertEq(await ink(), 0, "no ink strip");
      assertEq(await highlighters(), 0, "no text highlighters");
      // The PDF popup keeps its read tools alone.
      await selectPdfText(A, 1, "a passage to copy");
      await A.locator(".plainTip").waitFor();
      assertEq(await marking(), 0, "no colours to mark with");
      assertEq(await A.locator(".plainTip").getByRole("button", { name: "Copy", exact: true }).count(), 1, "Copy stays");
      assertEq(await A.locator(".plainTip").getByRole("button", { name: "Comment on this passage" }).count(), 0, "no comment on a new passage");
      await closeTip(A);
      // Notes are still selected and copied: a drag across them selects
      // their text, and Esc on it the notes it runs across.
      const centre = async (id) => {
        const b = await rowOf(A, id).locator(".blockBody").first().boundingBox();
        return { x: b.x + Math.min(30, b.width / 2), y: b.y + b.height / 2 };
      };
      const [from, to] = [await centre(one.id), await centre(two.id)];
      await A.mouse.move(from.x, from.y);
      await A.mouse.down();
      await A.mouse.move(to.x, to.y, { steps: 12 });
      await A.mouse.up();
      await until(async () => (await A.evaluate(() => getSelection().toString())).includes("note one"),
        { what: "the drag selected text across the notes" });
      await A.keyboard.press("Escape");
      await until(async () => (await A.locator(".blockRow.selected").count()) >= 2, { what: "the two notes selected" });
      await A.evaluate(() => navigator.clipboard.writeText("before"));
      await A.keyboard.press("ControlOrMeta+c");
      const copied = await until(async () => {
        const text = await A.evaluate(() => navigator.clipboard.readText());
        return text.includes("Reading note one") && text.includes("Reading note two") ? text : null;
      }, { what: "the selected notes copied" });
      assert(!copied.includes("before"), "the copy replaced the clipboard");
      await A.keyboard.press("Escape");
      // A fold is kept (it changes nothing on the page); Ctrl+Z says why nothing is undone.
      await rowOf(A, two.id).getByRole("button", { name: "Collapse children" }).click();
      await until(async () => (await aliceT.api(`/api/blocks/${two.id}`)).properties?.collapsed === true, { what: "the fold saved" });
      await A.evaluate(() => document.activeElement?.blur()); // (the fold's button keeps the keys otherwise)
      await A.keyboard.press("ControlOrMeta+z");
      await until(async () => (await A.locator(".statusPill").allInnerTexts()).join(" ").includes("set to Reading"),
        { what: "Ctrl+Z says the page is set to Reading" });

      // bob edits on, and alice sees it.
      const B = await openPage(ctxB, urlOf(paper));
      await waitForPdf(B, 1);
      await showNotes(B);
      await editRow(B, "Reading note one");
      await B.keyboard.type(" (bob's)");
      await closeEditor(B);
      await until(async () => (await rowOf(A, one.id).locator(".blockRendered").innerText()).includes("Reading note one (bob's)"),
        { what: "bob's edit on alice's Reading page", timeout: 10000 });
      assertEq(await accept(rowOf(B, three.id)).count(), 1, "bob decides on his page");

      // A viewer: the read-only popup, no suggestion, no mode to choose.
      const V = await openPage(ctxV, urlOf(paper));
      await waitForPdf(V, 1);
      await V.locator(".blockRow", { hasText: "A note bob suggests on, rewritten twice." }).waitFor();
      await selectPdfText(V, 1, "a passage to copy");
      await V.locator(".plainTip").waitFor();
      assertEq(await V.locator('.plainTip [role="toolbar"][aria-label="Mark the selection"]').count(), 0, "a viewer's popup does not mark");
      assertEq(await V.locator(".plainTip").getByRole("button", { name: "Copy", exact: true }).count(), 1, "and keeps Copy");
      await closeTip(V);
      assertEq(await V.locator(".reviewModeBtn, .reviewBtns, .aiReview").count(), 0, "a viewer has no mode and sees no suggestion");

      // Editing gives the page back.
      await choose(A, "Editing");
      await until(async () => !(await readingNow()), { what: "Reading lifted" });
      await until(async () => (await modeIs(A)) === "Editing", { what: "the header says Editing" });
      await accept(rowOf(A, three.id)).waitFor();
      await until(async () => (await ink()) === 1, { what: "the ink strip back" });
      await editRow(A, "Reading note one (bob's)");
      await closeEditor(A);
      assertEq(await A.locator(".titleText.editable").count(), 1, "the title can be renamed again");
      assertNoProblems(A); assertNoProblems(B); assertNoProblems(V);
    } finally {
      await ctxA.close(); await ctxB.close(); await ctxV.close();
      await aliceT.api(`/api/pages/${paper}/reading`, { method: "PUT", body: { on: false } }).catch(() => {});
      await reviewing(bobT, false);
      await reviewing(aliceT, false);
    }
  });
}
