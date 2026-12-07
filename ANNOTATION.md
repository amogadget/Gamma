# Gamma Annotation

This deployment branch is based on upstream Gamma **0.4.16**, commit `bdf245e3b8ee2ca7d6de164224bf6e0ce1c9bc9e`. It retains Tim's provider settings and chat interface, adding the owner-scoped Claude Code connection. No annotation site data, login state, keys, provider settings, or CLI binaries are shipped.

- **Claude:** official Claude Code subscription login, no API key for this experimental connector; existing account-only model picker and effort controls; streaming/stop, PNG/JPEG, native PDF and Gamma's permission-checked tools. The CLI's own shell, file tools and MCP are disabled. Gamma owns the tool executions and approval checks.
- **Automation:** upstream release workflows are not active on this deployment branch; it does not publish upstream releases, packages, or store builds.
- **Deployment:** see [Docker deployment](deploy/README.md). The web container sees only the worker socket—not Docker, the CLI binary, or its account profile. Claude remains off unless enabled for one account.
- **Release checks:** verify catalog → `/api/ai/model-info` → existing chat controls → provider for model, effort, and any supported speed/context metadata. Retest streaming, cancellation, images, native PDF, and permitted/denied Gamma tool rounds; report fixture tests separately from actual provider tests.

This experiment is not an Anthropic-supported third-party subscription provider. Review [Anthropic's Claude Code legal and compliance guidance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) before enabling it outside your own private use. Gamma remains licensed under [GNU AGPLv3](LICENSE). Keeping this GitHub repository private by itself does not fulfill the AGPL source-offer obligations for users who interact with a modified network deployment.
