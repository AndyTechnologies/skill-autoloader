import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../../../application/ports/skill-catalog.port.ts";
import type { PiInventorySkill } from "../../../application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import { DEFAULT_ACTIVATION_POLICY } from "../../../domain/value-objects/activation-policy.ts";
import {
  isDisableModelInvocationEnabled,
  DisableModelInvocation,
} from "../../../domain/value-objects/match-rule.ts";
import { skillIdToString } from "../../../domain/value-objects/skill-id.ts";
import { type DiscoveredSkill } from "../pi/skill-inventory.adapter.ts";
import { promises as fs, type Stats } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { homedir } from "node:os";

const REGISTRY_FILE = ".atl/skill-registry.md";

/**
 * Project skill roots relative to the current working directory (S5f).
 * A registry entry is loadable only when it lives beneath one of these roots
 * or beneath a user root from `userSkillDirs()`.
 */
export const PROJECT_SKILL_ROOTS: readonly string[] = [
  "skills",
  ".opencode/skills",
  ".claude/skills",
  ".gemini/skills",
  ".trae/skills",
  ".cursor/skills",
  ".github/skills",
  ".codex/skills",
  ".qwen/skills",
  ".kiro/skills",
  ".openclaw/skills",
  ".pi/skills",
  ".agent/skills",
  ".agents/skills",
  ".atl/skills",
  ".hermes/skills",
];

interface RegistryEntry {
  readonly name: string;
  readonly description: string;
  readonly scope: string;
  readonly skillMdPath: string;
}

/**
 * User skill roots (S5f). Treated as an allowlist: only skills beneath these
 * directories (plus the project roots) may be loaded from the registry.
 */
export function userSkillDirs(): string[] {
  const home = homedir();
  const dirs: string[] = [
    joinUserRoot(home, ".agents", "skills"),
    joinUserRoot(home, ".config", "opencode", "skills"),
    joinUserRoot(home, ".claude", "skills"),
    joinUserRoot(home, ".pi", "agent", "skills"),
    joinUserRoot(home, ".config", "agents", "skills"),
    joinUserRoot(home, ".kimi-code", "skills"),
    joinUserRoot(home, ".kimi", "skills"),
    joinUserRoot(home, ".config", "kilo", "skills"),
    joinUserRoot(home, ".gemini", "skills"),
    joinUserRoot(home, ".gemini", "config", "skills"),
    joinUserRoot(home, ".gemini", "antigravity", "skills"),
    joinUserRoot(home, ".gemini", "antigravity-desktop", "skills"),
    joinUserRoot(home, ".gemini", "antigravity-cli", "skills"),
    joinUserRoot(home, ".cursor", "skills"),
    joinUserRoot(home, ".copilot", "skills"),
    joinUserRoot(home, ".codeium", "windsurf", "skills"),
    joinUserRoot(home, ".qwen", "skills"),
    joinUserRoot(home, ".kiro", "skills"),
    joinUserRoot(home, ".openclaw", "skills"),
    joinUserRoot(home, ".hermes", "skills"),
    joinUserRoot(home, ".trae", "skills"),
  ];
  const codexHome = process.env.CODEX_HOME;
  if (codexHome) {
    dirs.push(resolve(codexHome, "skills"));
  } else {
    // Fallback: add .codex/skills under home when CODEX_HOME is not defined
    const fallback = resolve(home, ".codex", "skills");
    // Avoid duplicate if already present
    if (!dirs.includes(fallback)) {
      dirs.push(fallback);
    }
  }
  return dirs;
}

function joinUserRoot(home: string, ...parts: string[]): string {
  return resolve(home, ...parts);
}

/**
 * Returns the project roots and user roots as separate collections.
 * Project roots are relative to `cwd`; user roots are absolute user-home paths.
 */
function separateSkillRoots(cwd: string): {
  projectRoots: string[];
  userRoots: string[];
} {
  const projectRoots: string[] = PROJECT_SKILL_ROOTS.map((root) =>
    resolve(cwd, root),
  );
  const userRoots: string[] = userSkillDirs();
  return { projectRoots, userRoots };
}

