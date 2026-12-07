import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeAccountVisible, claudeSignInAttempt, isClaudeAccountProvider } from "../src/settings/claudeAccount.js";

const official = "https://claude.com/cai/oauth/authorize?state=fixture";

test("Claude Code requires an enabled status for this signed-in account", () => {
  assert.equal(claudeAccountVisible("owner", { enabled: true, connected: false }), true);
  assert.equal(claudeAccountVisible("owner", { enabled: false, connected: true }), false);
  assert.equal(claudeAccountVisible("other-user", { enabled: false }), false);
  assert.equal(claudeAccountVisible("owner", null), false);
  assert.equal(claudeAccountVisible("", { enabled: true }), false);
  assert.equal(claudeAccountVisible("owner", { enabled: "true" }), false);
});

test("only the official Claude Code authorization URL is offered", () => {
  assert.deepEqual(claudeSignInAttempt({ state: "fixture", auth_url: official }), { state: "fixture", url: official });
  assert.equal(claudeSignInAttempt({ auth_url: official }), null);
  for (const auth_url of ["not a URL", "javascript:alert(1)", official.replace("https", "http"),
    official.replace("claude.com", "claude.com.evil.test"), official.replace("claude.com", "user@claude.com"),
    official.replace("claude.com", "claude.com:8443"), official.replace("/authorize", "/other"),
    `${official}#fragment`, official.split("?")[0]]) {
    assert.equal(claudeSignInAttempt({ state: "fixture", auth_url }), null, auth_url);
  }
});

test("the built-in provider is distinct from ordinary Anthropic API keys", () => {
  assert.equal(isClaudeAccountProvider({ id: "claudeGA" }), true);
  assert.equal(isClaudeAccountProvider({ protocol: "claude-account" }), true);
  assert.equal(isClaudeAccountProvider({ protocol: "anthropic", service: "anthropic" }), false);
});
