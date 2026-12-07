// An agent's icon (docs/dev/ai.md "The picker"), apart from the chat's own
// modules so what shows an agent outside the chat (a comment's avatar,
// collaboration/Presence.jsx) does not bring the chat's wording along.
// Beside chat/agents.js, which stays pure for its node tests.
import { BotIcon, LinkIcon, SparklesIcon } from "../shared/ui/Icons";
import { GAMMA } from "./agents.js";

// An agent's icon by its name, in the picker and History's rows: Gamma
// AI's sparkles, a computer agent's bot.
export const agentIcon = (name) => (name === GAMMA ? SparklesIcon : BotIcon);

// The same by an agent's kind (agents.js agentKind), for what an agent
// wrote or made (a comment's avatar, a highlight's row): a connection's is
// the link Settings → Integrations draws it with.
const KIND_ICONS = { gamma: SparklesIcon, computer: BotIcon, connection: LinkIcon };
export const agentKindIcon = (kind) => KIND_ICONS[kind] || BotIcon;
