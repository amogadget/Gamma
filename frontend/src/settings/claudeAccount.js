export const CLAUDE_ACCOUNT = "claude-account";
export const CLAUDE_PROVIDER_ID = "claudeGA";

export function isClaudeAccountProvider(provider) {
  return provider.protocol === CLAUDE_ACCOUNT || provider.id === CLAUDE_PROVIDER_ID;
}

// `enabled` is the server's per-account authorization decision. Being a
// server admin or owning a workspace does not imply access to this provider.
export function claudeAccountVisible(account, status) {
  return !!account && status?.enabled === true;
}

export function claudeSignInAttempt(result) {
  if (typeof result?.state !== "string" || !result.state || typeof result.auth_url !== "string") return null;
  try {
    const url = new URL(result.auth_url);
    if (url.origin !== "https://claude.com" || url.pathname !== "/cai/oauth/authorize"
      || !url.search || url.hash || url.username || url.password) return null;
    return { state: result.state, url: url.href };
  } catch {
    return null;
  }
}
