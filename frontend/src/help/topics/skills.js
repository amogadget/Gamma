// Help topic "Skills" (docs/dev/help.md "Topics"; docs/dev/skills.md): the
// chat's "/" picker (chat/ChatComposerInput.jsx, ComposerPicker.jsx) and
// Settings → AI → Chat › Your skills / Built-in skills (SettingsSkills.jsx).
// Steps name beats of skills-slash (data-beats in help/clips/).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "skills",
  group: "ai",
  ...TITLES["skills"],
  keywords: T("skill, skills, slash, /, slash command, command, prompt, saved prompt, template, instructions, macro, summarize, review, explain, referee, journal club, SKILL.md, Agent Skills, import, arguments, Claude Code, Codex, load skill"),
  needs: [
    { text: T("An AI service connected (or Codex or Claude Code on this computer)"), fact: "aiConfigured",
      fix: { settings: "ai-connections" } },
  ],
  parts: [
    { clip: "skills-slash", title: T("Run a skill"),
      steps: [
        { beat: 0, text: T("Type **/** in the chat to list your skills") },
        { beat: 1, text: T("Type a few letters to narrow the list") },
        { beat: 2, text: T("Pick one (**Enter** or **Tab**), then say what it works on") },
        { beat: 3, text: T("Send: its instructions go with your message") },
      ] },
  ],
  show: {
    requires: { aiConfigured: true },
    missing: T("Open a chat, then press Show me again."),
    steps: [
      { anchor: "chat.input", open: "app.toggleChat", title: T("Type **/** here to run a skill"),
        body: T("Anywhere in the message, after a space; one message can run several."),
        scene: [{ type: "chat.input" }] },
      { anchor: "settings.skills", title: T("Add your own skills here, or import a SKILL.md"),
        scene: [{ point: "settings.skills" }] },
    ],
  },
  settings: "skills",
  guide: "skills",
  related: ["ai-chat", "local-agents", "library-agent", "ai-services"],
};
