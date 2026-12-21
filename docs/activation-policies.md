# Activation policies

Skill AutoLoader defines four activation policies. Each discovered skill resolves to exactly one of them for a given agent start:

| Policy     | Loads automatically? | When                                                                                          |
| ---------- | -------------------- | --------------------------------------------------------------------------------------------- |
| `always`   | Yes                  | Every agent start.                                                                            |
| `match`    | Yes                  | When its `MatchRule` matches the request context (prompt terms, file extensions, path globs). |
| `optional` | No                   | Offered during onboarding/setup; activated only when explicitly chosen.                       |
| `disabled` | No                   | Never loaded automatically.                                                                   |

## Policy precedence

1. **Configured policy wins over the default policy.** If `skills.<identity>.policy` is set, it applies regardless of `defaultPolicy`.
2. When no policy is configured for a skill, `defaultPolicy` applies (default `optional`).
3. `disable-model-invocation` constrains automatic policies: see below.

## disable-model-invocation constraint

A skill may carry `disable-model-invocation: true` (from its SKILL.md frontmatter). This is a **skill-level constraint**: automatic `always`/`match` policies cannot silently override it.

- If a skill is **explicitly configured** with an automatic policy (`always` or `match`) and `disable-model-invocation` is active, the configured policy is **kept but flagged** — the explicit user choice is respected, and consumers can see the flag in the resolution reason.
- If no policy is configured and `defaultPolicy` would be automatic (`always` or `match`), the automatic default is **suppressed** and the skill resolves to `disabled` — it is never silently auto-invoked.

`optional` and `disabled` are never affected by the constraint (they never auto-invoke).

## Relationship with Pi's native skill inventory

Pi maintains its own skill inventory in `systemPromptOptions.skills` and manages which skills appear in the native system prompt via `formatSkillsForPrompt`. Skills with `disableModelInvocation: true` are excluded from Pi's native prompt.

AutoLoader's relationship to Pi's native inventory:

- **AutoLoader injects only into `sections.skill_autoloader`.** It never touches `systemPrompt`, `forceSystemPrompt`, `appendSystemPrompt`, or any other section key.
- **AutoLoader does not modify `skills[]` on the `before_agent_start` event.** The Pi inventory list is read-only from AutoLoader's perspective.
- **AutoLoader does not manage third-party skills.** Skills discovered through Pi's native inventory (including those with `disableModelInvocation: true`) are not added, removed, or modified by AutoLoader.
- **`disabled` in AutoLoader means "not auto-loaded via AutoLoader."** It does not guarantee the skill is hidden from Pi's native inventory — that is a Pi-level concern managed through `disableModelInvocation` in the skill's frontmatter.
- **No duplicate instructions.** AutoLoader does not re-inject skills that are already present in Pi's native inventory unless the user explicitly configures them through AutoLoader's management menu or config file. Each skill is injected at most once, exclusively through `sections.skill_autoloader`.

## Behavioral differences

| Scenario                                  | `always`              | `match`                | `optional`            | `disabled`               |
| ----------------------------------------- | --------------------- | ---------------------- | --------------------- | ------------------------ |
| Fresh session, no config                  | offered in onboarding | offered in onboarding  | offered in onboarding | not offered as auto-load |
| Skill configured, default different       | configured wins       | configured wins        | configured wins       | configured wins          |
| No config, `defaultPolicy: optional`      | n/a                   | n/a                    | not auto-activated    | n/a                      |
| Request mentions skill terms              | loaded                | loaded if rule matches | not auto-activated    | never                    |
| `disable-model-invocation` + auto default | kept, flagged         | kept, flagged          | unaffected            | unaffected               |
| `disable-model-invocation` + no config    | resolved `disabled`   | resolved `disabled`    | unaffected            | unaffected               |
| Match rule empty                          | n/a                   | never matches          | n/a                   | n/a                      |

## Examples

### Always — a core helper skill loads every start

```json
{
  "identity": "rust-development:user:pi",
  "policy": "always"
}
```

The skill's `SKILL.md` is injected into `systemPromptOptions.sections.skill_autoloader` for every agent start, identified by origin, activation reason, base dir and content size.

### Match — a language skill activates on relevant requests

```json
{
  "identity": "github-actions:user:pi",
  "policy": "match",
  "matchRule": {
    "mode": "any",
    "promptTerms": ["github", "actions", "workflow"],
    "extensions": [".yml", ".yaml"],
    "pathGlobs": [".github/workflows/**"]
  }
}
```

With `mode: "any"`, the skill activates when the prompt mentions GitHub Actions **or** a referenced file ends in `.yml`/`.yaml` **or** a path matches `.github/workflows/**`. With `mode: "all"`, every configured category must hold for the skill to activate. An empty rule never matches.

### Optional — the default for newly discovered skills

```json
{
  "identity": "architecture-review:user:pi",
  "policy": "optional"
}
```

Not auto-activated. Offered during onboarding (`Use recommended defaults` registers all discovered skills as `optional`) and can be flipped to another policy anytime via `/skill-autoloader` → Change policy.

### Disabled — a manual-only skill

```json
{
  "identity": "manual-only:user:pi",
  "policy": "disabled",
  "disableModelInvocation": true
}
```

Never auto-loaded, even if `defaultPolicy` were `always`/`match`, and flagged if an explicit automatic policy is configured.

## Precedence summary

```
configured policy  ──┐
                     ├─→ effective policy (configured wins)
defaultPolicy  ──────┘
disable-model-invocation ─→ constrains automatic always/match
```

The effective policy, source (`configured`/`default`), match rule, reason and flag are recorded per skill in `ResolvedSkill` and surfaced in diagnostics and status output.
