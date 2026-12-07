// Publishing a page to Gamma Cloud (docs/dev/mirror.md "Publishing"). Three
// servers: the suite's own (the publishing server), a second Gamma started as
// the share host (cloud sign-in under provision with GAMMA_CLOUD_SHARE_HOST=1),
// and a stand-in account server both trust (../fakeCloud.mjs). The suite's
// server gets cloud sign-in from its admin; an account links its Gamma Cloud
// identity through the real round trip (the share popover's link action →
// Settings → Account & sync › Gamma Cloud's Link, the fake authorizing at once), then publishes a
// page from the share popover: its pretty address on the share host's page
// host (GAMMA_PAGE_HOST={username}-pages.localhost — Chromium resolves every
// *.localhost name to the loopback itself, no DNS) opening in the share view
// for anyone with the address kept, the synced state line, the cloud share's
// access, Sync now, the header pill and Settings' Publishing row, Unpublish,
// Settings' Stop publishing all, a page published with the pages inside it
// (counted before, the page inside read as published with it, Leave out
// keeping it off the share host), a visitor's report of the published page
// sent on to Gamma Cloud, and the free plan's cap of five pages.
import { Account, Server, wanted, live } from "../harness.mjs";
import { FakeCloud } from "../fakeCloud.mjs";

export async function publishScenarios(env) {
  const { server, browser, step, openPage, assert, assertEq, assertNoProblems, until } = env;
  if (!wanted("publish")) return;
  const cloud = new FakeCloud();
  await cloud.start();
  const host = new Server({ env: { GAMMA_CLOUD_ISSUER: cloud.issuer, GAMMA_CLOUD_POLICY: "provision", GAMMA_CLOUD_SHARE_HOST: "1",
    GAMMA_PAGE_HOST: "{username}-pages.localhost" } });
  let admin = null;
  try {
    await host.start();
    cloud.shareHost = host.base;
    await server.manage("create-user", "pub-admin", "pub-admin-pw");
    await server.manage("set-admin", "pub-admin", "on");
    admin = await new Account(server, "pub-admin", "pub-admin-pw").login();
    await admin.api("/api/admin/settings", { method: "PUT", body: { cloud_issuer: cloud.issuer } });
    await server.manage("create-user", "pubber", "pubber-pw");
    const user = await new Account(server, "pubber", "pubber-pw").login();
    cloud.person("sub-pubber", "pubber");
    const paper = await user.api("/api/pages", { method: "POST", body: { title: "Published paper" } });
    await user.api(`/api/pages/${paper.id}/ops`, { method: "POST", body: { client: "e2e", ops: [
      { op: "insert", id: "pubblk1", parent: paper.id, position: "a0", content: "a note for the cloud" }] } });
    const pageUrl = `${server.base}/?page=${paper.id}&ws=${user.ws}`;
    const ctx = await user.context(browser);
    let page;
    const popover = () => page.locator(".sharePopover");
    const publishRow = () => popover().locator('.setRow[data-setting="Publish"]');
    async function openShare() {
      await page.getByRole("button", { name: "Share", exact: true }).click();
      await popover().waitFor();
    }

    await step("publish: the share popover asks for a Gamma Cloud account and the round trip links it", async () => {
      page = await openPage(ctx, pageUrl);
      await page.locator(".blockRow", { hasText: "a note for the cloud" }).waitFor({ timeout: 15000 });
      await openShare();
      await publishRow().getByText("Sign in with Gamma Cloud to publish.", { exact: true }).waitFor();
      await publishRow().getByRole("button", { name: "Link Gamma Cloud account", exact: true }).click();
      const settings = page.getByRole("dialog", { name: "Settings", exact: true });
      await settings.waitFor();
      await settings.getByRole("button", { name: "Link Gamma Cloud account", exact: true }).click();
      // through the account server and back to the page, now linked
      await page.waitForURL((u) => u.pathname === "/" && u.search.includes(paper.id) && !u.search.includes("cloud_error"), { timeout: 15000 });
      await page.locator(".blockRow", { hasText: "a note for the cloud" }).waitFor({ timeout: 15000 });
      const status = await user.api("/api/auth/cloud/status");
      assertEq(status.identity?.username, "pubber", "the account is linked to its cloud identity");
      // the Account pane's row says so, with the settings sync after it
      await page.getByRole("button", { name: "Account & settings", exact: true }).click();
      await page.getByRole("menuitem", { name: "Settings…", exact: true }).click();
      await page.getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: "Account & sync", exact: true }).click();
      const row = page.locator('.setRow[data-setting="Cloud account"]');
      await row.locator(".uiTag", { hasText: "linked" }).waitFor();
      const syncRow = page.locator('.setRow[data-setting="Settings sync"]');
      await until(() => syncRow.locator(".settingDesc").textContent().then((t) => t.startsWith("Synced with Gamma Cloud")),
        { timeout: 15000, what: "the settings sync row under the link row" });
      const open = row.getByRole("link", { name: "Visit console", exact: true });
      assertEq((await open.getAttribute("href") || "").replace(/\/$/, ""), cloud.issuer.replace(/\/$/, ""), "Visit console goes to the portal");
      assertEq(await open.getAttribute("target"), "_blank", "the portal opens in a new tab");
      await page.keyboard.press("Escape");
      assertNoProblems(page);
    });

    let url = "";
    await step("publish: Publish puts the page on the share host, synced; its pretty address opens there for anyone", async () => {
      await openShare();
      await publishRow().getByText("Keep this page reachable while this computer is off.", { exact: true }).waitFor({ timeout: 15000 });
      await publishRow().getByRole("button", { name: "Publish", exact: true }).click();
      const linkRow = popover().locator('.setRow[data-setting="Cloud link"]');
      await linkRow.waitFor({ timeout: 30000 });
      // the row shows and copies the pretty address; the token link is the fallback in its hover title
      const pretty = await linkRow.getByRole("button", { name: /Copy link|Copied/ }).getAttribute("title");
      assertEq(pretty, `http://pubber-pages.localhost:${host.port}/published-paper-${paper.id}`, "the pretty address");
      assertEq(await linkRow.locator(".settingDesc").textContent(), pretty, "the row shows it");
      url = (await user.api(`/api/pages/${paper.id}/publish`)).url;
      assert(url.startsWith(`${host.base}/?share=`), `a share link on the share host (${url})`);
      assert((await linkRow.getAttribute("title")).includes(`Also works: ${url}`), "the token link in the hover title");
      const state = popover().locator(".publishState");
      await until(() => state.getAttribute("data-state").then((s) => s === "ok"), { timeout: 15000, what: "the state line reads synced" });
      assert((await state.textContent()).includes("Up to date"), "the pill's wording");
      // anyone opens it on the share host, which has no guest button to offer
      const anon = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      try {
        const shared = await openPage(anon, url);
        await shared.waitForSelector(".readOnlyTitle", { timeout: 15000 });
        assert((await shared.textContent(".readOnlyTitle")).includes("Published paper"), "the title there");
        await shared.locator(".blockRow", { hasText: "a note for the cloud" }).waitFor();
        assertNoProblems(shared);
        // the pretty address: the same share view, the address kept (no redirect), whatever the slug says
        const byName = await openPage(anon, `http://pubber-pages.localhost:${host.port}/an-old-title-${paper.id}`);
        await byName.waitForSelector(".readOnlyTitle", { timeout: 15000 });
        assert((await byName.textContent(".readOnlyTitle")).includes("Published paper"), "the title on the page host");
        await byName.locator(".blockRow", { hasText: "a note for the cloud" }).waitFor();
        assertEq(byName.url(), pretty, "the address bar keeps the pretty address, its slug following the title");
        assertNoProblems(byName);
        // anything else on a page host is the share view's "not found"
        const home = await openPage(anon, `http://pubber-pages.localhost:${host.port}/`);
        await home.getByText("This link doesn't work", { exact: true }).waitFor({ timeout: 15000 });
        assertEq(await home.locator(".loginBtn, .readOnlyTitle").count(), 0, "no app, no sign-in on a page host's home");
        assertNoProblems(home, [/resolve-public.* -> 404/]);
        const login = await openPage(anon, host.base);
        await login.getByRole("link", { name: "Sign in with Gamma Cloud", exact: true }).waitFor();
        assertEq(await login.locator(".loginGuestBtn").count(), 0, "a share host offers no guest");
        assertNoProblems(login);
      } finally { await anon.close(); }
      assertNoProblems(page);
      return pretty;
    });

    await step("publish: a visitor reports the published page from its View menu; the share host sends it on to Gamma Cloud", async () => {
      const pretty = `http://pubber-pages.localhost:${host.port}/published-paper-${paper.id}`;
      const anon = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      try {
        const shared = await openPage(anon, pretty);
        await shared.waitForSelector(".readOnlyTitle", { timeout: 15000 });
        await shared.getByRole("button", { name: "View", exact: true }).click();
        await shared.getByRole("menuitem", { name: "Report this page…", exact: true }).click();
        const dialog = shared.locator(".reportModal.reportContent");
        await dialog.waitFor();
        assert((await dialog.locator(".reportQuote").textContent()).includes("Published paper"), "the dialog quotes the title");
        await dialog.getByLabel("Spam, a scam or misleading").check();
        await dialog.locator("textarea").fill("Ads for a casino");
        await dialog.getByRole("button", { name: "Send report", exact: true }).click();
        await shared.getByRole("status").filter({ hasText: "Report sent." }).waitFor();
        await dialog.waitFor({ state: "detached" });
        await until(async () => cloud.filed.some((r) => r.details === "Ads for a casino"), { what: "Gamma Cloud has it", timeout: 15000 });
        const sent = cloud.filed.find((r) => r.details === "Ads for a casino");
        assertEq(`${sent.kind} ${sent.reason} ${sent.title} ${sent.author} ${sent.page_id}`,
          `page spam Published paper pubber ${paper.id}`, "the page, as the share host read it");
        assertEq(sent.link, pretty, "the published address the visitor was on");
        assertEq(`${sent.reporter}|${sent.by}`, "|", "a visitor without an account, sent unsigned");
        assertNoProblems(shared);
      } finally { await anon.close(); }
    });

    await step("publish: the cloud share's access, Sync now, the header pill and Settings' Publishing row", async () => {
      const token = new URL(url).searchParams.get("share");
      // the cloud share's tiles, not the page's own General access above them
      await popover().getByRole("group", { name: "Who can open the cloud link" }).getByRole("button", { name: /Signed in/ }).click();
      await until(() => user.api(`/api/pages/${paper.id}/publish`).then((s) => s.share?.audience === "users"),
        { timeout: 20000, what: "the audience changed on the share host" });
      assertEq((await fetch(`${host.base}/api/share/${token}`)).status, 401, "signed-in only: an anonymous visitor is asked to sign in");
      const state = popover().locator(".publishState");
      await until(() => state.getAttribute("data-state").then((s) => s === "ok"), { timeout: 15000, what: "synced after the change" });
      await popover().getByRole("button", { name: "Sync now", exact: true }).click();
      await until(() => state.getAttribute("data-state").then((s) => s === "ok"), { timeout: 20000, what: "synced after Sync now" });
      await page.keyboard.press("Escape");
      await popover().waitFor({ state: "detached" });
      // the header's sync pill follows the publication and names it
      const pill = page.locator(".mirrorPill");
      await pill.waitFor();
      assert((await pill.getAttribute("title")).startsWith("Published to Gamma Cloud"), "the pill names the publication");
      await pill.click();
      await page.locator(".mirrorPopover .popoverTitle", { hasText: "Published to Gamma Cloud" }).waitFor();
      await page.locator(".mirrorPopover").getByRole("button", { name: "Sync settings", exact: true }).click();
      await page.locator(".mirrorPopover").getByText("Automatic sync", { exact: true }).waitFor();
      for (const hidden of ["Direction", "Force pull", "Force push", "Detach", "Remove origin"]) {
        assertEq(await page.locator(".mirrorPopover").getByText(hidden, { exact: false }).count(), 0, `no ${hidden} for a publication`);
      }
      await pill.click();
      // the pill belongs to the published page: none on the home page, back on the page
      await page.goto(new URL("/", pageUrl).href);
      await page.getByRole("button", { name: "Account & settings", exact: true }).waitFor();
      assertEq(await page.locator(".mirrorPill").count(), 0, "no sync pill away from the published page");
      await page.goto(pageUrl);
      await pill.waitFor();
      // Settings → Account & sync lists it under Publishing; Workspaces keeps it out of the clones
      await page.getByRole("button", { name: "Account & settings", exact: true }).click();
      await page.getByRole("menuitem", { name: "Settings…", exact: true }).click();
      const nav = page.getByRole("navigation", { name: "Settings categories" });
      await nav.getByRole("button", { name: "Account & sync", exact: true }).click();
      const row = page.locator(".syncRow[data-publication]");
      await row.waitFor();
      assert((await row.textContent()).includes("1 published page"), "the count of published pages");
      await nav.getByRole("button", { name: "Workspaces", exact: true }).click();
      await page.locator(".settingsPane .scrollBox.wsList").waitFor();
      assertEq(await page.locator(".settingsPane .wsRow", { hasText: "clone of" }).count(), 0, "no publication among the clones");
      assertEq(await page.locator(".settingsPane .syncRow[data-publication]").count(), 0, "its workspace is an ordinary row there");
      await page.keyboard.press("Escape");
      assertNoProblems(page);
    });

    await step("publish: Unpublish takes the page off the share host and keeps it here", async () => {
      const token = new URL(url).searchParams.get("share");
      await openShare();
      await popover().locator('.setRow[data-setting="Cloud link"]').waitFor({ timeout: 15000 });
      await popover().getByRole("button", { name: "Unpublish", exact: true }).click();
      await popover().locator(".mirrorConfirm").getByRole("button", { name: "Unpublish", exact: true }).click();
      await publishRow().getByRole("button", { name: "Publish", exact: true }).waitFor({ timeout: 20000 });
      assertEq((await fetch(`${host.base}/api/share/${token}`)).status, 404, "the cloud link no longer opens");
      assertEq((await user.api(`/api/pages/${paper.id}/publish`)).published, false, "not published");
      assert((await page.locator(".blockRow", { hasText: "a note for the cloud" }).count()) === 1, "the page stays here");
      await until(() => page.locator(".mirrorPill").count().then((c) => c === 0), { what: "the sync pill goes with the last published page" });
      assertNoProblems(page);
    });

    await step("publish: Settings' Publishing row stops publishing every page", async () => {
      const again = await user.api(`/api/pages/${paper.id}/publish`, { method: "POST", body: {} });
      const token = new URL(again.url).searchParams.get("share");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Account & settings", exact: true }).click();
      await page.getByRole("menuitem", { name: "Settings…", exact: true }).click();
      await page.getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: "Account & sync", exact: true }).click();
      const row = page.locator(".syncRow[data-publication]");
      await until(() => row.textContent().then((t) => t.includes("1 published page")), { what: "the row counts the page again" });
      await row.getByRole("button", { name: "More" }).click();
      await page.locator(".ctxMenu button", { hasText: "Stop publishing all" }).click();
      await page.getByRole("button", { name: "Stop publishing", exact: true }).click();
      await until(() => row.count().then((c) => c === 0), { timeout: 20000, what: "an empty publication leaves the list" });
      assertEq((await fetch(`${host.base}/api/share/${token}`)).status, 404, "the cloud link no longer opens");
      await page.keyboard.press("Escape");
      assertNoProblems(page);
    });

    await step("publish: the pages inside go along and count; a page inside reads as published with it, and Leave out keeps it off", async () => {
      const settings = page.getByRole("dialog", { name: "Settings", exact: true });
      if (await settings.count()) {
        await settings.getByRole("button", { name: "Close settings", exact: true }).click();
        await settings.waitFor({ state: "detached" });
      }
      const tree = await user.api("/api/pages", { method: "POST", body: { title: "Tree paper" } });
      const kid = await user.api("/api/pages", { method: "POST", body: { title: "Tree kid", parent_page: tree.id } });
      await page.goto(`${server.base}/?page=${tree.id}&ws=${user.ws}`);
      await openShare();
      await popover().locator("[data-publish-inside]")
        .getByText("The 1 page inside it goes along, and each page counts against your plan.", { exact: true }).waitFor({ timeout: 15000 });
      await publishRow().getByRole("button", { name: "Publish", exact: true }).click();
      await popover().locator('.setRow[data-setting="Cloud link"]').waitFor({ timeout: 30000 });
      const token = new URL((await user.api(`/api/pages/${tree.id}/publish`)).url).searchParams.get("share");
      assertEq((await fetch(`${host.base}/api/blocks/${kid.id}?share=${token}`)).status, 200, "the cloud link opens the page inside");
      await page.keyboard.press("Escape");
      await popover().waitFor({ state: "detached" });

      // the page inside: the sync pill covers it, and the popover names the page it goes with
      await page.goto(`${server.base}/?page=${kid.id}&ws=${user.ws}`);
      await page.locator(".mirrorPill").waitFor({ timeout: 15000 });
      await openShare();
      await popover().locator("[data-publish-carried]")
        .getByText("Published with “Tree paper”, the page it is inside.", { exact: true }).waitFor({ timeout: 15000 });
      const carried = popover().locator('.setRow[data-setting="Cloud link"]');
      assert((await carried.getByRole("button", { name: /Copy link|Copied/ }).getAttribute("title")).endsWith(`?page=${kid.id}`),
        "its cloud link is the published page's, opened on it");
      assertEq(await publishRow().count(), 0, "no Publish row for a page that is published with its parent");
      await popover().locator(".publishState").waitFor();
      // Settings counts every page there, as the plan does
      assertEq((await user.api(`/api/mirrors/${user.ws}`)).published_pages.length, 2, "both pages in the publication");

      // Leave out: off the share host, the parent still published, and the rounds after keep it off
      await carried.getByRole("button", { name: "Leave out", exact: true }).click();
      await popover().locator(".mirrorConfirm").getByRole("button", { name: "Leave out", exact: true }).click();
      await popover().locator("[data-publish-left-out]")
        .getByText("Left out of “Tree paper”, which is published. Publish puts it back, with a link of its own.", { exact: true })
        .waitFor({ timeout: 20000 });
      await user.api(`/api/mirrors/${user.ws}/sync?wait=1`, { method: "POST" });
      assertEq((await fetch(`${host.base}/api/blocks/${kid.id}?share=${token}`)).status === 200, false, "the page inside is off the share host");
      assertEq((await fetch(`${host.base}/api/blocks/${tree.id}?share=${token}`)).status, 200, "its parent stays published");
      await page.keyboard.press("Escape");
      await popover().waitFor({ state: "detached" });
      assertNoProblems(page);
      // (unpublished again, so the cap below counts from nothing)
      await user.api(`/api/pages/${tree.id}/publish`, { method: "DELETE" });
    });

    await step("publish: the free plan publishes five pages; the popover counts them and refuses a sixth", async () => {
      const settings = page.getByRole("dialog", { name: "Settings", exact: true });
      if (await settings.count()) {
        await settings.getByRole("button", { name: "Close settings", exact: true }).click();
        await settings.waitFor({ state: "detached" });
      }
      const others = [];
      for (let n = 1; n <= 5; n++) others.push(await user.api("/api/pages", { method: "POST", body: { title: `Cap paper ${n}` } }));
      for (const other of others.slice(0, 3)) await user.api(`/api/pages/${other.id}/publish`, { method: "POST", body: {} });
      await openShare();
      await publishRow().getByText("3 of 5 pages published", { exact: true }).waitFor({ timeout: 15000 });
      await page.keyboard.press("Escape");
      await popover().waitFor({ state: "detached" });
      for (const other of others.slice(3)) await user.api(`/api/pages/${other.id}/publish`, { method: "POST", body: {} });
      await openShare();
      await publishRow().getByText("5 of 5 pages published", { exact: true }).waitFor({ timeout: 15000 });
      await publishRow().getByRole("button", { name: "Publish", exact: true }).click();
      await popover().getByText("Free plan: up to 5 published pages. Unpublish one, or upgrade your Gamma Cloud plan.", { exact: true })
        .waitFor({ timeout: 20000 });
      const account = popover().getByRole("link", { name: "Open account", exact: true });
      assertEq((await account.getAttribute("href")).replace(/\/$/, ""), cloud.issuer, "Open account goes to the portal");
      assertEq((await user.api(`/api/pages/${paper.id}/publish`)).published, false, "the sixth is not published");
      await page.keyboard.press("Escape");
      assertNoProblems(page, [/\/publish -> 409/]);
    });
    await ctx.close();

    // Settings sync with Gamma Cloud (docs/dev/cloud_accounts.md "The preference profile"):
    // an account whose settings here and on the cloud differ links, the app opens
    // Settings → Account & sync on the choice and a dialog asks Fetch from cloud or Push
    // to cloud; cancelled, Sync now asks again. Once synced, Sync now merges. A
    // second account takes Push from the dialog the row opens on its own.
    const linkFromSettings = async (p) => {
      await p.getByRole("button", { name: "Account & settings", exact: true }).click();
      await p.getByRole("menuitem", { name: "Settings…", exact: true }).click();
      await p.getByRole("navigation", { name: "Settings categories" }).getByRole("button", { name: "Account & sync", exact: true }).click();
      await p.getByRole("button", { name: "Link Gamma Cloud account", exact: true }).click();
    };
    await step("publish: a first settings sync asks Fetch from cloud or Push to cloud; Sync now merges", async () => {
      await server.manage("create-user", "syncer", "syncer-pw");
      const syncer = await new Account(server, "syncer", "syncer-pw").login();
      await syncer.api("/api/prefs/profile", { method: "PUT", body: { value: { theme: "sepia", enterNewBlock: false } } });
      const cloudCopy = "sub-syncer /api/me/prefs/profile";
      cloud.prefs.set(cloudCopy, { value: { theme: "system", enterNewBlock: true }, updated_at: new Date().toISOString() });
      cloud.person("sub-syncer", "syncer");
      const sctx = await syncer.context(browser);
      try {
        const sp = await openPage(sctx, `${server.base}/?ws=${syncer.ws}`);
        await linkFromSettings(sp);
        // back from the account server: nothing was replaced, Settings opens on the choice and the dialog asks
        const row = sp.locator('.setRow[data-setting="Settings sync"]');
        const dialog = sp.locator(".confirmModal");
        await dialog.getByText("Settings differ from Gamma Cloud", { exact: true }).waitFor({ timeout: 15000 });
        await row.getByText("Gamma Cloud holds other settings: choose which to keep", { exact: true }).waitFor();
        assertEq(cloud.prefs.get(cloudCopy).value.theme, "system", "the cloud's copy waits for the choice");
        assertEq(await row.getByRole("button").count(), 1, "the row holds only Sync now");
        // cancelled: nothing changes, and Sync now asks again
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        await row.getByRole("button", { name: "Sync now", exact: true }).click();
        // fetch: the cloud's copy replaces this one
        await dialog.getByRole("button", { name: "Fetch from cloud", exact: true }).click();
        await sp.getByText("Settings updated from Gamma Cloud.", { exact: true }).waitFor({ timeout: 15000 });
        await until(() => row.locator(".settingDesc").textContent().then((t) => t.startsWith("Synced with Gamma Cloud")),
          { timeout: 15000, what: "the row reads synced after the fetch" });
        const fetched = (await syncer.api("/api/prefs/profile")).value;
        assertEq(fetched.theme, "system", "the cloud's theme replaced this server's");
        assertEq(fetched.enterNewBlock, true, "the cloud's setting replaced this server's");
        assertEq(cloud.prefs.get(cloudCopy).value.theme, "system", "the cloud's copy is untouched");
        // synced: Sync now merges — a change made on the cloud arrives, and the open tab shows it
        cloud.prefs.set(cloudCopy, { value: { ...cloud.prefs.get(cloudCopy).value, theme: "gray" }, updated_at: new Date().toISOString() });
        await row.getByRole("button", { name: "Sync now", exact: true }).click();
        await until(() => syncer.api("/api/prefs/profile").then((d) => d.value.theme === "gray"),
          { timeout: 15000, what: "the cloud's theme is here" });
        await until(() => sp.evaluate(() => localStorage.getItem("gamma-theme")).then((v) => v === "gray"),
          { what: "the open tab takes the merged theme" });
        assertEq(await sp.locator(live(".confirmModal")).count(), 0, "no dialog outside a conflict");
        await assertNoProblems(sp);
      } finally { await sctx.close(); }
    });
    await step("publish: Push to cloud from the conflict dialog makes this server's settings the cloud's", async () => {
      await server.manage("create-user", "pusher", "pusher-pw");
      const pusher = await new Account(server, "pusher", "pusher-pw").login();
      await pusher.api("/api/prefs/profile", { method: "PUT", body: { value: { theme: "sepia" } } });
      const cloudCopy = "sub-pusher /api/me/prefs/profile";
      cloud.prefs.set(cloudCopy, { value: { theme: "system" }, updated_at: new Date().toISOString() });
      cloud.person("sub-pusher", "pusher");
      const pctx = await pusher.context(browser);
      try {
        const pp = await openPage(pctx, `${server.base}/?ws=${pusher.ws}`);
        await linkFromSettings(pp);
        const dialog = pp.locator(".confirmModal");
        await dialog.getByRole("button", { name: "Push to cloud", exact: true }).click({ timeout: 15000 });
        await pp.getByText("Settings sent to Gamma Cloud.", { exact: true }).waitFor({ timeout: 15000 });
        assertEq(cloud.prefs.get(cloudCopy).value.theme, "sepia", "the cloud holds this server's copy");
        assertEq((await pusher.api("/api/prefs/profile")).value.theme, "sepia", "this server's copy is untouched");
        await assertNoProblems(pp);
      } finally { await pctx.close(); }
    });
  } finally {
    if (admin) await admin.api("/api/admin/settings", { method: "PUT", body: { cloud_issuer: "" } }).catch(() => {});
    await host.stop();
    await cloud.stop();
  }
}
