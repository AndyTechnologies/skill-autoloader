# Skill AutoLoader

Deterministic agent skill loading and policy management for Pi, Gentle Shell and Gentle Shell GPUI.

Package: `pi-skill-autoloader` · MIT · `pi install git:github.com/AndyTechnologies/skill-autoloader`

## Problem it solves

Pi-based agents can discover skills from the Pi Skill Inventory and from Gentle Shell's `.atl/skill-registry.md`, but there is no standard way to decide **which skills load for which agent start**, under what conditions, or who approved them. Without policy control:

- Every discovered skill is a candidate for automatic model invocation.
- Project-scoped skills may load in untrusted projects.
- There is no auditable record of why a skill was injected into the system prompt.
- Users cannot review, disable, or re-policy skills without editing files by hand.

Skill AutoLoader gives the user (and the host) deterministic control over skill activation: four policies (`always`, `match`, `optional`, `disabled`), a declarative match rule, strict config validation, and an injection contract that only touches the `skill_autoloader` system-prompt section — never `systemPrompt`, `forceSystemPrompt` or `appendSystemPrompt`.

## How it works

1. **Discovery** — at `before_agent_start`, the Pi Skill Inventory (`event.systemPromptOptions.skills`, authoritative) is combined with Gentle Shell's `.atl/skill-registry.md` (complementary). Entries are deduplicated by identity (`name:scope:source`) and canonical path; project-scoped skills require a trusted project (`ctx.isProjectTrusted()`).
2. **Resolution** — each discovered skill is matched against the persisted config at `<agent-dir>/skill-autoloader.json`. A configured policy wins over the `defaultPolicy` (default `optional`).
3. **Matching** — skills with policy `match` are activated only when their `MatchRule` evaluates against the request context (prompt terms, file extensions, path globs). Evaluation is deterministic: case-insensitive substring/ending/glob matching, **no LLM classifier**.
4. **Loading** — selected skills' `SKILL.md` files are read (YAML frontmatter stripped only, full content preserved), validated as regular files within allowed skill roots, and injected into `event.systemPromptOptions.sections.skill_autoloader` with origin, activation reason, base dir and content size.

## Architecture

Skill AutoLoader uses a hexagonal (ports-and-adapters) architecture. Domain and application layers know nothing about Pi, Gentle Shell, the filesystem, or any UI.

```
domain/          entities, value objects, policy resolver, typed errors
application/     use cases, ports (skill catalog, config repository,
                 skill content, prompt injector, interaction, logger)
adapters/        Pi and Gentle Shell adapters (inbound and outbound)
bootstrap/       composition root (container.ts)
```

See `docs/architecture.md` for the full map, execution flow and Pi contracts.

## Installation

```sh
pi install git:github.com/AndyTechnologies/skill-autoloader
```

This installs the `pi-skill-autoloader` package from GitHub into the active Pi profile.

### Isolated gentle-shell installs

For isolated gentle-shell installs, install the package in the **agent-dir used by that instance**, not in the user's Pi profile. Skill AutoLoader resolves its config location at runtime via `getAgentDir()` from `@earendil-works/pi-coding-agent`, so it reads and writes `<agent-dir>/skill-autoloader.json` for whichever agent dir the instance runs with (including `~/.pi/agent`, `~/.gentle-shell/agent`, or a custom `PI_CODING_AGENT_DIR`).

## Onboarding

When no configuration exists yet and the host is interactive (`tui`, or `rpc` with `GENTLE_SHELL_INTERACTIVE_HOST=1`), `session_start` offers onboarding once with three options:

1. **Configure skills** — opens the `/skill-autoloader` management menu to review and set a policy per skill.
2. **Use recommended defaults** — registers every discovered skill with policy `optional`, then opens the management menu.
3. **Configure later** — dismisses onboarding; skills are not auto-activated (`defaultPolicy` stays `optional`, which never auto-loads).

Cancelling onboarding saves nothing: no partial changes are written.

Re-open setup at any time with:

```text
/skill-autoloader setup
```

Onboarding is skipped in non-interactive hosts (`print`, `json`, and RPC without `GENTLE_SHELL_INTERACTIVE_HOST=1`).

## The four policies

| Policy     | Meaning                                                 |
| ---------- | ------------------------------------------------------- |
| `always`   | Loaded for every agent start.                           |
| `match`    | Loaded when its match rule matches the request context. |
| `optional` | Offered during onboarding/setup; never auto-activated.  |
| `disabled` | Never loaded automatically.                             |

Precedence: a **configured policy wins over the default policy**. When `disable-model-invocation: true` is active on a skill, automatic `always`/`match` policies cannot be silently applied — an explicit configured automatic policy is kept but flagged, and an automatic default is suppressed to `disabled`.

See `docs/activation-policies.md` for examples and behavioral differences.

## Matching configuration

`MatchRule` defines when a `match` policy skill activates:

```json
{
  "mode": "any",
  "promptTerms": ["rust", "cargo"],
  "extensions": [".rs"],
  "pathGlobs": ["**/crates.io/**"]
}
```

- `mode: "any"` — one matching condition suffices.
- `mode: "all"` — every configured category must hold.
- `promptTerms` — matched case-insensitively as substrings of the prompt.
- `extensions` — matched case-insensitively against referenced/context file paths.
- `pathGlobs` — simple globs (`**`, `*`, `?`) matched against file paths.
- An **empty rule** (no terms, no extensions, no path globs) **never matches**.
- Evaluation is deterministic: **no LLM classifier**, no semantic matching.

Example: a skill that activates only when the prompt mentions Rust and a `.rs` file is referenced:

```json
{
  "mode": "all",
  "promptTerms": ["rust"],
  "extensions": [".rs"],
  "pathGlobs": []
}
```

