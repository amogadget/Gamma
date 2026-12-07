// Help topic "AI services" (docs/dev/help.md "Topics"; docs/dev/ai.md):
// Settings → AI → Models, its Connections (ProviderForm.jsx, ConnectionCard.jsx)
// and What each task uses (SettingsAi.jsx, ai/aiModels.js roleStatus), and the
// chat's model chip. Steps name beats of ai-models (data-beats in help/clips/).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "ai-services",
  group: "ai",
  ...TITLES["ai-services"],
  keywords: T("AI, model, models, provider, connection, API key, key, sign in, subscription, ChatGPT, OpenAI, GPT, Anthropic, Claude, Gemini, DeepSeek, Kimi, Qwen, GLM, Groq, OpenRouter, OpenCode, Ollama, local model, LM Studio, vLLM, custom endpoint, LLM, metadata, translation, handwriting, speech to text, follows chat, usage, cost"),
  needs: [
    { text: T("An account of your own: a guest can't store keys"), fact: "!guest" },
  ],
  parts: [
    { clip: "ai-models", title: T("Connect a service"),
      steps: [
        { beat: 0, text: T("In **Settings › AI › Models**, pick a service") },
        { beat: 1, text: T("Paste its key (or sign in), then tick the models you want") },
        { beat: 3, text: T("Press **Connect**: every task can now use its models") },
        { beat: 4, text: T("Tasks left alone **follow Chat**: change Chat, and they follow") },
      ] },
  ],
  show: {
    requires: { aiConfigured: true },
    missing: T("Open a chat, then press Show me again."),
    steps: [
      { anchor: "chat.model", open: "app.toggleChat", title: T("Pick the chat's model here, with its effort and speed"),
        scene: [{ click: "chat.model" }] },
    ],
  },
  settings: "ai-connections",
  guide: "ai-services-you-can-connect",
  related: ["ai-chat", "skills", "local-agents", "library-agent"],
};
