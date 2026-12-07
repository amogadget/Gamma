// Help topic "The library agent" (docs/dev/help.md "Topics"): the chat's
// tools act on the library, and a change waits on its approval card.
// The steps' beats are agent-approve's data-beats.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "library-agent",
  group: "ai",
  ...TITLES["library-agent"],
  keywords: T("agent, tools, permissions, approve, approval, allow, ask first, rename, file, move, folder, label, organize, tidy, undo, Always allow"),
  needs: [
    { text: T("An AI service connected"), fact: "aiConfigured", fix: { settings: "ai-connections" } },
    { text: T("Assistant tools on, in the chat's settings") },
  ],
  parts: [
    { clip: "agent-approve", title: T("Approve a change"),
      steps: [
        { beat: 0, text: T("Ask the chat to file, rename or label your pages") },
        { beat: 1, text: T("A card shows the change; nothing happens until you answer") },
        { beat: 2, text: T("**Allow once** makes it; **Allow in this chat** stops asking here") },
        { beat: 3, text: T("Each change is listed under the reply, with its undo") },
      ] },
  ],
  show: {
    missing: T("The chat isn't available here. Open your library, then press Show me again."),
    steps: [
      { anchor: "chat.settings", open: "app.toggleChat", placement: "left",
        title: T("Its tools are in the chat's settings"),
        body: T("Turn on **Assistant tools**, then choose what it may do without asking."),
        scene: [{ click: "chat.settings" }] },
      // a card waiting in the chat now: point at its answers
      { anchor: "chat.approval", placement: "left", optional: true,
        title: T("Answer the card, and the chat goes on") },
    ],
  },
  settings: "chat-tools",
  guide: "the-library-agent",
  related: ["ai-chat", "editing-modes", "assistants"],
};
