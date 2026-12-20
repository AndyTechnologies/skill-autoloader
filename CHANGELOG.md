# Changelog

All notable changes to Skill AutoLoader are documented in this file.

## [v0.1.0] — 2025-12-20

Initial public release of `pi-skill-autoloader` (MIT). Deterministic agent skill loading and policy management for Pi, Gentle Shell and Gentle Shell GPUI.

### Features

- Four activation policies: `always`, `match`, `optional`, `disabled`, with configured-policy-over-default precedence.
- `MatchRule` configuration (`mode: any|all`, `promptTerms`, `extensions`, `pathGlobs`): case-insensitive, deterministic matching, empty rule never matches, no LLM classifier.
- `disable-model-invocation` constraint: automatic `always`/`match` defaults are suppressed to `disabled`; explicit automatic policies are kept and flagged.
- Discovery from the Pi Skill Inventory (authoritative) and Gentle Shell `.atl/skill-registry.md` (complementary), deduplicated by `name:scope:source` identity and canonical path.
- Project-scoped registry skills only in trusted projects; path, regular-file and symlink-target validation against an allowed skill-roots list.
- Config at `<agent-dir>/skill-autoloader.json` via `getAgentDir()`: `schemaVersion: 1` with future-version detection, strict validation, atomic write (temp + rename, `0600`), optimistic concurrency control, corrupt-JSON recovery without destroying the original.
- `SKILL.md` loading: YAML frontmatter stripped only, full content preserved, never summarized, never declared loaded on read failure.
- Injection exclusively into `event.systemPromptOptions.sections.skill_autoloader` (never `systemPrompt`, `forceSystemPrompt` or `appendSystemPrompt`); section removed when no skills are selected.
- `/skill-autoloader` command: `setup`, `list`, `status`, `reset`, `diagnostics`; 7-option management menu; individual skill management; match rule editor via `ctx.ui.editor()`; bulk default policy; safe cancel.
- Onboarding once when no config: Configure skills / Use recommended defaults / Configure later; re-open via `/skill-autoloader setup`; skipped in non-interactive hosts.
- UI only through `ctx.ui.select/confirm/input/editor/notify`; no `ctx.ui.custom()`, no TUI-only components, no direct terminal input.
- Hexagonal architecture: domain/application layers import no infrastructure; `bootstrap/container.ts` composition root; no watchers, servers, processes or timers.
- Pi TUI, gentle-shell TUI and gentle-shell-gpui RPC compatibility, verified via tests.
- Node.js smoke test and Bun test suite (`bun test`, 89 tests).

### Limitations (MVP)

- Global per-profile policy only: no per-project overrides.
- RDD native review blocked by a degraded provider: documented limitation, not implemented.

### Testing

- `bun test` primary (89 tests across 17 files).
- Node.js smoke test (`node scripts/node-smoke-test.mjs`).
- CI on Ubuntu, macOS, Windows: `bun ci`, `format:check`, `typecheck`, `check:boundaries`, `test`, `package:check`, `actionlint`, `zizmor`.
