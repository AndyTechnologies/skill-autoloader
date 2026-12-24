# Architecture

Skill AutoLoader follows a **hexagonal (ports-and-adapters)** architecture. The domain and application layers know nothing about Pi, Gentle Shell, the filesystem, Bun, Node.js, or any UI implementation. Infrastructure concerns live exclusively in adapters, and `bootstrap/container.ts` is the explicit composition root.

## Layer map

```
src/
├── domain/             # Pure domain: no imports of any infrastructure
│   ├── entities/       # Skill
│   ├── value-objects/  # ActivationPolicy, MatchRule, SkillId, AutoLoaderConfig
│   ├── services/       # PolicyResolver (domain service)
│   └── errors/         # Typed domain errors
├── application/        # Use cases + ports; knows no concrete implementations
│   ├── use-cases/      # DiscoverSkills, ResolveSkills, LoadSkills,
│   │                   # ManageSkillPolicy, InitializeConfiguration,
│   │                   # GetDiagnostics, UpdateConfiguration
│   ├── services/       # MatchEvaluator (deterministic, no LLM)
│   └── ports/          # SkillCatalogPort, ConfigRepositoryPort,
│   │                   # SkillContentPort, PromptInjectorPort,
│   │                   # InteractionPort, LoggerPort
├── adapters/           # Infrastructure implementations behind the ports
│   ├── inbound/pi/             # PiExtensionAdapter, PiUiAdapter,
│   │                           # PiSystemPromptAdapter, LifecycleHandler,
│   │                           # CommandHandler
│   ├── outbound/filesystem/    # FilesystemConfigRepository,
│   │                           # FilesystemSkillContentReader
│   └── outbound/gentle-shell/  # GentleShellRegistryAdapter
└── bootstrap/          # container.ts — explicit composition root
```

### Domain

Entities and value objects only. `Skill` is the core entity (`name:scope:source` identity, origin, base dir, SKILL.md path). Value objects: `ActivationPolicy` (`always`/`match`/`optional`/`disabled`), `MatchRule` (`mode` `any`/`all`, `promptTerms`, `extensions`, `pathGlobs`), `SkillId`, `AutoLoaderConfig`. `PolicyResolver` applies the configured-over-default precedence and the `disable-model-invocation` guard. Errors are typed classes with stable codes (`skill_not_found`, `corrupt_configuration`, `configuration_version`, `skill_path_traversal`, ...). The domain imports nothing.

### Application

Use cases orchestrate domain services through ports. `MatchEvaluator` performs deterministic match-rule evaluation (case-insensitive terms, file-extension endings, glob paths; empty rule never matches; no LLM classifier). Ports define the contracts adapters implement:

| Port                   | Responsibility                                                 |
| ---------------------- | -------------------------------------------------------------- |
| `SkillCatalogPort`     | Discover skills from Pi inventory and/or Gentle Shell registry |
| `ConfigRepositoryPort` | Read/write/reset `<agent-dir>/skill-autoloader.json`           |
| `SkillContentPort`     | Read a skill's SKILL.md (frontmatter stripped only)            |
| `PromptInjectorPort`   | Inject skill instructions into the system prompt               |
| `InteractionPort`      | `select`, `confirm`, `input`, `editor`, `notify`               |
| `LoggerPort`           | `debug`, `info`, `warn`, `error`                               |

No use case imports a concrete adapter.

### Adapters

- **Pi Skill Inventory Adapter** (outbound/pi): reads `event.systemPromptOptions.skills`, authoritative discovery source.
- **Gentle Shell Registry Adapter** (outbound/gentle-shell): parses `.atl/skill-registry.md`, complementary; validates absolute paths, regular files, symlink targets, allowed skill roots, project trust.
- **Filesystem Config Repository** (outbound/filesystem): strict validation, future-version detection, atomic write (temp + rename), permissions `0600`, optimistic concurrency control, corrupt-JSON recovery without destroying the original.
- **Filesystem Skill Content Reader** (outbound/filesystem): validates regular file, strips only leading YAML frontmatter, reports read errors without declaring the skill loaded.
- **Pi Extension Adapter** (inbound/pi): registers `session_start`, `before_agent_start`, `/skill-autoloader`; no business logic.
- **Pi UI Adapter** (inbound/pi): wraps `ctx.ui` primitives (`select`/`confirm`/`input`/`editor`/`notify`); every call inside try/catch, cancelled on error; no `ctx.ui.custom()`.
- **Pi System Prompt Adapter** (inbound/pi): sets/removes only `event.systemPromptOptions.sections.skill_autoloader`; never touches `systemPrompt`, `forceSystemPrompt` or `appendSystemPrompt`.