See `docs/configuration.md` for the full schema.

## `/skill-autoloader` menu

Subcommands: `setup`, `list`, `status`, `reset`, `diagnostics`. With no subcommand, `list` is the default.

The main menu offers 7 options:

1. View skills — list discovered skills and counts.
2. Search skills — search by name via `ctx.ui.input()`.
3. Skill details — name, description, origin, path, policy.
4. Change policy — set `always` / `match` / `optional` / `disabled` for a skill.
5. Edit match rule — edit the skill's `MatchRule` via `ctx.ui.editor()` with validation; invalid JSON leaves the previous config unchanged.
6. Set bulk default policy — set `defaultPolicy` for all skills.
7. Done — return.

Individual skill management supports: inventory view, search by name, name/description/origin/policy display, selection, details, policy change, match rule editing, and safe cancel (every `select`/`input`/`editor` returning `null` is treated as cancel and writes nothing).

All UI goes through `ctx.ui.select()`, `ctx.ui.confirm()`, `ctx.ui.input()`, `ctx.ui.editor()` and `ctx.ui.notify()` only: no `ctx.ui.custom()`, no TUI-only components, no direct terminal input. The same extension runs under Pi TUI, gentle-shell TUI and gentle-shell-gpui RPC; dialogs map to native host dialogs.

## Configuration location

The config document lives at:

```text
<agent-dir>/skill-autoloader.json
```

where `<agent-dir>` is resolved at runtime by `getAgentDir()` from `@earendil-works/pi-coding-agent` (never cached at module load). This works in:

- `~/.pi/agent`
- `~/.gentle-shell/agent`
- any directory set via `PI_CODING_AGENT_DIR`

The file is written atomically (temp file + rename) with permissions `0600`. It contains no tokens or credentials.

Example configuration:

```json
{
  "schemaVersion": 1,
  "onboarding": {
    "completed": true,
    "dismissed": false
  },
  "defaultPolicy": "optional",
  "skills": {
    "rust-development:user:pi": {
      "identity": "rust-development:user:pi",
      "policy": "always",
      "matchRule": null,
      "disableModelInvocation": false
    },
    "github-actions:user:pi": {
      "identity": "github-actions:user:pi",
      "policy": "match",
      "matchRule": {
        "mode": "any",
        "promptTerms": ["github", "actions", "workflow"],
        "extensions": [".yml", ".yaml"],
        "pathGlobs": [".github/workflows/**"]
      },
      "disableModelInvocation": false
    },
    "manual-only:user:pi": {
      "identity": "manual-only:user:pi",
      "policy": "disabled",
      "disableModelInvocation": true
    }
  },
  "preferences": {
    "showLoadNotifications": true,
    "softContextWarningCharacters": 50000
  }
}
```

## Compatibility

| Host              | Integration         | Status             |
| ----------------- | ------------------- | ------------------ |
| Pi TUI            | Native extension UI | Verified via tests |
| gentle-shell TUI  | Native extension UI | Verified via tests |
| gentle-shell-gpui | Pi RPC extension UI | Verified via tests |

Only verified where tested (tests cover these). See `docs/compatibility.md`.

Known limitation: RDD native review is blocked by a degraded provider and is documented as a limitation, not implemented.

## Limitations (MVP)

- **Global per-profile policy only** — one `skill-autoloader.json` per agent dir; no per-project overrides yet.
- **RDD native review blocked** — the degraded provider prevents native review integration; documented as a limitation, not implemented.
- Match rules are deterministic string/glob conditions; no semantic or LLM-based matching.

## Testing and development

Bun 1.5.0 is the development toolchain (testing, formatting, linting, type
checking, packaging, CI). The extension itself runs on Node.js 22.19+ and does
not depend on Bun at runtime — see `docs/compatibility.md` and
`docs/development-toolchain.md`.

```sh
# Install dependencies (frozen lockfile)
bun ci

# Run the full test suite (Bun)
bun test

# Watch mode
bun test --watch

# Run only tests affected by changes (import graph)
bun run test:changed

# Run tests in parallel (4 workers)
bun run test:parallel

# Full suite with coverage (text + lcov)
bun run test:coverage

# Type check (Bun checker)
bun run typecheck

# Type check reference (tsc)
bun run typecheck:tsc

# Format
bun run format

# Format check
bun run format:check

# Lint (Bun linter, type-aware)
bun run lint

# Hexagonal boundary checks
bun run check:boundaries

# Package content check
bun run package:check

# All quality gates (sequential)
bun run check

# All quality gates (parallel, read-only checks)
bun run check:parallel

# Dependency audit
bun run security:audit

# Dedupe check
bun run deps:dedupe:check

# License inventory
bun run deps:license:inventory

# Node.js smoke test (Node 22.19+, no Bun globals in src/)
node scripts/node-smoke-test.mjs
```

CI runs `bun ci`, `format:check`, `lint`, `typecheck`, `check:boundaries`, `test`, `package:check` on Ubuntu, macOS and Windows, plus a separate Ubuntu coverage job (`bun run test:coverage`, text + lcov, thresholds enforced) and a security/packaging job (`bun audit`, `bun dedupe --check`, `bun pm licenses --json`, `bun pm untrusted`, `bun pm pack --dry-run --ignore-scripts`), with `actionlint` and `zizmor`.

## Contribution

1. Fork `AndyTechnologies/skill-autoloader`.
2. Create a feature branch from `main`.
3. Run `bun run check` and ensure all gates pass.
4. Open a pull request against `main`.

All changes must preserve the hexagonal boundaries (domain and application layers import no infrastructure) and the Pi injection contract (`skill_autoloader` section only). Documentation is in English.

## License

MIT. See `LICENSE`.
