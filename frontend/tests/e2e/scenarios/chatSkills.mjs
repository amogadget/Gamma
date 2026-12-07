import { Account, fakeAiModels, wanted } from "../harness.mjs";

// Skills in the chat (docs/dev/skills.md): the composer's "/" menu over the
// built-in skills and the account's own, at the message's start and further
// on, a message that runs skills posting each beside its arguments and its
// text whole, the bubble marking the mentions and its copy, the menu's keys,
// Retry and an edit carrying the skills or dropping one with its mention, a
// message from before several read with its mention, Settings → Chat's
// skills reaching the menu without a reload, and a skill gone between the
// catalog's read and the send putting the message back.
// /api/ai/chat is faked and its bodies recorded, as the mentions group does.
export async function chatSkillScenarios(env) {
  const { server, browser, step, openPage, assert, assertEq, assertNoProblems, until } = env;
  if (!wanted("chat-skills")) return;
  await server.manage("create-user", "skills-user", "skills-pw");
  const user = await new Account(server, "skills-user", "skills-pw").login();
  const notes = await user.api("/api/pages", { method: "POST", body: { title: "Skill check" } });
  // `answer(body)` is what the faked chat route sends back: a reply by default.
  const setup = async ({ answer = null } = {}) => {
    const ctx = await user.context(browser, { permissions: ["clipboard-read", "clipboard-write"] });
    await fakeAiModels(ctx);
    await ctx.addInitScript(() => localStorage.setItem("gamma-ai-login-check", "off"));
    const page = await openPage(ctx, `${server.base}/?page=${notes.id}&ws=${user.ws}`);
    const requests = [];
    await page.route("**/api/ai/chat", async (route) => {
      const body = route.request().postDataJSON();
      requests.push(body);
      await route.fulfill(answer?.(body) || { contentType: "application/x-ndjson", body: '{"delta":"Done."}\n' });
    });
    const input = page.getByRole("combobox", { name: "Message AI" });
    await input.waitFor();
    await page.waitForLoadState("networkidle"); // the catalog has landed: "/" opens nothing before
    return { ctx, page, input, requests };
  };
  const menu = (page) => page.getByRole("listbox", { name: "Skills" });
  const names = async (page) => (await menu(page).locator(".slashMenuLabel").allInnerTexts()).map((s) => s.trim());
  const saved = async () => (await user.api(`/api/chats/${notes.id}`)).messages || [];
  const clearChat = () => user.api(`/api/chats/${notes.id}`, { method: "PUT", body: { messages: [] } });

  await step("chat skills: / opens the menu at the start and mid-message, typing filters and Enter inserts; the message posts each skill and its arguments with its text whole, the bubble marks the mentions, and Copy gives the text", async () => {
    await clearChat();
    const { ctx, page, input, requests } = await setup();
    const summarize = { id: "builtin:summarize", name: "summarize", args: "for a journal club" };
    try {
      assert((await input.getAttribute("placeholder")).includes("(/ skill)"), "the placeholder offers skills");
      await input.fill("/");
      await menu(page).waitFor();
      const listed = await names(page);
      for (const name of ["/explain", "/review", "/summarize"]) assert(listed.includes(name), `${name} is in the menu: ${listed}`);
      assertEq(await menu(page).getByRole("option").first().locator(".uiTag").innerText(), "Built-in", "a built-in says so");
      // ↓ moves the choice, Enter inserts it and sends nothing.
      await input.press("ArrowDown");
      await input.press("Enter");
      assertEq(await input.inputValue(), `${listed[1]} `, "the second row's name");
      assertEq(await menu(page).count(), 0, "a pick closes the menu");
      assertEq(requests.length, 0, "choosing a skill does not send the message");
      // The pick puts the caret after the name in the next frame (ChatComposerInput putCaret); a fill whose
      // select-all came before it would type after the name instead of over it.
      await input.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      await input.fill("/sum");
      await until(async () => (await names(page))[0] === "/summarize" && !(await names(page)).includes("/review"),
        { what: "the query filters the rows" });
      assertEq((await menu(page).getByRole("option").first().locator(".slashMenuLabel mark").allInnerTexts()).join(""), "sum",
        "the matched letters are marked");
      await input.press("Enter");
      assertEq(await input.inputValue(), "/summarize ");
      await input.pressSequentially("for a journal club");
      await input.press("Enter");
      await until(() => requests.length === 1);
      assertEq(JSON.stringify(requests[0].skills), JSON.stringify([summarize]), "the message names its skill and its arguments");
      assertEq(requests[0].prompt, "/summarize for a journal club", "the text keeps the mention");
      let bubble = page.locator(".chatBubble.user").last();
      assertEq((await bubble.locator(".chatMsgSkill").innerText()).trim(), "/summarize", "the bubble marks the mention");
      await until(async () => (await saved()).length === 2, { what: "the conversation saved" });
      assertEq(JSON.stringify((await saved())[0].skills), JSON.stringify(requests[0].skills), "stored with the message");
      await page.locator(".chatBubbleRow.user").last().hover(); // a message's tools show with its row
      await page.locator(".chatBubbleRow.user").last().getByTitle("Copy message").click();
      await until(async () => (await page.evaluate(() => navigator.clipboard.readText())) === "/summarize for a journal club",
        { what: "Copy gives the text" });
      // Mid-message, as Codex has it: words first, then "/", twice.
      await page.locator(".chatBubble.ai").last().waitFor();
      await input.fill("Then ");
      await input.pressSequentially("/exp");
      await menu(page).waitFor();
      await input.press("Enter");
      assertEq(await input.inputValue(), "Then /explain ");
      await input.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      await input.pressSequentially("eq. 3, then /rev");
      await menu(page).waitFor();
      await input.press("Enter");
      await input.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      await input.pressSequentially("it");
      await input.press("Enter");
      await until(() => requests.length === 2);
      assertEq(requests[1].prompt, "Then /explain eq. 3, then /review it", "the text whole");
      assertEq(JSON.stringify(requests[1].skills), JSON.stringify([
        { id: "builtin:explain", name: "explain", args: "eq. 3, then it" }, { id: "builtin:review", name: "review", args: "it" }]),
        "each skill it mentions, in order, with what follows it");
      assertEq(JSON.stringify(requests[1].history.find((m) => m.role === "user")?.skills), JSON.stringify(requests[0].skills),
        "the earlier turn's skills ride in the history");
      bubble = page.locator(".chatBubble.user").last();
      assertEq(JSON.stringify(await bubble.locator(".chatMsgSkill").allInnerTexts()), JSON.stringify(["/explain", "/review"]),
        "both mentions marked where they stand");
      assertEq((await bubble.innerText()).trim(), "Then /explain eq. 3, then /review it");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat skills: Escape dismisses the menu where it was, an unknown /usr with Enter goes as plain text, and a path mid-message opens nothing", async () => {
    await clearChat();
    const { ctx, page, input, requests } = await setup();
    try {
      await input.fill("/rev");
      await menu(page).waitFor();
      await input.press("Escape");
      assertEq(await menu(page).count(), 0, "Escape closes the menu");
      await input.press("End");
      await input.pressSequentially("i");
      assertEq(await menu(page).count(), 0, "it stays closed at that place");
      await input.fill(""); // the "/" gone, a new one opens the menu again
      await input.fill("/usr");
      await menu(page).waitFor();
      await menu(page).getByText("No skill matches “/usr”").waitFor();
      await menu(page).getByRole("button", { name: "Manage skills…" }).waitFor();
      await input.press("Enter");
      await until(() => requests.length === 1);
      assertEq(requests[0].prompt, "/usr", "the text as typed");
      assert(!requests[0].skills, "no skill");
      assertEq(await page.locator(".chatBubble.user .chatMsgSkill").count(), 0, "no mention marked");
      await input.fill("see /usr/bin");
      await input.pressSequentially("/");
      assertEq(await menu(page).count(), 0, "a query that matches none opens nothing mid-message");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat skills: Retry and an unchanged edit send the skills again; an edit reads its text again, keeping a skill it still mentions and dropping one it does not", async () => {
    await clearChat();
    const down = { status: 500, contentType: "application/json", body: JSON.stringify({ detail: "The provider is down.", kind: "other" }) };
    let fail = true;
    const { ctx, page, input, requests } = await setup({ answer: () => (fail ? ((fail = false), down) : null) });
    const summarize = (args) => JSON.stringify([{ id: "builtin:summarize", name: "summarize", args }]);
    const edit = async () => {
      await page.locator(".chatBubbleRow.user").last().hover();
      await page.locator(".chatBubbleRow.user").last().getByTitle("Edit and re-send (removes later messages)").click();
      return page.locator(".chatEditBubble");
    };
    try {
      await input.fill("/summarize the methods");
      await input.press("Escape");
      await input.press("Enter");
      await until(() => requests.length === 1);
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await until(() => requests.length === 2, { what: "Retry sends it again" });
      assertEq(JSON.stringify(requests[1].skills), summarize("the methods"), "Retry runs the skill again");
      await page.locator(".chatBubble.ai", { hasText: "Done." }).waitFor();
      let bubble = await edit();
      assertEq(await bubble.locator("textarea").inputValue(), "/summarize the methods", "the edit holds the text as sent");
      await bubble.locator(".chatEditSend").click();
      await until(() => requests.length === 3, { what: "the edit sent" });
      assertEq(JSON.stringify(requests[2].skills), summarize("the methods"), "an unchanged edit runs the skill again");
      bubble = await edit();
      await bubble.locator("textarea").fill("/summarize the results");
      await bubble.locator(".chatEditSend").click();
      await until(() => requests.length === 4, { what: "the edited words sent" });
      assertEq(JSON.stringify(requests[3].skills), summarize("the results"), "the same skill, its new arguments");
      bubble = await edit();
      await bubble.locator("textarea").fill("the methods");
      await bubble.locator(".chatEditSend").click();
      await until(() => requests.length === 5, { what: "the edit without the mention sent" });
      assert(!requests[4].skills, "no skill");
      assertEq(requests[4].prompt, "the methods", "its text alone");
      await until(async () => (await page.locator(".chatBubble.user").count()) === 1 && (await page.locator(".chatBubble.user .chatMsgSkill").count()) === 0,
        { what: "the bubble with no mention marked" });
      assertNoProblems(page, [/\/api\/ai\/chat -> 500/]);
    } finally { await ctx.close(); }
  });

  await step("chat skills: a message from before several (its one skill, the mention cut off its text) reads with its mention, and an edit sends it with its skill", async () => {
    const legacy = { id: "builtin:summarize", name: "summarize", args: "the methods" };
    await user.api(`/api/chats/${notes.id}`, { method: "PUT", body: { messages: [
      { id: "old1", role: "user", text: "the methods", skill: legacy }, { id: "old2", role: "ai", text: "A summary." }] } });
    const { ctx, page, requests } = await setup();
    try {
      const bubble = page.locator(".chatBubble.user").last();
      await until(async () => (await bubble.innerText()).trim() === "/summarize the methods", { what: "the mention put back" });
      assertEq((await bubble.locator(".chatMsgSkill").innerText()).trim(), "/summarize");
      await page.locator(".chatBubbleRow.user").last().hover();
      await page.locator(".chatBubbleRow.user").last().getByTitle("Edit and re-send (removes later messages)").click();
      await page.locator(".chatEditBubble .chatEditSend").click();
      await until(() => requests.length === 1);
      assertEq(requests[0].prompt, "/summarize the methods");
      assertEq(JSON.stringify(requests[0].skills), JSON.stringify([legacy]), "the skill it ran, by its id");
      assertNoProblems(page);
    } finally { await ctx.close(); }
  });

  await step("chat skills: a skill made in Settings is in the / menu without a reload; a built-in turned off leaves it, one kept to / stays", async () => {
    await clearChat();
    const { ctx, page, input, requests } = await setup();
    try {
      // The menu that matches none opens Settings → Chat at Your skills.
      await input.fill("/journal-club");
      await page.getByRole("button", { name: "Manage skills…" }).click();
      const settings = page.getByRole("dialog", { name: "Settings", exact: true });
      await settings.locator('.settingsPane .setHead[data-setting="Chat"]').waitFor();
      await until(() => page.evaluate(() => document.activeElement?.dataset?.setting === "Your skills"),
        { what: "the pane opened at Your skills" });
      await settings.getByRole("button", { name: "Add skill" }).click();
      const editor = page.getByRole("dialog", { name: "New skill", exact: true });
      await editor.getByPlaceholder("paper-summary").fill("journal-club");
      await editor.locator(".setField", { hasText: "Description" }).locator("textarea").fill("Prepares a handout for a journal club");
      await editor.getByPlaceholder("[section or topic]").fill("[audience]");
      await editor.getByRole("textbox", { name: "Instructions", exact: true }).fill("Write a one-page handout for $ARGUMENTS.");
      await editor.getByRole("button", { name: "Save", exact: true }).click();
      await editor.waitFor({ state: "detached" });
      await settings.locator('.settingsPane [data-setting="/journal-club"]').waitFor();
      // How a built-in is offered follows the server's answer: Off leaves the
      // menu, Only when typed keeps it there and takes it from the assistant.
      const stored = async (id) => (await user.api("/api/ai/skills")).skills.find((s) => s.id === id);
      const offered = (name) => settings.getByRole("button", { name: `How /${name} is offered`, exact: true });
      await offered("explain").click();
      await page.getByRole("menuitemradio", { name: "Off", exact: true }).click();
      await until(async () => (await stored("builtin:explain"))?.off, { what: "the built-in stored as off" });
      await until(async () => (await offered("explain").innerText()).includes("Off"), { what: "the row reads Off" });
      await offered("summarize").click();
      await page.getByRole("menuitemradio", { name: "Only when typed", exact: true }).click();
      await until(async () => (await stored("builtin:summarize"))?.model === false,
        { what: "the built-in stored as run from / only" });
      assert(!(await stored("builtin:summarize"))?.off, "still offered in the menu");
      await settings.getByRole("button", { name: "Close settings", exact: true }).click();
      await settings.waitFor({ state: "detached" });
      await input.fill("/");
      await menu(page).waitFor();
      const listed = await names(page);
      assert(listed.includes("/journal-club") && !listed.includes("/explain"), `the new skill in, the one turned off out: ${listed}`);
      assert(listed.includes("/summarize"), `one kept to "/" is still in the menu: ${listed}`);
      const row = menu(page).getByRole("option").filter({ hasText: "/journal-club" });
      assert((await row.innerText()).includes("[audience]"), "its argument hint");
      assertEq(await row.locator(".uiTag").count(), 0, "an account skill has no Built-in tag");
      await input.fill("/journal");
      await input.press("Tab");
      assertEq(await input.inputValue(), "/journal-club ");
      await input.pressSequentially("undergraduates");
      await input.press("Enter");
      await until(() => requests.length === 1);
      const [ran] = requests[0].skills;
      assertEq(ran?.name, "journal-club");
      assert(ran.id && !ran.id.startsWith("builtin:"), "the account skill's own id");
      assertEq(ran.args, "undergraduates");
      assertNoProblems(page);
    } finally {
      await ctx.close();
      // Restore the catalog for the steps after.
      for (const s of (await user.api("/api/ai/skills")).skills) {
        if (s.source === "account") await user.api(`/api/ai/skills/${s.id}?updated_at=${encodeURIComponent(s.updated_at)}`, { method: "DELETE" });
        else if (s.off) await user.api(`/api/ai/skills/${s.id}/state`, { method: "PUT", body: { off: false } });
      }
    }
  });

  await step("chat skills: a skill gone before the send puts the message back in the composer, with the card saying why", async () => {
    await clearChat();
    const gone = { status: 400, contentType: "application/json",
      body: JSON.stringify({ detail: "The skill /summarize was deleted or turned off.", kind: "skill" }) };
    const { ctx, page, input, requests } = await setup({ answer: () => gone });
    let reads = 0;
    page.on("request", (r) => { if (new URL(r.url()).pathname === "/api/ai/skills") reads++; });
    try {
      await input.fill("/summarize the methods");
      await input.press("Escape");
      await input.press("Enter");
      await until(() => requests.length === 1);
      assertEq(requests[0].skills?.[0]?.name, "summarize");
      await page.getByText("That skill is no longer available").waitFor();
      await until(async () => (await input.inputValue()) === "/summarize the methods", { what: "the message back in the composer" });
      assertEq(await page.locator(".chatBubble.user").count(), 0, "the failed message is not left in the transcript");
      await until(() => reads > 0, { what: "the catalog read again" });
      assertNoProblems(page, [/\/api\/ai\/chat -> 400/]);
    } finally { await ctx.close(); }
  });
}
