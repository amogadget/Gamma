// One AI connection in Settings → AI → Models: the account's own, a shared
// one an admin keeps (Shared with everyone) and, read-only, a shared one a
// member is lent. Its logo, name and billing tag, ONE status (the last
// Test or the check when Gamma opened: connectionStatus.js; a coloured
// pill with its glyph once there is something to say, quiet words while
// nothing is checked, so it never reads as a second billing tag) with the
// failure's own fix beside it, the credential in a line, the models it
// offers as chips (each saying whether it calls tools, a click checking it
// again) folded past six, a subscription's plan in one line that leads to
// Usage › Plans, and Test, Edit… and ⋯ (Remove). Its own class, not
// .aiProvRow, which a dozen other lists share, on the same lines: a media
// row, its logo in the kit's 32 px mark (.aiProvAvatar) on S1, its words on
// S2m (modelsPane.css).
import React from "react";
import { ActionMenu } from "../shared/ui/Menus";
import { StateTag } from "../shared/ui/StateTag.jsx";
import { fixLabel } from "../chat/chatErrors";
import { billingLabel } from "../chat/tokenUsage";
import { ModelFacts } from "../ai/ModelMenu.jsx";
import { modelDisplayName } from "../ai/modelDisplayName.js";
import { ProviderLogo } from "../ai/ProviderLogo.jsx";
import { accessSummary, modelList } from "./providerEditor.js";
import { connectionState, credentialLine } from "./connectionStatus.js";
import { planSummary } from "./planWindows.js";
import { AlertCircleIcon, BanIcon, CheckIcon, ChevronRightIcon, HelpCircleIcon, MoreIcon, Trash2Icon } from "../shared/ui/Icons";
import { fmtDate, t, tn } from "../shared/i18n/i18n.js";
import "./modelsPane.css";

// Chips shown before "+N more" (a seventh one shows rather than "+1 more").
const FOLD_AT = 6;
const STATE_ICONS = { ok: CheckIcon, tools: BanIcon, failed: AlertCircleIcon, unchecked: HelpCircleIcon };

// A model's chip, with what the check of whether it calls tools found
// (`check`, the entry's tool_checks entry): it does (✓), it can't (⊘, the
// reason on hover), or nothing yet. With `onCheck` the chip is a button
// that checks it again (Test with the model).
function ModelTag({ model, row, check, onCheck, busy }) {
  const date = check?.at ? fmtDate(check.at, { dateStyle: "medium" }) : "";
  const status = !check ? t("Tools not checked yet: the first chat with tools checks them")
    : check.ok ? t("Uses tools · checked {date}", { date })
    : t("No tools: {reason} · checked {date}", { reason: check.reason, date });
  const glyph = !check ? null : check.ok ? <CheckIcon size={14} /> : <BanIcon size={14} />;
  const label = row ? modelDisplayName(row) : model;
  if (!onCheck) return <span className="categoryTag aiConnModel" title={status}>{glyph}{label}{row ? <ModelFacts model={row} /> : null}</span>;
  return (
    <button type="button" className="categoryTag aiConnModel" disabled={busy}
      title={check ? t("{status}. Click to check again.", { status }) : t("{status}. Click to check it now.", { status })}
      onClick={() => onCheck(model)}>
      {glyph}{label}
    </button>
  );
}