/**
 * Resolve every allowed skill root to its canonical (realpath) form once per
 * `discover()` call. Roots that cannot be resolved (missing, permission)
 * fall back to their unresolved form. Resolving roots makes the allowlist
 * comparison symmetric with canonical skill paths: on macOS, `fs.realpath()`
 * resolves `/var/folders` symlinks, so an unresolved root would no longer be
 * a prefix of a canonical skill path beneath it (S5d/f).
 */
async function resolvedSkillRoots(cwd: string): Promise<{
  projectRoots: string[];
  userRoots: string[];
}> {
  const { projectRoots, userRoots } = separateSkillRoots(cwd);
  const resolvedProject: string[] = [];
  for (const root of projectRoots) {
    try {
      resolvedProject.push(await fs.realpath(root));
    } catch {
      resolvedProject.push(root);
    }
  }
  const resolvedUser: string[] = [];
  for (const root of userRoots) {
    try {
      resolvedUser.push(await fs.realpath(root));
    } catch {
      resolvedUser.push(root);
    }
  }
  return { projectRoots: resolvedProject, userRoots: resolvedUser };
}

/**
 * True when `child` lives beneath (or is exactly) one of the allowed roots.
 * `roots` are the canonical (realpath-resolved) forms from
 * `resolvedSkillRoots()`, so the comparison is symmetric with canonical
 * skill paths (S5d/f). Symlink targets are validated through `canonical`
 * before this check runs, so a symlink can never point outside the
 * allowlist.
 */
function isWithinAllowedRoots(
  child: string,
  roots: readonly string[],
): boolean {
  return roots.some((root) => child === root || child.startsWith(root + sep));
}

/**
 * Determine the effective scope of a skill based on its canonical location.
 * If the skill is under a project skill root, effectiveScope is "project".
 * If the skill is under a user root only, effectiveScope is "user".
 * Otherwise, effectiveScope falls back to the registry's declared scope.
 */
function determineEffectiveScope(
  canonical: string,
  projectRoots: readonly string[],
  userRoots: readonly string[],
  entryScope: string,
): string {
  // Check project roots first (takes precedence)
  const underProject = projectRoots.some(
    (root) => canonical === root || canonical.startsWith(root + sep),
  );
  if (underProject) {
    return "project";
  }
  // Check user roots
  const underUser = userRoots.some(
    (root) => canonical === root || canonical.startsWith(root + sep),
  );
  if (underUser) {
    return "user";
  }
  // Fall back to registry-declared scope
  return entryScope;
}

const SEPARATOR_CELL = /^:?-+:?$/;
const HEADER_NAME = "skill";

/**
 * Valid set of registry scopes. A registry entry's `scope` is informational;
 * the effective scope is derived from canonical location (determineEffectiveScope),
 * but unknown/malformed scopes are rejected explicitly.
 */
const VALID_SCOPES: readonly string[] = ["project", "user"];

/**
 * Validate and normalize a registry scope. Returns null for unknown or
 * malformed scopes so the entry can be skipped explicitly.
 */
function validateScope(scope: string): string | null {
  const normalized = scope.trim().toLowerCase();
  if (!VALID_SCOPES.includes(normalized)) {
    return null;
  }
  return normalized;
}

/**
 * Split a registry table row on `|`, but treat `\|` as an escaped pipe that
 * belongs to the cell value. Escaped pipes are unescaped to `|` in the
 * returned cells, so a value containing `\|` never misaligns the columns.
 */
function splitTableRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < line.length && line[i + 1] === "|") {
      current += "|";
      i++;
    } else if (ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function stripWrappingBackticks(value: string): string {
  return value.length > 1 && value.startsWith("`") && value.endsWith("`")
    ? value.slice(1, -1)
    : value;
}

/**
 * Normalize a path by converting forward separators to `path.sep`.
 */
function normalizePath(p: string): string {
  return p.split("/").join(sep);
}

/**
 * Read `disableModelInvocation` from the YAML frontmatter of a SKILL.md file.
 * Never fails: returns `false` when the file cannot be read, has no frontmatter,
 * or does not define the key. Handles CRLF, comments, spacing, and provides
 * fail-safe defaults.
 *
 * Returns a tuple [value, isExplicit] where:
 *   value is true/false/unknown
 *   isExplicit indicates whether the value was explicitly set (true or false)
 *   If only absent/undefined, isExplicit is false and value is "absent"
 */
type DisableModelInvocationResult =
  | { readonly value: true; readonly isExplicit: true }
  | { readonly value: false; readonly isExplicit: true }
  | { readonly value: "absent"; readonly isExplicit: false };

/**
 * Maximum bytes of the file to read for frontmatter extraction.
 * Prevents reading entire large files when only the header is needed.
 */
const MAX_FRONTMATTER_BYTES = 64 * 1024; // 64KB

/**
 * Lee `disableModelInvocation` del frontmatter YAML de un SKILL.md.
 *
 * Retorna un resultado discriminado para que los consumidores puedan
 * distinguir ausencia, valor inválido y error de lectura. Ningún error de
 * parsing o lectura se convierte silenciosamente en `enabled` (lo que
 * permitiría invocación automática de una skill que debería ser manual).
 */
async function readDisableModelInvocation(
  skillMdPath: string,
): Promise<DisableModelInvocation> {
  let content: string;
  let fileHandle: fs.FileHandle | null = null;
  try {
    // P2.7: Only read a bounded portion of the file for frontmatter
    const stat = await fs.stat(skillMdPath);
    const readBytes = Math.min(stat.size, MAX_FRONTMATTER_BYTES);
    fileHandle = await fs.open(skillMdPath, "r");
    const buf = Buffer.alloc(readBytes);
    const { bytesRead } = await fileHandle.read(buf, 0, readBytes);
    content = buf.slice(0, bytesRead).toString("utf8");
  } catch {
    // P2.7: File cannot be read → fail-safe: treat as invalid (not enabled)
    return { kind: "invalid", reason: "file read error" };
  } finally {
    if (fileHandle !== null) {
      try {
        await fileHandle.close();
      } catch {
        // Best-effort cleanup; the result is already determined.
      }
    }
  }

  // P1.5: Handle CRLF (`---\r\n`) and LF (`---\n`) delimiters
  // Try CRLF first, then LF
  let frontmatterEnd = content.indexOf("\r\n---\r\n", 4);
  if (frontmatterEnd === -1) {
    frontmatterEnd = content.indexOf("\n---", 4);
  }
  if (frontmatterEnd === -1) {
    // No closing delimiter → invalid frontmatter (not enabled)
    return { kind: "invalid", reason: "unclosed frontmatter" };
  }

  const frontmatter = content.slice(4, frontmatterEnd);

  // P1.5: Parse the frontmatter line by line, handling:
  // - Comments (true # comentario)
  // - Spacing ( true, True, TRUE)
  // - Boolean values non-strictamente
  for (const line of frontmatter.split(/\r?\n/)) {
    // Skip leading/trailing whitespace and YAML comments
    const trimmed = line.trim();

    // Skip empty lines and pure comment lines
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }

    // Skip lines that are purely YAML comments after inline value
    // e.g., "true # comentario" — extract the value before any #
    const valuePart = (trimmed.split(/#/)[0] ?? "").trim();

    if (valuePart.length === 0) {
      continue;
    }

    // Check for the disable-model-invocation key
    // Handle: disable-model-invocation, disable-model-invocation:, etc.
    const lowerValue = valuePart.toLowerCase();

    // Match explicit boolean true values (case-insensitive, with/without whitespace)
    if (lowerValue === "true" || lowerValue === "yes" || lowerValue === "on") {
      // P1.5: Verify this is the disable-model-invocation key
      const key = line.slice(0, line.indexOf(":")).trim().toLowerCase();
      if (key === "disable-model-invocation") {
        return { kind: "enabled" }; // Explicit true
      }
      // If it's a different key named "true", continue
      continue;
    }

    // Match explicit boolean false values (case-insensitive)
    if (lowerValue === "false" || lowerValue === "no" || lowerValue === "off") {
      const key = line.slice(0, line.indexOf(":")).trim().toLowerCase();
      if (key === "disable-model-invocation") {
        return { kind: "disabled" }; // Explicit false
      }
      // If it's a different key named "false", continue
      continue;
    }

    // Try YAML key-value parsing: "key: value"
    const separatorIdx = line.indexOf(":");
    if (separatorIdx === -1) {
      continue;
    }
    const key = line.slice(0, separatorIdx).trim().toLowerCase();
    if (key !== "disable-model-invocation") {
      continue;
    }
    const valueRaw = line.slice(separatorIdx + 1).trim();

    // P1.5: Handle various value formats
    // - "true", "True", "TRUE" (with or without surrounding spaces)
    // - "false", "False", "FALSE"
    // - "true # comentario" style (comment after value)
    // - "false # comentario" style
    const valueNormalized = (valueRaw.split(/#/)[0] ?? "").trim().toLowerCase();

    if (valueNormalized === "true") {
      return { kind: "enabled" }; // Explicit true
    }
    if (valueNormalized === "false") {
      return { kind: "disabled" }; // Explicit false
    }
    // If the value is something else (e.g., "yes", "no", "1", "0"), fall through
  }

  // Property not found in frontmatter → absent (not enabled)
  return { kind: "absent" };
}

/**
 * Parse the `.atl/skill-registry.md` table:
 * `| Skill | Trigger / description | Scope | Path |`
 *
 * Only reads the registry file; never writes or generates it (S5g/h).
 */
export function parseRegistryTable(markdown: string): RegistryEntry[] {
  const entries: RegistryEntry[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith("|")) {
      continue;
    }
    const cells = splitTableRow(line).map((cell) => cell.trim());
    if (cells.length > 0 && cells[0] === "") {
      cells.shift();
    }
    if (cells.length > 0 && cells[cells.length - 1] === "") {
      cells.pop();
    }
    if (cells.length < 4) {
      continue;
    }
    const [name, description, scope, skillMdPath] = cells;
    if (!name || !scope || !skillMdPath) {
      continue;
    }
    if (SEPARATOR_CELL.test(name)) {
      continue;
    }
    if (name.toLowerCase() === HEADER_NAME) {
      continue;
    }
    entries.push({
      name: stripWrappingBackticks(name),
      description: stripWrappingBackticks(description ?? ""),
      scope: scope.toLowerCase(),
      skillMdPath: stripWrappingBackticks(skillMdPath),
    });
  }
  return entries;
}

/**
 * GentleShellRegistryAdapter — parses `.atl/skill-registry.md` to discover
 * skills complementary to the Pi inventory (never a replacement, S5a).
 *
 * Rules (S5):
 *   a. Pi inventory has priority (enforced by the composite catalog).
 *   b. Deduplicate by identity and canonical path.
 *   c. Project-scoped skills only when `isProjectTrusted()`.
 *   d. Absolute paths, regular files, symlink targets validated.
 *   e. No arbitrary file/secret reading — only the registry file is read.
 *   f. Skill roots allowlist: project roots + `userSkillDirs` user roots.
 *   g. The registry file is never written or modified.
 *   h. Missing registry → continue with Pi inventory only (no blocking).
 */
export class GentleShellRegistryAdapter implements SkillCatalogPort {
  private constructor(
    private readonly logger: LoggerPort,
    private readonly cwd: string,
    private readonly isProjectTrusted?: () => boolean,
  ) {}

  static create(
    logger: LoggerPort,
    cwd: string,
    isProjectTrusted?: () => boolean,
  ) {
    return new GentleShellRegistryAdapter(logger, cwd, isProjectTrusted);
  }

  async discover(
    cwd?: string,
    _piSkills?: readonly PiInventorySkill[],
    isProjectTrusted?: () => boolean,
  ): Promise<readonly Skill[]> {
    const effectiveCwd = cwd ?? this.cwd;
    const trusted = isProjectTrusted
      ? isProjectTrusted()
      : (this.isProjectTrusted?.() ?? true);
    let raw: string;
    try {
      raw = await fs.readFile(resolve(effectiveCwd, REGISTRY_FILE), "utf8");
    } catch (err) {
      const code =
        err instanceof Object &&
        err !== null &&
        typeof err === "object" &&
        "code" in err
          ? (err as { readonly code?: string }).code
          : undefined;
      if (code === "ENOENT") {
        this.logger.debug(
          "gentle-shell registry missing; continuing with pi inventory only",
        );
        return [];
      }
      this.logger.warn(
        `gentle-shell registry unreadable: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }

    const entries = parseRegistryTable(raw);
    this.logger.debug(
      `parsed ${entries.length} registry entries from resolve(effectiveCwd, REGISTRY_FILE)`,
    );

    const skills: DiscoveredSkill[] = [];
    const seenIdentities = new Set<string>();
    const seenPaths = new Set<string>();

    // Rule f: skill roots allowlist — resolved once per discover() call so
    // canonical skill paths are compared against canonical roots.
    const { projectRoots, userRoots } = await resolvedSkillRoots(effectiveCwd);

    for (const entry of entries) {
      // ODD-05: reject unknown/malformed scopes explicitly.
      if (validateScope(entry.scope) === null) {
        this.logger.warn(
          `registry entry "${entry.name}": unknown or malformed scope "${entry.scope}", skipping`,
        );
        continue;
      }

      // Rule d: absolute path required.
      if (!isAbsolute(entry.skillMdPath)) {
        this.logger.warn(
          `registry entry "${entry.name}": path is not absolute, skipping`,
        );
        continue;
      }

      // Rule d: must be a regular file (stat follows symlinks).
      let stat: Stats;
      try {
        stat = await fs.stat(entry.skillMdPath);
      } catch {
        this.logger.warn(
          `registry entry "${entry.name}": skill file not found, skipping`,
        );
        continue;
      }
      if (!stat.isFile()) {
        this.logger.warn(
          `registry entry "${entry.name}": path is not a regular file, skipping`,
        );
        continue;
      }

      // Rule d: resolve symlink targets and validate the real target.
      let canonical: string;
      try {
        canonical = await fs.realpath(entry.skillMdPath);
      } catch {
        this.logger.warn(
          `registry entry "${entry.name}": cannot resolve symlink target, skipping`,
        );
        continue;
      }

      // Rule f: skill roots allowlist.
      if (
        !isWithinAllowedRoots(canonical, projectRoots) &&
        !isWithinAllowedRoots(canonical, userRoots)
      ) {
        this.logger.warn(
          `registry entry "${entry.name}": path escapes allowed skill roots, skipping`,
        );
        continue;
      }

      // P1.4: determine effective scope from canonical location.
      // If the skill is under a project skill root, its effective scope is "project"
      // regardless of the registry's free-text scope label.
      // If the skill is under a user root only, scope = "user".
      const effectiveScope = determineEffectiveScope(
        canonical,
        projectRoots,
        userRoots,
        entry.scope,
      );

      // Rule c: project-scoped skills only in a trusted project.
      // Use effective scope (location-derived) rather than registry label.
      if (effectiveScope === "project" && !trusted) {
        this.logger.warn(
          `registry entry "${entry.name}": project-scoped skill in untrusted project, skipping`,
        );
        continue;
      }

      // Rule b: deduplicate by identity and canonical path.
      // P1.4: identity keeps the declared registry scope; effectiveScope is
      // used only for the trust check.
      const identity = {
        name: entry.name,
        scope: entry.scope,
        source: "gentle-shell",
      };
      const identityKey = skillIdToString(identity);
      if (seenIdentities.has(identityKey) || seenPaths.has(canonical)) {
        continue;
      }
      seenIdentities.add(identityKey);
      seenPaths.add(canonical);

      // P1.5: disableModelInvocation del frontmatter del SKILL.md.
      // P2.7: Lectura acotada del frontmatter (solo encabezado, no todo el cuerpo).
      // Fail-safe: `enabled` disables automatic invocation; `absent` does not
      // (skill follows its configured/automatic policy); `invalid` (malformed,
      // unreadable, ambiguous) MUST disable automatic invocation — an invalid
      // value must never silently enable auto-invocation.
      const dmi = await readDisableModelInvocation(entry.skillMdPath);
      const disableModelInvocation =
        dmi.kind === "enabled" || dmi.kind === "invalid";

      skills.push({
        identity,
        name: entry.name,
        description: entry.description,
        origin: "gentle-shell",
        // Rule d/f: store the ORIGINAL absolute path (not the realpath-resolved
        // `canonical`), so the reported `baseDir`/`skillMdPath` match what the
        // registry declared and are stable across OSes (macOS resolves
        // /var/folders symlinks via fs.realpath). `canonical` is still used
        // above for allowlist validation and for path deduplication (rule b).
        baseDir: normalizePath(dirname(entry.skillMdPath)),
        skillMdPath: normalizePath(entry.skillMdPath),
        policy: DEFAULT_ACTIVATION_POLICY,
        matchRule: undefined,
        disableModelInvocation,
        sourceScope: entry.scope,
        sourceOrigin: "top-level",
        source: "gentle-shell",
      });
    }

    this.logger.debug(
      `discovered ${skills.length} skills from gentle-shell registry`,
    );
    return skills;
  }
}
