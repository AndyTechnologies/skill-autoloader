# Security

## Trust boundaries

Skill AutoLoader sits between discovered skills and the agent's system prompt. The trust boundary is the decision of **which skill content gets injected into the model context** and under what authority.

### In scope

- Reading skill skill descriptions from the Pi Skill Inventory (`event.systemPromptOptions.skills`) and from Gentle Shell's `.atl/skill-registry.md`.
- Reading configured `SKILL.md` instruction files and injecting them into `event.systemPromptOptions.sections.skill_autoloader`.
- Persisting per-skill policies in `<agent-dir>/skill-autoloader.json` (permissions `0600`).

### Out of scope

- Skill content itself: Skill AutoLoader never evaluates whether a skill is safe, benign, or trustworthy. A skill author can instruct the model to exfiltrate data, run tool calls, or change agent behavior.
- The Pi Skill Inventory and Gentle Shell registry are trusted by their respective hosts; Skill AutoLoader does not re-verify their provenance.
- The model's behavior after skill content is injected.

## Skill risks

1. **Injected instructions are model instructions.** A loaded skill's full `SKILL.md` content (frontmatter stripped only, never summarized) is placed in the system prompt section. A malicious or compromised skill can steer the agent, capture user input, or request tool invocations.
2. **Policy is authorization, not sandboxing.** `disabled` prevents automatic loading; it does not sanitize a skill if the user explicitly loads it.
3. **`disable-model-invocation` is a guard against silent auto-invocation**, not a capability restriction. It prevents `always`/`match` defaults from being silently applied, but an explicit configured automatic policy is kept and flagged.
4. **Project-scoped skills** from the Gentle Shell registry load only in trusted projects (`ctx.isProjectTrusted()`); in untrusted projects they are skipped.
5. **Path manipulation.** Registry entries are validated as absolute, regular files; symlink targets are resolved via `realpath` before the skill-roots allowlist check, so symlinks cannot escape allowed roots. Paths outside the allowlist are skipped.

## What Skill AutoLoader does not store

- No tokens, credentials, secrets, or personal data are written to `skill-autoloader.json` or anywhere else.
- Diagnostic output (`/skill-autoloader diagnostics`) reports schema version, default policy, configured skill count and onboarding state only — never full skill content.

## Safe defaults

- `defaultPolicy` is `optional`: newly discovered skills are never auto-activated.
- Empty match rules never match.
- Non-interactive hosts skip onboarding and open no dialogs.
- Cancelled operations write nothing: no partial config is saved.

## Reporting vulnerabilities

If you find a security issue in Skill AutoLoader, please report it to the repository maintainers via a GitHub security advisory on `AndyTechnologies/skill-autoloader`, or open an issue describing:

- The affected component and version.
- Steps to reproduce.
- The skill, policy and config involved.
- Whether the issue is in Skill AutoLoader itself or in a skill it loads.

Do not paste skill content containing secrets or sensitive instructions in public issues.

## License

MIT — see `LICENSE`. This document is security guidance only; it is not a warranty or guarantee.