### Composition root

`bootstrap/container.ts` builds the graph explicitly with constructor injection:

```
Pi Extension Adapter
  -> Application Use Cases
      -> Domain Services (PolicyResolver, MatchEvaluator)
          -> Ports
              -> Adapters (Pi inventory, Gentle Shell registry,
                           filesystem repository/content reader,
                           Pi UI, Pi prompt injector)
```

`Container.build()` registers `session_start`, `before_agent_start` and the `skill-autoloader` command. `session_shutdown` is intentionally **not** registered: the composition holds no watchers, servers, processes or timers, so there are no resources to close. It loads in plain Pi without Gentle Shell.

## Runtime Independence

**Bun is a development toolchain, not a production runtime dependency.**

Bun 1.5.0 is used for development, testing, formatting, linting, type checking,
packaging, and CI. The extension's production code (`src/`) imports no Bun
APIs (`Bun.*`, `bun:*`, `import.meta.bun`, `Bun.file()`, `Bun.write()`,
`Bun.Glob`, `Bun.Archive`, `Bun.diff`, etc.) and uses only Node.js-standard
APIs (`node:fs`, `node:path`, …). The runtime of production is Node.js 22.19+
(`engines.node >= 22.19.0`).

This is enforced by `scripts/node-smoke-test.mjs`, which scans every file under
`src/` (via comment/string-stripped source scan to avoid false positives in
comments or strings) and fails on any Bun dependency. Bun tooling never runs in
the production extension path.

## Execution flow

### `session_start`

1. Capture project trust from `ctx.isProjectTrusted()` (shared with the Gentle Shell registry adapter).
2. Run `InitializeConfiguration` — creates the default config on first run; never overwrites an existing config.
3. If onboarding is pending and the host is interactive, offer the three onboarding options (Configure skills / Use recommended defaults / Configure later). Cancelling writes nothing.

### `before_agent_start`

1. Feed the current event's Pi inventory into `PiSkillInventoryAdapter.setPiSkills()`.
2. Bind the event's `systemPromptOptions.sections` to `PiSystemPromptAdapter`.
3. `DiscoverSkills` → composite catalog (Pi inventory first, Gentle Shell registry complement, deduplicated by identity and canonical path).
4. `ResolveSkills` → configured policy wins over default; `disable-model-invocation` guard applied.
5. `MatchEvaluator` → `match` policy skills selected only when the rule matches the request context (prompt, referenced files, context file paths).
6. `LoadSkills` → read each selected `SKILL.md` (frontmatter stripped only); skipped on read error, never declared loaded.
7. `PromptInjector.inject` → write `sections.skill_autoloader` with origin, activation reason, base dir, path and content size for each loaded skill; remove the section when nothing is selected.

### `/skill-autoloader` command

Parsed by `CommandHandler` into `setup` / `list` / `status` / `reset` / `diagnostics` (no args defaults to `list`). `setup` re-opens onboarding and the 7-option management menu; `list`/`status`/`diagnostics` notify through `ctx.ui`; `reset` deletes the config file. Unknown subcommands produce an error notification.

## Pi contracts (S4)

- Import `getAgentDir`, `ExtensionAPI`, `ExtensionContext` from `@earendil-works/pi-coding-agent`.
- Read `event.systemPromptOptions.skills` as the first (authoritative) source.
- Inject **only** via `event.systemPromptOptions.sections.skill_autoloader = instructions`.
- Never replace `systemPrompt`, `forceSystemPrompt` or `appendSystemPrompt`.
- Remove only the `skill_autoloader` section when no skills are selected.
- The section identifies loaded skills: origin, activation reason, base dir.
- Register `before_agent_start`.

## Trust and path controls (S5/S14)

- Skill roots allowlist: Gentle Shell project roots (`skills`, `.opencode/skills`, `.claude/skills`, …) plus user roots from `userSkillDirs()` (`~/.agents/skills`, `~/.config/opencode/skills`, `~/.claude/skills`).
- Project-scoped registry skills require `ctx.isProjectTrusted()`.
- Paths validated as absolute, regular files; symlink targets resolved via `realpath` before the roots check, so symlinks cannot escape the allowlist.
- No arbitrary file or secret reading: only the registry file and configured `SKILL.md` files are read.
- The registry file is never written or modified; a missing registry falls back to Pi inventory only.
