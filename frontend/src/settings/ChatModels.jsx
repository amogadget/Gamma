// Settings → AI → Models › What each task uses › Chat (docs/dev/ai.md
// "Models for each task"): the chat models, the list the chat's model chip
// offers (ai/aiModels.js chatModelList), as rows under the Chat row. Each
// is its connection's logo, the model and its connection, its facts, and
// "default" on the one new chats start with (the account's chat model,
// which the chip switches too, on every device); the others offer Make
// default, and every one but the default Remove. One no longer offered
// stays, marked unavailable, until it is removed. Choose models…, the
// row's control, opens the model menu as a checklist of every
// connection's models: a tick adds one to the list, another takes it off,
// the default ticked and kept.
import { MenuSelect } from "../shared/ui/Menus";
import { ModelFacts, ModelMenuList } from "../ai/ModelMenu.jsx";
import { ProviderLogo } from "../ai/ProviderLogo.jsx";
import { chatModelList, taskRow } from "../ai/aiModels.js";
import { Row } from "./SettingsKit";
import { MessageSquareIcon, XIcon } from "../shared/ui/Icons";
import { t } from "../shared/i18n/i18n.js";

// A Row's icon is a component: a connection's logo, one per service.
const LOGOS = new Map();
function logoOf(service) {
  if (!LOGOS.has(service)) LOGOS.set(service, ({ size }) => <ProviderLogo service={service} size={size} />);
  return LOGOS.get(service);
}

// One chat model's row: `row` a chatModelList row, `ai` useAiModels'.
function ChatModelRow({ row, ai }) {
  const info = ai.aiInfo;
  const m = row.model;
  const name = row.label;
  return (
    <Row icon={logoOf(m?.service || "")} label={name} role="listitem" data-setting={null}
      tag={row.current ? <span className="uiTag">{t("default")}</span> : !m ? <span className="uiTag warn">{t("unavailable")}</span> : null}
      hint={m ? m.provider_name : info?.missing?.[row.id]?.connection || t("a removed connection")}>
      <span className="setRowControls">
        {m ? <ModelFacts model={m} /> : null}
        {m && !row.current ? (
          <button type="button" className="uiBtn sm" disabled={!ai.canWrite} title={t("New chats start with {model}", { model: name })}
            onClick={() => ai.setRole("chat", row.id)}>{t("Make default")}</button>
        ) : null}
        <button type="button" className="uiBtn sm iconSq" disabled={!ai.canWrite || row.current}
          aria-label={t("Remove {model} from the chat models", { model: name })}
          title={row.current ? t("New chats start with this model: make another the default to remove it") : t("Remove from the chat models")}
          onClick={() => ai.toggleFavorite(row.id)}>
          <XIcon size={14} />
        </button>
      </span>
    </Row>
  );
}

// The Chat row and its models under it. `ai`: useAiModels' (with aiInfo).
export function ChatModels({ ai }) {
  const info = ai.aiInfo;
  const list = chatModelList(info);
  const current = list.find((row) => row.current)?.id || "";
  return <>
    <Row icon={MessageSquareIcon} label={t("Chat")} {...taskRow(info, "chat", t("The models the chat offers; new chats start with the default"))}
      title={t("The models the chat's model chip switches between, on every device. New chats start with the default, which titles and structured notes use too; picking another in the chat makes it the default and adds it here.")}>
      <MenuSelect label={t("Chat models")} options={[]} disabled={!ai.canWrite} display={t("Choose models…")}
        listbox={(at) => (
          <ModelMenuList {...at} label={t("Chat models")} models={ai.models} missing={info?.missing} value={current}
            checked={ai.favorites} onToggle={ai.toggleFavorite} />
        )} />
    </Row>
    <div className="setSubRows" role="list" aria-label={t("Chat models")}>
      {list.map((row) => <ChatModelRow key={row.id} row={row} ai={ai} />)}
    </div>
  </>;
}
