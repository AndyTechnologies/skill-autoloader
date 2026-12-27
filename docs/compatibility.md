# Compatibility

Skill AutoLoader is a single Pi extension that runs under Pi TUI, Gentle Shell TUI and Gentle Shell GPUI (RPC). The same extension code is used everywhere; there are no GPUI-specific UI components.

## Test classification

The test suite contains the following categories:

### Unit tests (`tests/unit/`)

- Pure logic tests with no Pi runtime dependency
- Cover domain entities, value objects, and application services
- 14 files (~181 test cases)

### Integration tests (`tests/integration/`)

- Test adapters, repositories, and the dependency injection container
- Run against isolated profiles/mocks, no live host required
- 7 files (~115 test cases)

### Contract tests (`tests/compatibility/`)

- Test the extension contract against simulated/specified interfaces
- **Do NOT describe as E2E-verified**: these test contracts, not live hosts
- 3 files (~16 test cases)

### Type-level compatibility checks

- Type declaration verification against installed Pi API (`types/pi-coding-agent.d.ts`)
- Run via `bun run typecheck`

### Smoke test

- Node.js smoke test (`scripts/node-smoke-test.mjs`)
- Verifies basic startup and config loading

### Real E2E tests

- Tests that run against actual Pi TUI, gentle-shell TUI, or gentle-shell-gpui RPC hosts
- Not currently present in the repository; would require live host environments
- Would test actual UI interactions, not simulated interfaces

Total: 337 tests across 24 files via `bun test`: **336 pass**, **0 failures introducidos**, 1 fallo preexistente (error de parseo en `tests/integration/adapters/session-isolation.test.ts`, presente en el commit base, ajeno a este cambio). Ningún test nuevo falla.

## Compatibility matrix

| Host              | Integration         | Evidence          |
| ----------------- | ------------------- | ----------------- |
| Pi TUI            | Native extension UI | Contract-verified |
| gentle-shell TUI  | Native extension UI | Contract-verified |
| gentle-shell-gpui | Pi RPC extension UI | Contract-verified |

Only verified where tested via contract tests. No host is claimed as E2E-verified, as the tests exercise simulated interfaces, not live hosts.

## Verified claims

- **Contract/adapter/format tests** run via `bun test`: 336 pass across 24 files; the only failure is the preexisting parse error in `session-isolation.test.ts` (0 failures related to contracts or introduced by this change).
- **Type compatibility** verified against Pi 1.10.0 installed API (`types/pi-coding-agent.d.ts`).
- **No host is E2E-verified**: the `tests/compatibility/` suite exercises mock/simulated interfaces. Real E2E verification would require running against live Pi TUI, gentle-shell TUI, or gentle-shell-gpui RPC hosts.
- Pi TUI and gentle-shell TUI contract tests confirm the extension UI primitives (`ctx.ui.select`, `confirm`, `input`, `editor`, `notify`) work correctly within their contract boundaries.
- gentle-shell-gpui RPC contract test confirms `ctx.ui` primitives map to host dialogs when `GENTLE_SHELL_INTERACTIVE_HOST=1` is set.
- **No E2E contra hosts reales**: no hay tests que ejecuten contra Pi TUI, gentle-shell TUI o gentle-shell-gpui reales, y no hay afirmaciones de comportamiento verificado en host sin evidencia de test real. Toda la compatibilidad declarada es evidencia de contrato (simulado), no E2E.

## Relationship with Pi's native skill inventory

Pi maintains a native skill inventory in `systemPromptOptions.skills` (typed `Skill[]` with `disableModelInvocation: boolean`). Pi's `formatSkillsForPrompt` excludes skills with `disableModelInvocation: true` from the native system prompt.

AutoLoader's interaction with this native inventory:

- **AutoLoader injects only into `sections.skill_autoloader`** — never into `skills[]`, never into other sections, never into `systemPrompt` or `forceSystemPrompt`.
- **AutoLoader does not read, filter, or modify `systemPromptOptions.skills`**. Third-party skills and their `disableModelInvocation` flag are managed entirely by Pi.
- **`disabled` in AutoLoader** means the skill is not auto-loaded through AutoLoader. It does not remove the skill from Pi's native inventory or affect Pi's handling of `disableModelInvocation`.
- **No duplicate injection.** AutoLoader does not re-inject a skill that is already present in Pi's native inventory unless the user explicitly configures it through AutoLoader. Each skill's instructions appear at most once in the system prompt.

## Bun as development toolchain only

Bun 1.5.0 is used for development and verification (testing, formatting,
linting, type checking, packaging, CI). **The extension does not need Bun to
run**: production code uses only Node.js-compatible APIs (`node:fs`,
`node:path`, etc.), imports no `bun:*` or `Bun.*` APIs, and the runtime is
Node.js 22.19+ (`engines.node`). The Node.js smoke test
(`scripts/node-smoke-test.mjs`) scans all of `src/` and enforces this
separation. Integrations are validated through their contracts and tests
(see compatibility matrix above).

## Known limitation

**RDD native review is blocked by a degraded provider.** This is a documented limitation of the MVP, not an implemented feature. It does not affect the compatibility matrix above.

## Host requirements

- Pi extension contract: `getAgentDir`, `ExtensionAPI`, `ExtensionContext` from `@earendil-works/pi-coding-agent`; injection exclusively through `event.systemPromptOptions.sections.skill_autoloader`.
- Interactive onboarding and setup require an interactive host: `tui`, or `rpc` with `GENTLE_SHELL_INTERACTIVE_HOST=1`. Non-interactive hosts (`print`, `json`, RPC without the interactive flag) skip onboarding and open no dialogs.
- Config location is resolved via `getAgentDir()` at runtime, so the extension works under `~/.pi/agent`, `~/.gentle-shell/agent`, or a custom `PI_CODING_AGENT_DIR`.