// `test` the last Test's result, `health` the login check's answer, `usage`
// the plan's windows (a connection with `quota`), `access` who may use a
// shared entry (an admin's card, which says that instead of the "Shared by
// this server" tag a member's lent card wears: its section says it is
// shared). Without `onEdit` the card is read-only: no buttons, its chips
// plain. `onFix(open)` opens the entry's form where the failure's fix is
// ("credential" for a key, a sign-in or an address, "" for its models);
// `onOpenPlans` leads the plan's line to Usage › Plans; `removeLabel` names
// the ⋯ menu's Remove.
export function ConnectionCard({ provider, protocol, oauth, test = null, health = null, usage = null, access = null, busy = false,
  onTest, onEdit, onFix, onRemove, removeLabel, onCheckModel, onOpenPlans, registryModels, credential, actions }) {
  const [unfolded, setUnfolded] = React.useState(false);
  const name = provider.label || provider.protocol;
  const state = connectionState({ test, health, name, oauth });
  const paid = provider.billing || (provider.shared ? "shared" : "");
  const billing = access && paid === "shared" ? "" : paid;
  const models = registryModels ?? modelList(provider.models).map((model) => ({ model }));
  const folds = models.length > FOLD_AT + 1;
  const shown = folds && !unfolded ? models.slice(0, FOLD_AT) : models;
  const plan = !provider.quota || !usage ? ""
    : usage.busy ? t("Checking the plan…")
      : usage.available ? planSummary(usage) : usage.reason || t("The plan does not say what is left");
  return (
    <div className="aiConnCard" data-connection={provider.id}>
      <span className="aiConnLogo aiProvAvatar" aria-hidden="true"><ProviderLogo service={provider.service} size={20} /></span>
      <div className="aiConnBody">
        <div className="aiConnHead">
          <span className="aiConnName">{name}</span>
          {billingLabel(billing) ? (
            <span className="uiTag" title={billing === "shared"
              ? t("An administrator added this connection for everyone on this server. Its key is never shown; its tokens count on your account.")
              : undefined}>
              {billingLabel(billing)}
            </span>
          ) : null}
          <StateTag className="aiConnStatus" role="status" data-kind={state.kind} state={{ ...state, icon: STATE_ICONS[state.kind] || null }} />
          {state.fix && onFix ? (
            <button type="button" className="uiBtn sm aiConnFix" onClick={() => onFix(state.open)}>{fixLabel(state.fix)}</button>
          ) : null}
        </div>
        <span className="aiConnLine">{credential ?? credentialLine(provider, { protocol, oauth })}</span>
        {access ? <span className="aiConnLine">{t("For {who}", { who: accessSummary(access) })}</span> : null}
        <div className="aiConnModels" role="group" aria-label={t("Models of {name}", { name })}>
          {models.length ? shown.map((row) => (
            <ModelTag key={row.id || row.model} model={row.model} row={registryModels ? row : null}
              check={provider.tool_checks?.[row.model]} onCheck={onCheckModel} busy={test?.busy} />
          )) : <span className="aiConnEmpty">{onEdit ? t("No model picked: Edit… to choose one") : t("No model picked")}</span>}
          {folds ? (
            <button type="button" className="categoryTag aiConnModel aiConnMore" aria-expanded={unfolded} onClick={() => setUnfolded((open) => !open)}>
              {unfolded ? t("Show fewer") : tn("+{n} more", "+{n} more", models.length - FOLD_AT)}
            </button>
          ) : null}
        </div>
        {plan ? (onOpenPlans && usage?.available ? (
          <button type="button" className="aiConnPlan" title={t("Every window of the plan, in Usage › Plans")} onClick={onOpenPlans}>
            {plan}<ChevronRightIcon size={14} />
          </button>
        ) : <span className={`aiConnLine${usage?.available === false ? " warn" : ""}`}>{plan}</span>) : null}
      </div>
      {actions ? <div className="aiConnActions">{actions}</div> : onEdit ? (
        <div className="aiConnActions">
          <button type="button" className="uiBtn sm" disabled={busy || test?.busy}
            title={t("Send a tiny AI request through this connection to check it still works")} onClick={onTest}>
            {t("Test")}
          </button>
          <button type="button" className="uiBtn sm" disabled={busy} title={t("Its models, key and name")} onClick={onEdit}>{t("Edit…")}</button>
          <ActionMenu label={t("More")} icon={MoreIcon} iconOnly disabled={busy}
            items={[{ label: removeLabel, icon: Trash2Icon, danger: true, onClick: onRemove }]} />
        </div>
      ) : null}
    </div>
  );
}
