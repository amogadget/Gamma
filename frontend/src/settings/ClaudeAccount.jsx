// Scoped Claude Code flow. Keep the one-time code in the input only, and
// never display server errors (which might contain authorization details).
import React from "react";
import { API, apiJson } from "../shared/lib/utils";
import { t } from "../shared/i18n/i18n.js";
import { ExternalLinkIcon } from "../shared/ui/Icons";
import { Field, SubDialog } from "./SettingsKit";
import { CLAUDE_ACCOUNT, claudeAccountVisible, claudeSignInAttempt } from "./claudeAccount.js";

const base = `${API}/ai/${CLAUDE_ACCOUNT}`;
const post = (action, data = {}) => apiJson(`${base}/${action}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
});
const cancel = (state) => { if (state) void post("cancel", { state }).catch(() => {}); };

export function useClaudeAccount(account) {
  const [read, setRead] = React.useState(null);
  const update = (connected) => setRead((prev) => prev?.account === account
    ? { ...prev, status: { ...prev.status, connected } } : prev);
  React.useEffect(() => {
    setRead(null);
    if (!account) return;
    const controller = new AbortController();
    apiJson(`${base}/status`, { signal: controller.signal, cache: "no-store" }).then((status) => {
      if (!controller.signal.aborted) setRead({ account, status });
    }).catch(() => {}); // Missing, disabled, and unavailable all hide the entry.
    return () => controller.abort();
  }, [account]);
  const status = read?.account === account ? read.status : null;
  return { enabled: claudeAccountVisible(account, status), connected: status?.connected === true, update };
}

export function ClaudeAccountDialog({ connected, onChanged, onClose, onBack }) {
  const code = React.useRef(null);
  const pendingState = React.useRef("");
  const active = React.useRef(false);
  const running = React.useRef(false);
  const [attempt, setAttempt] = React.useState(null);
  const [hasCode, setHasCode] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState(null);
  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      cancel(pendingState.current);
      pendingState.current = "";
    };
  }, []);

  const clearAttempt = () => {
    pendingState.current = "";
    setAttempt(null);
    setHasCode(false);
  };
  async function act(action) {
    if (running.current) return;
    const state = pendingState.current;
    if (action === "complete" && (!state || !code.current?.value.trim())) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    try {
      let request;
      if (action === "complete") {
        request = post(action, { state, code: code.current.value.trim() });
        code.current.value = "";
        setHasCode(false);
      } else {
        if (action === "cancel" && code.current) {
          code.current.value = "";
          setHasCode(false);
        }
        request = post(action, action === "cancel" ? { state } : undefined);
      }
      const result = await request;
      if (action === "start") {
        const next = claudeSignInAttempt(result);
        if (!next || !active.current) cancel(typeof result?.state === "string" ? result.state : "");
        if (!next) throw new Error();
        if (!active.current) return;
        pendingState.current = next.state;
        setAttempt(next);
      } else if (action === "complete" || action === "disconnect") {
        const linked = action === "complete";
        if (result?.connected !== linked) throw new Error();
        if (active.current) clearAttempt();
        onChanged(linked);
      } else if (action === "cancel") {
        if (result?.cancelled !== true) throw new Error();
        if (active.current) clearAttempt();
      } else if (action === "test") {
        if (result?.ok !== true) throw new Error();
        if (active.current) setMessage({ text: t("Claude replied to a test message. This does not check model capabilities, your subscription plan, or its limits.") });
      }
    } catch {
      if (action === "complete") {
        cancel(state);
        if (active.current) clearAttempt();
      }
      if (active.current) setMessage({ error: true, text: action === "test"
        ? t("Claude did not pass the connection test.") : t("Claude Code could not complete the request. Please try again.") });
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  }

  return (
    <SubDialog title={t("Claude Code")} onClose={() => { if (!running.current) onClose(); }} closeButton={!busy}>
      <div className="settingsForm">
        <p className="settingsPaneHint">{t("Anthropic’s terms may restrict subscription use in third-party apps.")}</p>
        {attempt ? <>
          <a className="aiKeyLink" href={attempt.url} data-private-field="" target="_blank" rel="noopener noreferrer">
            {t("Open Claude sign-in")}<ExternalLinkIcon size={14} />
          </a>
          <Field label={t("Claude authorization code")} hint={t("Paste the one-time code shown after signing in on Claude’s website.")}>
            <input className="aiKeyInput" type="password" autoComplete="off" spellCheck={false}
              maxLength={2048} data-private-field="" disabled={busy} ref={code} onInput={(event) => setHasCode(!!event.target.value.trim())} />
          </Field>
          <div className="reportModalBtns settingsAlignStart">
            <button className="uiBtn primary" disabled={busy || !hasCode} onClick={() => act("complete")}>{t("Connect")}</button>
            <button className="uiBtn" disabled={busy} onClick={() => act("cancel")}>{t("Cancel sign-in")}</button>
          </div>
        </> : connected ? <>
          <p role="status">{t("Claude Code connected.")}</p>
          <div className="reportModalBtns settingsAlignStart">
            <button className="uiBtn" disabled={busy} title={t("Send a tiny AI request through this credential to check it still works")}
              onClick={() => act("test")}>{t("Test")}</button>
            <button className="uiBtn" disabled={busy} onClick={() => act("start")}>{t("Reconnect")}</button>
            <button className="uiBtn danger" disabled={busy} onClick={() => {
              if (window.confirm(t("Disconnect Claude Code from Gamma?"))) act("disconnect");
            }}>{t("Disconnect")}</button>
          </div>
        </> : <div className="reportModalBtns settingsAlignStart">
          <button className="uiBtn primary" disabled={busy} onClick={() => act("start")}>{t("Start Claude sign-in")}</button>
        </div>}
        {busy ? <p role="status">{t("Working…")}</p> : null}
        {message ? <p className={message.error ? "aiKeysError" : "aiTestOk"} role={message.error ? "alert" : "status"}>{message.text}</p> : null}
        <div className="reportModalBtns">
          <button className="uiBtn" disabled={busy} onClick={onBack || onClose}>{onBack ? t("Back") : t("Close")}</button>
        </div>
      </div>
    </SubDialog>
  );
}
