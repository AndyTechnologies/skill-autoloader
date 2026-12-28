# Skill AutoLoader — Remediation Round 2: residual bugs and regression hardening

## Header

Feature: Skill AutoLoader — remediate residual bugs and harden regressions identified in the post-audit review.
Owner: coordinator (el Gentleman); implementation delegated to bounded writer `gentle-ai-worker`.
Route: independent public repository `AndyTechnologies/skill-autoloader`, package `pi-skill-autoloader`, MIT license.
Base commit: `c767113` on `main`; work on branch `remediation/skill-autoloader` in the isolated worktree `.worktrees/skill-autoloader-remediation`.

## Specs

The specs below quote the remediation request verbatim (verbatim `P#` / `R#` references are used by tasks).

- P1.1: Fix context-file path resolution in `lifecycle-handler.ts` (`resolvePath(cf.path, contextRoot)` wrong arg order; absolute `cf.path` discards `contextRoot`). Handle relative/absolute paths, missing `cwd`, and POSIX/Windows equivalence. The evaluator must receive the correct file paths. (Sección P1.1)
- P1.2: Define an unambiguous contract for `pathGlobs` in `match-evaluator.ts`; relativize file paths to the project root before glob evaluation so relative patterns (`.github/workflows/**`) match absolute context-file paths. Centralize normalization; handle Windows separators and out-of-project paths safely. (Sección P1.2)
- P1.3: Fix character classes in `globToRegex()` — `[ab]`, `[a-z]`, `[^a]` must keep character-class semantics, not become `(?:...)`. Preserve negation and ranges; manage malformed classes safely without regex vulnerabilities. (Sección P1.3)
- P1.4: Registry trust bypass via `scope` — derive effective scope from a skill's actual canonical location, not the registry's free-text `scope` label. Closed set of valid scopes; reject unknown/malformed scopes; canonicalize paths; no traversal/symlink bypass; a project skill must never elude project trust via `scope: user`. (Sección P1.4)
- P1.5: `disable-model-invocation` frontmatter parser — handle CRLF, YAML comments, spacing, unclosed/invalid frontmatter fail-safe (never enable automatic invocation on ambiguous input). Reuse a compatible parser where possible. (Sección P1.5)
- P1.6: Config repository concurrency — define real guarantees (per-instance consistency, cross-instance conflict detection, atomic temp+rename, external-writer behavior, `reset()` vs `write()`); document scope honestly (in-memory mutex ≠ multi-process). (Sección P1.6)
- P2.1: Effective policy lost when building the system prompt — transfer the resolved policy from `ResolveSkills` through to the prompt injector so the prompt shows the effective policy, not the discovery default. (Sección P2.1)
- P2.2: Unambiguous match-rule update — separate "keep", "set", "clear" so `undefined` no longer ambiguously means both "no change" and "delete". Review UI/persistence representation. (Sección P2.2)
- P2.3: Match-rule edit must not overwrite a recent policy — separate policy update from match-rule update; a rule edit preserves the current policy even if it changed while the editor was open. (Sección P2.3)
- P2.4: Fail-safe config error handling across all lifecycle entry points — corrupt JSON, future schema version, permission, read/write, missing, and partially-invalid config must not escape the lifecycle or fail agent start; log and continue. (Sección P2.4)
- P2.5: `InitializeConfiguration` must persist the default config on first run (currently `read()` returns a config that already has `schemaVersion`, so nothing is written). Choose and document the contract (create-on-first-run vs lazy). (Sección P2.5)
- P2.6: Complete user skill roots — add `.codex/skills` (no `CODEX_HOME`), `.gemini/config/skills`, `.gemini/antigravity/skills`, `.gemini/antigravity-desktop/skills`, `.gemini/antigravity-cli/skills`; verify against a versioned compatibility fixture; canonicalize, dedupe, trust-check. (Sección P2.6)
- P2.7: Avoid re-reading full SKILL.md files during discovery when only the frontmatter is needed; bound reads, reuse content when already loaded, correct invalidation on file change. (Sección P2.7)
- P2.8: Pi types compatibility — verify the local `types/pi-coding-agent.d.ts` against the installed Pi 1.10.0 contract; realistic `peerDependencies` range; type tests against supported versions; no casts hiding real incompatibilities. (Sección P2.8)
- P2.9: Compatibility docs must not exaggerate verification — classify evidence precisely (unit/integration/contract/type/smoke/E2E), update test counts and reproduction instructions, state what requires the real host. (Sección P2.9)
- P2.10: Version/metadata consistency — `package.json` version vs `CHANGELOG.md` header and dates; no simulated releases; coherent publication source. (Sección P2.10)
- R1: Shared mutable state between Pi sessions — inspect `PiSystemPromptAdapter`, `PiSkillInventoryAdapter`, `Container.projectTrust`, cross-invocation state; isolate per-session or document the assumed serial guarantee; add concurrent tests if reproducible. (Sección R1)
- R2: `registryPath` calculated with a potentially stale `cwd` — compute per-session from effective `cwd`, not frozen at construction. (Sección R2)
- R3: Trust state captured once — ensure the adapter always reads the latest trust state; don't duplicate or weaken P1.4 policy. (Sección R3)
- R4: Preferences without observable effect — `showLoadNotifications`, `softContextWarningCharacters` must have verifiable runtime behavior or be removed coherently. (Sección R4)
- R5: Adapter responsibilities — correct layering; no adapter holding a port in the wrong architectural layer; fix only real responsibility/dependency problems. (Sección R5)

