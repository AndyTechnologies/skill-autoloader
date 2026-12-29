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
- **P1.5**: `disable-model-invocation` frontmatter parser hardened — invalid values (`1`, `0`, `null`, `"true"`, empty, etc.), duplicate keys in any order, unclosed frontmatter, and read errors all return `invalid` (never `absent` or `enabled`). BOM handling added. Inline `#` comments inside quoted values preserved. 28 regression tests (F01–F28).
- **P1.5-DMI / DMI-01..DMI-13**: `shouldBlockAutoInvocation()` fail-closed policy — both `enabled` and `invalid` block auto-invocation; no ambiguous value silently enables auto-activation. Validated end-to-end through the real chain `readDisableModelInvocation` → `GentleShellRegistryAdapter` → composite catalog → `ResolveSkills` → `PolicyResolver` (individual explicit policies still win: DMI-09, DMI-10; unreadable SKILL.md → `disabled`: DMI-13). 13 regression tests (DMI-01 to DMI-13).
- **P1.2**: Windows cross-volume (`C:` vs `D:`) and cross-UNC (`\\server1` vs `\\server2`) path escapes blocked — `matchGlobs()` rejects paths on different volumes/servers before relativization, even with glob `**`. Mixed Windows/POSIX root/path pairs rejected. 11 regression tests (P12-03 to P12-19).
- **P1.6**: `ConfigRepositoryPort.write()` eliminado; el contrato es `read()`, `reset()`, `update()` (read-modify-write atómico con lock por ruta) e `initializeIfMissing()`. Per-process FIFO lock serializa todas las mutaciones por ruta de configuración.
- **P2.3**: `SkillConfig.policy` made optional (`policy?`) — `updateMatchRule()` no longer materializes `defaultPolicy` as an individual override when no individual policy exists. `ResolveSkills` applies `defaultPolicy` dynamically. Individual policies preserved on MatchRule edits. 4 regression tests.
- **R1/R3**: Shared mutable state fully eliminated — `PiSystemPromptAdapter.sections`/`bindSections()`, `PiSkillInventoryAdapter.piSkills`/`setPiSkills()`, `Container.projectTrust` box removed. `sections`, `piSkills`, and `projectTrust` passed per-invocation through port/adapter contracts. 3 session isolation tests (S01, S02, S03).
- **R4**: `showLoadNotifications` preference now has runtime effect — `LoadSkills` notifies via `InteractionPort.notify()` when skills are loaded and the preference is enabled. `notify()` failures are non-fatal (skills continue loading). `softContextWarningCharacters` validated but runtime effect deferred (requires context-window info). 4 regression tests (R4-01 to R4-04).
- **P2.1**: `effectivePolicy` propagation verified in injected prompt output — each skill's resolved policy appears in `skill_autoloader` section, overriding `skill.policy`. 2 regression tests.
- **P2.6**: `userSkillDirs({ home, codexHome })` — both `home` and `codexHome` injected explicitly; defaults use `homedir()` and `process.env.CODEX_HOME`. No duplicates. Project root discovery works. Real filesystem discovery verified across all user roots via 23 table-driven rows (`.gemini/skills`, `.gemini/config/skills`, `.gemini/antigravity/*/skills`, `.codex/skills` fallback, `CODEX_HOME/skills` override, and 16 more). 35 regression tests (P26-01 to P26-35, unique IDs). No test touches the real user HOME.

- **C1**: `isPiInventorySkill` type guard added in `src/application/ports/skill-catalog.port.ts` to validate Pi inventory entries at the boundary before they enter the application layer. Replaced unsafe `as readonly PiInventorySkill[]` cast in `src/bootstrap/container.ts`. Typecheck passes.

### ODD-10 — documentación, PR metadata y gates finales

- **reglas de regresión (regression-matrix.md)**: R4-01/R4-02 ahora describen el contrato real `InteractionPort.notify()` (no `logger.info`); R1/R3 apuntan al test real del contenedor compartido `S01–S10` en `tests/integration/adapters/session-isolation.test.ts`; `P2.6` tiene IDs únicos `P26-01` a `P26-35` (23 filas table-driven, todas las raíces cubiertas); DMI-06/DMI-07 describen pruebas de `PolicyResolver` real (cadena end-to-end), no de un helper; criterios de cobertura corregidos a thresholds globales de `bunfig.toml` (80% líneas, 75% funciones, no por archivo).
- **P1.6**: `ConfigRepositoryPort.write()` eliminado del puerto; el contrato es `read()`, `reset()`, `update()` (read-modify-write atómico con lock por ruta) e `initializeIfMissing()`. El método `write()` público fue eliminado también del adaptador `FilesystemConfigRepository`; todos los consumidores (tests y `gentle-shell-registry.test.ts`) migran a `update()`.
- **S01–S10**: aislamiento de sesiones probado contra un `Container` compartido con invocaciones concurrentes.
- **R4-04**: `notify()` que rechaza no detiene la carga; las skills siguen cargándose e inyectándose con contenido real de SKILL.md.
- **Tipos Pi (P2.8)**: `types/pi-coding-agent.d.ts` verificado contra el contrato instalado de Pi 1.10.0; `isPiInventorySkill()` valida el inventario en la frontera (C1-01 a C1-24c); no hay casts que oculten incompatibilidades.

### ODD-12 — cierre de CI, type safety e integridad hexagonal

- **CompositeSkillCatalog**: movido de `src/application/services/` a `src/adapters/outbound/composite-skill-catalog.adapter.ts`, implementando `SkillCatalogPort`. Ya no importa adaptadores concretos desde la capa de aplicación, respetando la dirección de dependencias hexagonal. El `Container` y los tests DMI importan desde la nueva ubicación.
- **check-boundaries**: reescrito para resolver imports relativos (no solo cadenas literales) y detectar referencias a `src/adapters` y `src/bootstrap` desde `application`, plus `node:fs`/`bun`/`@earendil-works/pi-coding-agent` desde `domain`. Detecta tanto violaciones de package como de ruta relativa.
- **Typecheck de tests**: `typecheck:tests` incluye `tests/**/*.ts` (unit, integration, compatibility) y pasa con 0 errores. Añadido como paso explícito en el script `check` y preparado para el workflow CI en los 3 sistemas operativos.

- **ODD-12.1.1**: R4-04 y R4-05 reescritas con fixtures portables (`mkdtemp` + `SKILL.md` real); eliminado ruta personal fija en `lifecycle-handler.test.ts`.
- **ODD-12.1.3**: `check-boundaries.ts` reescrito con detección de imports type, reexportaciones, import dinámicos y `require()`; comentarios y strings excluidos; detecta imports relativos hacia `src/adapters`/`src/bootstrap` desde `application`, y `node:fs`/`bun`/`@earendil-works/pi-coding-agent` desde `domain`.
- **ODD-12.1.4**: S01-S10 con barreras de concurrencia (sin temporizadores); añadidas S11 y S12 con intercalación interna en `readSkill()` usando `BlockingSkillContentReader`.
- **ODD-12.1.5**: `resolveCanonicalPath` de `CompositeSkillCatalog` ahora obligatorio con fallback seguro (ruta cruda si el resolutor falla).

### Testing

- 332 tests across 24 files (0 failures) via `bun test` — up from 174 baseline.
- Typecheck (`bun check`), `typecheck:tsc`, `typecheck:tests`, format, boundaries, package:check all pass.
- `bun lint` passes with zero warnings on 89 files.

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
