// Help topic "Gamma Cloud" (docs/dev/help.md "Topics"): a Gamma Cloud
// account linked in Account & sync carries the account's settings (the
// preference profile) to every server it signs in to; AI keys stay on each
// server (docs/dev/cloud_accounts.md "The preference profile"). One part,
// settings-sync; each step's beat is an index into its data-beats. Show me
// rings the account menu's card, which opens Account & sync.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "cloud-sync",
  group: "account",
  ...TITLES["cloud-sync"],
  keywords: T("Gamma Cloud, cloud account, link, unlink, sign in, settings sync, Sync now, Fetch from cloud, Push to cloud, preferences, theme, other servers, account & sync, profile"),
  needs: [
    { text: T("An account of your own, not a guest's"), fact: "!guest" },
    { text: T("Gamma Cloud sign-in on this server: an admin turns it on in Settings › Users") },
  ],
  parts: [
    { clip: "settings-sync", title: T("Settings that follow you"),
      steps: [
        { beat: 0, text: T("With your account linked, pick a **Theme** on one server") },
        { beat: 1, text: T("Gamma Cloud takes the change a few seconds later") },
        { beat: 2, text: T("Your other server shows it as soon as you switch to it") },
        { beat: 3, text: T("API keys stay on each server; they never sync") },
      ] },
  ],
  show: {
    missing: T("Open the library or a page, then press Show me again."),
    steps: [
      { anchor: "account.card", title: T("Your card opens **Account & sync**"),
        body: T("Link your Gamma Cloud account there; **Settings sync** under it has **Sync now**.") },
    ],
  },
  settings: "cloud",
  guide: "gamma-cloud-and-settings-sync",
  related: ["sharing", "workspaces", "keyboard"],
};