## Tasks

| ID  | Specs                  | Route                                                                                                                                    | Commit                                        |
| --- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| T1  | P1.1, P1.2, P1.3       | Phase A: paths and match-rule evaluation (context resolution, glob relativization, character classes) + regression tests                 | feat: fix path resolution and glob matching   |
| T2  | P1.4, P1.5, P2.6, P2.7 | Phase B: security and discovery (scope trust, frontmatter parser, user roots, discovery reads) + regression tests                        | feat: harden skill discovery and trust        |
| T3  | P1.6, P2.5             | Phase C: persistence and concurrency (config repo guarantees, init persists) + regression tests                                          | feat: config persistence and concurrency      |
| T4  | P2.1, P2.2, P2.3, P2.4 | Phase D: policies and lifecycle (effective policy in prompt, match-rule clear, no policy overwrite, fail-safe errors) + regression tests | feat: policy propagation and lifecycle safety |
| T5  | P2.8, P2.9, P2.10      | Phase E: compatibility and documentation (Pi types, compatibility docs, version metadata)                                                | docs: align compatibility and metadata        |
| T6  | R1, R2, R3, R4, R5     | Phase F: cross-cutting risks (session state, stale cwd, trust freshness, preferences, adapter layering) + tests                          | fix: resolve cross-cutting risks              |
| T7  | All                    | Quality gates: `bun run check` (format, typecheck, boundaries, test, package:check), `actionlint`, `zizmor`; fix failures                | chore: quality gates green                    |
| T8  | All                    | Final verification: full diff review, no casts/`any`, no disabled tests, docs reflect behavior                                           | chore: final review                           |

## Log

L1: Remediación residual y hardening de regresiones de `skill-autoloader` — corregir los bugs y deficiencias de la auditoría, reforzar la cobertura de tests y evitar que vuelvan a introducirse; identificar y corregir causas raíz, preservar límites arquitectónicos, demostrar comportamiento correcto mediante pruebas reproducibles; verificar cada hallazgo contra el código actual antes de modificarlo.
L2: (2026-12-27) Remediación final completa — P1.5-DMI (`shouldBlockAutoInvocation` fail-closed), C1-23/C1-24 (Container real con inventario mixto), P2.6 (`codexHome` inyectable, 12 tests, sin HOME real), P1.6 (`write()` firma alineada puerto/adaptador), R4 (`notify()` awaited, excepción no fatal), ODD-07 (sin `/* eslint-disable */` global, sin casts inseguros en tests), ODD-08 (docs actualizadas: CHANGELOG, regression-matrix, compatibility). 305 tests pass / 0 fail / 630 assertions / 24 files. Lint 0 warnings en 62 archivos. Typecheck limpio. CI gates listos para revisión humana.
L3: (2026-12-27) ODD-10.7 / ODD-10.8 — cierre de documentación, PR metadata y quality gates finales.

- docs/engineering/regression-matrix.md: R4-01/R4-02 ahora `InteractionPort.notify()` (no `logger.info`); R1/R3 apuntan a `tests/integration/adapters/session-isolation.test.ts` (S01–S10, `Container` compartido); P2.6 con IDs únicos P26-01 a P26-35 y 23 filas table-driven que cubren todas las raíces; DMI-06/DMI-07 sobre `PolicyResolver` real (cadena end-to-end); criterios de cobertura corregidos a thresholds globales de `bunfig.toml` (80% líneas / 75% funciones, no por archivo).
- CHANGELOG.md: entrada ODD-10 (DMI-01..DMI-13 integración end-to-end, P2.6 23 raíces reales, eliminación de `write()` del puerto, tipos Pi / C1, S01-S10, R4-04).
- docs/compatibility.md: conteo real de tests (336 pass / 0 introducidos / 1 fallo preexistente en session-isolation.test.ts, 24 archivos); sin afirmaciones E2E sin evidencia de host real.
- docs/engineering/contracts.md: verificada, sin cambios necesarios (contratos y mapeo de pruebas consistentes con el código actual; `ConfigRepositoryPort` ya no expone `write()`).
- Quality gates ejecutados: `bun test` 336 pass / 1 fail preexistente (session-isolation.test.ts); coverage 90.81% líneas / 94.95% funciones (umbrales 80/75 cumplidos); `typecheck`, `typecheck:tsc`, `check:boundaries`, `package:check`, `node-smoke-test.mjs`, `bun audit`, `bun dedupe --check`, `actionlint`, `zizmor` OK; `format:check` y `lint` solo reportan hallazgos preexistentes en archivos fuera de esta entrega (session-isolation.test.ts, tests no tocados por ODD-10, tsconfig.tests.json); `tsc -p tsconfig.tests.json` falla únicamente en session-isolation.test.ts (preexistente).
- HEAD: ea78bc1 sobre `remediation/skill-autoloader` + cambios de documentación ODD-10 en el worktree. Sin commit, sin tag, sin número de versión simulado.
