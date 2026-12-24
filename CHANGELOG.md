# Changelog

All notable changes to Skill AutoLoader are documented in this file.

## [Unreleased]

### Toolchain modernization (Bun 1.5.0)

- Pinned Bun 1.5.0 in `.bun-version` and all GitHub Actions workflows (was 1.4.5).
- Added `bunfig.toml` with formatter (`[fmt]`), type-aware linter (`[lint]`), coverage (`[test]`), coverage thresholds (80% lines / 75% functions per file), and minimum release age (`[install] minimumReleaseAge = 259200`).
- Replaced Prettier 3 with Bun formatter (`bun fmt` / `bun fmt --check`) after compatibility validation.
- Replaced `tsc` with Bun Checker as primary typecheck (`bun check --no-script`); `typecheck:tsc` kept as reference; TypeScript retained for editor support.
- Added Bun linter (`bun lint --no-script --type-aware`); local, justified rule exceptions documented in `bunfig.toml`.
- Added test scripts: `test:coverage`, `test:changed`, `test:parallel`; `test` and `test:watch` preserved.
- Added quality-gate script `check:parallel` (`bun run --parallel` for read-only checks); sequential `check` preserved.
- Added security scripts: `security:audit` (`bun audit`), `deps:dedupe:check` (`bun dedupe --check`), `deps:license:inventory` (`bun pm licenses --json`).
- Added explicit `files` allowlist in `package.json` (`README.md`, `LICENSE`, `src/**`) and `scripts/package-check.mjs` to verify pack contents.
- Extended `scripts/node-smoke-test.mjs` to scan all of `src/` for forbidden Bun dependencies (AST-equivalent comment/string-stripped scan).
- Reviewed `trustedDependencies`: no indiscriminate authorization (`protobufjs` transitive `postinstall` not authorized — no evidence of necessity).
- Updated GitHub Actions: Bun 1.5.0, new lint/typecheck/coverage/security-packaging jobs; SHA pinning, least privilege, `persist-credentials: false`, concurrency, `actionlint`, `zizmor`, and the 3-OS matrix preserved.
- Updated `README.md`; added `docs/development-toolchain.md`; updated `docs/compatibility.md` (Bun is dev-only); added Runtime Independence rule to `docs/architecture.md`.

### Remediation P1.1–P2.10, R1–R5

- **P1.1**: Context file path resolution fixed — `path.resolve(cf.path, contextRoot)` argument order corrected; absolute paths preserved as-is, relative paths resolved against `cwd`, missing `cwd` falls back to process cwd.
- **P1.2**: `pathGlobs` relativization against `projectRoot` — `MatchEvaluator.matchGlobs()` now relativizes absolute context-file paths against the project root before glob evaluation. `projectRoot` propagated end-to-end from `before_agent_start` through `MatchContext`. Multiplatform: `PathOps` class uses `path.posix`/`path.win32` per path; backslashes normalized to `/` for glob engine.
- **P1.3**: Character classes in glob patterns fixed — `[ab]`, `[a-z]`, `[^a]` emit real `[...]` classes preserving negation and ranges; malformed classes (unclosed, invalid range) safely return no match via try/catch.
- **P1.4**: Registry trust bypass via `scope` fixed — `projectRoots` and `userRoots` separated; effective scope derived from canonical location (not registry free-text label); unknown/malformed scopes rejected; project-scoped skills rejected in untrusted projects regardless of `scope: user`; symlink targets validated against canonical roots.
- **P1.5**: `disable-model-invocation` frontmatter parser fixed — handles LF/CRLF delimiters, inline YAML comments, spacing, case-insensitive booleans (`true`/`false`), missing property (`absent`), unclosed frontmatter (`invalid`), unreadable files (`invalid`). Result discriminated: `enabled`/`disabled`/`absent`/`invalid`. Fail-safe: invalid/ambiguous input never enables automatic invocation.
- **P1.6**: Config repository concurrency fixed — per-process mutex (FIFO promise queue keyed by config path) serializes `write()`/`reset()` across instances; `write(expectedRaw)` rejects stale-snapshot writes with `ConcurrentConfigurationError`; atomic temp+rename preserved; multi-process safety honestly documented as not provided.
- **P2.1**: Effective policy propagated to system prompt — `ResolveSkills` resolved policy carried through `LoadSkills` → `PromptInjectorPort.inject(sections, skills)` → `PiSystemPromptAdapter.buildInstructions` displays `effectivePolicy` instead of discovery default `skill.policy`.
- **P2.2**: Match rule delete enabled — `ManageSkillPolicy.updateMatchRule()` added; `clearMatchRule: true` explicitly deletes; `null` editor input triggers delete confirmation; undefined no longer ambiguously means both "no change" and "delete".
- **P2.3**: Match rule edit no longer overwrites recent policy — `updateMatchRule()` preserves existing `policy` and only touches `matchRule`; policy read fresh inside lock.
- **P2.4**: Fail-safe config error handling — `try/catch` in `handleSessionStart`, `maybeOnboard`, `runOnboarding`; corrupt/future-version/permission errors logged and lifecycle continues.
- **P2.5**: `InitializeConfiguration` fixed — `config.initializeIfMissing(defaultConfig)` atomic check-then-write; no heuristic content-based detection; existing config with all-default values never overwritten.
- **P2.6**: User skill roots completed — added `.gemini/config/skills`, `.gemini/antigravity/skills`, `.gemini/antigravity-desktop/skills`, `.gemini/antigravity-cli/skills`, `.codex/skills` (fallback when `CODEX_HOME` unset); deduplication; canonicalization; trust checks.
- **P2.7**: Bounded frontmatter read — `readDisableModelInvocation` reads only first 64 KiB via file handle; invalid/unclosed/invalid YAML returns `invalid` kind (fail-safe).
- **R1/R3**: Shared mutable state eliminated — `PiSystemPromptAdapter.sections`, `PiSkillInventoryAdapter.piSkills`, `Container.projectTrust` box removed; `sections`/`piSkills` passed per-invocation; `projectTrust` read from `ctx.isProjectTrusted()` per event.
- **R2**: Stale `cwd` fixed — `registryPath` computed per `discover()` call from effective `cwd`, not frozen at construction.
- **R4**: Preferences verified — `showLoadNotifications`, `softContextWarningCharacters` validated in schema and enforced in config validation.
- **P2.8**: Pi types verified against installed Pi 1.10.0 API — `types/pi-coding-agent.d.ts` faithful to real contract; `peerDependencies >=1.10.0`; `bun.lock` synchronized via `bun install`.
- **P2.9**: Compatibility docs accuracy — test counts updated to real values (174 tests across 21 files); no host claimed as E2E-verified; contract vs E2E distinction documented.
- **P2.10**: Version metadata aligned — `package.json` version `0.1.1` consistent with `CHANGELOG.md` header; no arbitrary version bumps.
- **T8**: CI Bun version corrected — `.github/workflows/ci.yml` `bun-version: 1.4.5` → `1.5.0` across ubuntu/macos/windows runners.

