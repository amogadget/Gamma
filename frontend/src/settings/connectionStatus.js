// What a connection card says of a connection (Settings → AI → Models,
// ConnectionCard.jsx): its one status, read off the last Test and the
// login check, and its credential line. Pure, so node tests it
// (tests/connectionStatus.test.mjs).
import { failureCopy } from "../chat/chatErrors.js";
import { signInWords } from "./aiServices.js";
import { t } from "../shared/i18n/i18n.js";

// The fixes a card offers beside a failure: the ones that open the
// connection's own form (chat/chatErrors.js fixLabel words them).
const OWN_FIXES = ["key", "signin", "connection"];
// Where a fix opens the connection's form (useProviderEditor startEdit's
// `open`): on its models when none is picked, else on the credential step,
// which holds the key, the sign-in and a custom endpoint's address (an
// unreachable one, an endpoint that answers in no AI API's format).
const openFor = (kind) => (kind === "no_model" ? "" : "credential");

const seconds = (result) => (Number.isFinite(result?.latency_ms) ? t("{seconds} s", { seconds: (result.latency_ms / 1000).toFixed(1) }) : "");

// The status pill, {kind, tone, label, title, live, fix, open}: `kind`
// busy | ok | tools (the model checked can't call tools) | failed |
// unchecked, `tone` the uiTag's (StateTag), `fix` the failure's own fix
// ("" for none) and `open` the step its form opens on. `test` is the last Test's result (App's aiKeyTests, or the
// Server list's own), `health` the login check's answer (App's aiHealth),
// which speaks only of a failure; a Test speaks of either. A failure reads
// as the chat's error card does for its kind, the provider's words in the
// title.
export function connectionState({ test = null, health = null, name = "", oauth = false } = {}) {
  const result = test || (health && !health.ok ? health : null);
  if (result?.busy) return { kind: "busy", tone: "pending", live: true, label: t("Testing…"), title: "", fix: "" };
  if (result?.ok) {
    if (result.tools?.ok === false) {
      return { kind: "tools", tone: "warn", label: t("{model} can't use tools", { model: result.model }), title: result.tools.reason || "", fix: "" };
    }
    const label = result.tools ? t("{model} uses tools", { model: result.model }) : t("Working");
    return { kind: "ok", tone: "ok", label: [label, seconds(result)].filter(Boolean).join(" · "),
      title: result.model ? t("Answered with {model}", { model: result.model }) : "", fix: "" };
  }
  if (result) {
    const failed = result.kind ? failureCopy(result.kind, { provider: name, auth: oauth ? "oauth" : "key" }) : null;
    const fix = failed && OWN_FIXES.includes(failed.fix) ? failed.fix : "";
    return { kind: "failed", tone: "failed", label: failed?.headline || result.error || t("Not working"), title: result.error || "",
      fix, open: fix ? openFor(result.kind) : "" };
  }
  if (health?.ok) return { kind: "ok", tone: "ok", label: t("Working"), title: t("Working at the check when Gamma opened"), fix: "" };
  return { kind: "unchecked", tone: "", label: t("Not checked"), title: t("Test sends a tiny request to check it works"), fix: "" };
}

// The line under the name: how it signs in or which key it uses, through
// which protocol, at which address. `protocol` is the server's protocol
// entry ({label}), `oauth` whether it is a sign-in.
export function credentialLine(provider, { protocol = null, oauth = false } = {}) {
  const parts = [];
  if (oauth) {
    parts.push(!provider.oauth_connected ? t("Not signed in")
      : provider.account ? t("Signed in as {account}", { account: provider.account }) : t("Signed in"));
    parts.push(signInWords(provider.protocol).plan);
  } else {
    if (provider.key_hint) parts.push(t("Key {hint}", { hint: provider.key_hint }));
    else if (!provider.shared) parts.push(t("No key"));
    parts.push(protocol?.label || provider.protocol);
  }
  if (provider.base_url) parts.push(provider.base_url);
  return parts.filter(Boolean).join(" · ");
}
