# Compatibility

Skill AutoLoader is a single Pi extension that runs under Pi TUI, Gentle Shell TUI and Gentle Shell GPUI (RPC). The same extension code is used everywhere; there are no GPUI-specific UI components.

## Compatibility matrix

| Host              | Integration         | Status             |
| ----------------- | ------------------- | ------------------ |
| Pi TUI            | Native extension UI | Verified via tests |
| gentle-shell TUI  | Native extension UI | Verified via tests |
| gentle-shell-gpui | Pi RPC extension UI | Verified via tests |

Only verified where tested. The test suite covers:

- **Pi TUI** — `tests/compatibility/pi/extension-contract.test.ts`: registers `session_start`, `before_agent_start` and the `skill-autoloader` command; injects only `skill_autoloader` from the event inventory without touching other sections; dispatches every subcommand and diagnoses unknown ones; offers onboarding via `ctx.ui.select` and saves nothing when cancelled; opens no dialogs in non-interactive hosts (`print`).
- **gentle-shell TUI** — `tests/compatibility/gentle-shell/registry-compat.test.ts`: parses the `.atl/skill-registry.md` table format, maps entries to Gentle Shell skills, works inside an isolated profile without touching user roots, and never modifies the registry file.
- **gentle-shell-gpui** — `tests/compatibility/gpui-rpc/rpc-contract.test.ts`: maps `select`/`confirm`/`input`/`editor`/`notify` to host dialogs, treats cancelled and failed dialogs as cancellation, awaits slow dialogs without imposing its own timeout, offers onboarding in RPC only when `GENTLE_SHELL_INTERACTIVE_HOST=1`, and uses only `ctx.ui` primitives (no `ctx.ui.custom()`).

## Verified claims

Every "Verified via tests" claim above is backed by tests in the repository run with `bun test` (89 tests across 17 files, 0 failures). No compatibility claim is made for hosts or integrations not listed in the matrix.

## Relationship with Pi's native skill inventory

Pi maintains a native skill inventory in `systemPromptOptions.skills` (typed `Skill[]` with `disableModelInvocation: boolean`). Pi's `formatSkillsForPrompt` excludes skills with `disableModelInvocation: true` from the native system prompt.

AutoLoader's interaction with this native inventory:

- **AutoLoader injects only into `sections.skill_autoloader`** — never into `skills[]`, never into other sections, never into `systemPrompt` or `forceSystemPrompt`.
- **AutoLoader does not read, filter, or modify `systemPromptOptions.skills`.** Third-party skills and their `disableModelInvocation` flag are managed entirely by Pi.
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
