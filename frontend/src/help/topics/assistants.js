// Help topic "Assistants" (docs/dev/help.md "Topics"; docs/dev/mcp.md): an
// outside assistant (Claude Code, Codex, any MCP client) reading the library
// through Gamma's MCP server, connecting one, and its edits, asked first and
// undone from Settings. Its primary action is the assistants setup guide.
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "assistants",
  group: "ai",
  ...TITLES["assistants"],
  keywords: T("MCP, MCP server, Claude Code, Codex, DeepSeek Harness, Cursor, coding agent, terminal, CLI, plugin, integration, connect, token, sign in, OAuth, @Gamma, @Gamma PDF, outside AI, permissions, undo"),
  needs: [
    { text: T("An account of your own, not a guest's"), fact: "!guest" },
    { text: T("Claude Code, Codex, DeepSeek Harness or another MCP client") },
  ],
  parts: [
    { clip: "assistants-mcp", title: T("Ask about your papers"),
      steps: [
        { beat: 0, text: T("Ask your assistant; in Codex, mention **@Gamma PDF**") },
        { beat: 1, text: T("It searches and reads your library through Gamma") },
        { beat: 4, text: T("Click a citation in its answer to open the passage in Gamma") },
      ] },
    { clip: "assistant-connect", title: T("Connect one"),
      steps: [
        { beat: 0, text: T("In **Settings › Integrations**, copy your assistant's command") },
        { beat: 1, text: T("Run it in a terminal; Claude Code then signs in from `/mcp`") },
        { beat: 3, text: T("In the browser, tick the workspaces it may read, then allow it") },
        { beat: 5, text: T("It is listed under **Connected apps**, to change or disconnect") },
      ] },
    { clip: "assistant-edit", title: T("Let it edit, and undo"),
      steps: [
        { beat: 1, text: T("Where you mark a workspace **Edit**, it asks before each change") },
        { beat: 2, text: T("Accept in its own window, and the notes land in Gamma") },
        { beat: 4, text: T("**Changes** on its connection lists what it changed") },
        { beat: 5, text: T("Press **Undo** to take a change back") },
      ] },
  ],
  tour: "assistants",
  settings: "assistants",
  guide: "assistants",
  related: ["local-agents", "library-agent", "editing-modes"],
};