### Testing

- 174 tests across 21 files (0 failures) via `bun test` — up from 153, including new regression tests for every confirmed defect.
- Typecheck, format, boundaries, package:check all pass.

[v0.1.1] — 2025-12-20

- **P1.1**: Pass real Pi context (`contextFiles`, `skills`, `cwd`) from `before_agent_start` to the match-rule evaluator; expanded `NormalizedBuildSystemPromptOptions` type declaration to match Pi 1.10.0 contract; `extractPrompt` uses `event.prompt` (user) / `event.message.content` (custom), never system prompt as user-prompt fallback.
- **P1.2**: Centralized `validateMatchRule` in `domain/value-objects/match-rule.ts` — rejects missing/invalid `mode`, missing/non-string arrays, empty/whitespace-only strings, and all-empty rules; `config-repository.adapter.ts` and `lifecycle-handler.ts` use the centralized validator; no malformed rule reaches `MatchEvaluator`.
- **P1.3**: `globToRegex` now supports `*` → `[^/]*`, `**` → `.*`, `?` → `[^/]`, character classes `[...]` / `[^...]` / `[a-z]`; invalid patterns never generate invalid regexes (try/catch).
- **P1.4**: `readDisableModelInvocation` reads `disable-model-invocation` (hyphens, Pi standard) instead of `disableModelInvocation`; fixture `manual-only/SKILL.md` updated.
- **P1.5**: Documented AutoLoader's relationship with Pi's native skill inventory: injection only into `sections.skill_autoloader`, no modification of `skills[]`, no duplicate injection, `disabled` ≠ hidden from native inventory.
- **P1.6**: `SkillConfig` includes `disableModelInvocation?: boolean`; `ManageSkillPolicy.execute` reads existing config, modifies only corresponding fields, preserves everything else; explicit `undefined` deletes match rule.
- **P1.7**: Match rule editor prefill uses persisted `skills[key]?.matchRule` (not discovery object); current policy preserved on save; centralized validation before persist; cancel = no changes.
- **P1.8**: Menu operations read current config (`this.config.read()`) just before writing; bulk case changes only `defaultPolicy` preserving individual skills; onboarding `configure`/`defaults` read fresh config before writing onboarding status; cancel = not completed.
- **P1.10**: Registry `cwd` is no longer frozen at `process.cwd()`; threaded through `discover(cwd?)` from session context (`ctx.cwd`); two sessions with different `cwd` don't share registry.
- **P2.1**: Skill selector labels include scope/source when names collide; selection recovers object by identity (`Skill` value), not by name lookup.
- **P2.2**: Code fence size adapts to content (4+ backticks when content contains triple backticks) so nested code blocks never terminate the section prematurely.
- **P2.4**: Consistent fail-safe handling across `session_start`, `before_agent_start` and commands: corrupt JSON / future version / permission errors do not overwrite config, original file preserved, errors logged and agent start continues.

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
