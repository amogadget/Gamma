// Help topic "Agents in comments" (docs/dev/help.md "Topics"): a comment sent
// to Codex on this computer, answered in its thread (agent-comment), and the
// same from another device that opens your server, the turn going through the
// server to the computer and back (agent-far). The facts are
// docs/dev/comments.md "Sent to an agent" and docs/dev/local_agents.md "A
// comment sent to an agent". Each step's beat is an index into its clip's
// data-beats.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "agent-comments",
  group: "ai",
  ...TITLES["agent-comments"],
  keywords: T("Codex, Claude Code, agent, local agent, @codex, mention, Send to Codex, Ask Codex, comment, thread, reply, answer, fix this, Stop, Send again, Open in chat, Inbox, another device, tablet, iPad, phone, NAS, server, remote, offline"),
  needs: [
    { text: T("Codex or Claude Code turned on in Local agents, in the desktop app") },
    { text: T("From another device: that computer on and connected to your server") },
    { text: T("An account of your own, not a guest's"), fact: "!guest" },
  ],
  parts: [
    { clip: "agent-comment", title: T("Ask Codex in a comment"),
      steps: [
        { beat: 0, text: T("Under your comment, tick **Send to Codex**, or type `@codex`") },
        { beat: 1, text: T("Write what it should do: the field reads **Ask Codex…**") },
        { beat: 2, text: T("Send: the thread shows **Codex is working…**, with Stop") },
        { beat: 3, text: T("Codex replies in the thread; **Open in chat** shows its steps") },
      ] },
    { clip: "agent-far", title: T("From another device"),
      steps: [
        { beat: 0, text: T("On a tablet or another computer, send it to **Codex on** your PC") },
        { beat: 1, text: T("It reads **Waiting for** your PC: your server wakes that computer") },
        { beat: 2, text: T("Codex works there, on your computer") },
        { beat: 3, text: T("Its reply comes back into the thread, signed **Codex**") },
      ] },
  ],
  show: {
    missing: T("Type in a comment on a page, then press Show me again."),
    steps: [
      { anchor: "comments.sendTo", optional: true, title: T("Send to Codex"),
        body: T("Ticked, your comment asks the agent, and it answers in this thread."),
        scene: [{ point: "comments.sendTo" }] },
      { anchor: "comments.openChat", optional: true, title: T("Open in chat"),
        body: T("Every step the agent took for this thread, shown in the chat.") },
    ],
  },
  settings: "local-agents",
  guide: "ask-an-agent-in-a-comment",
  related: ["local-agents", "comments", "synced-folders"],
};
