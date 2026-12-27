import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../../../application/ports/skill-catalog.port.ts";
import type { PiInventorySkill } from "../../../application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import { DEFAULT_ACTIVATION_POLICY } from "../../../domain/value-objects/activation-policy.ts";
import type { DisableModelInvocation } from "../../../domain/value-objects/match-rule.ts";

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
export function userSkillDirs({
  home,
  codexHome,
}: {
  home?: string;
  codexHome?: string | null;
}): string[] {
  const resolvedHome = home ?? homedir();
  const dirs: string[] = [
    joinUserRoot(resolvedHome, ".agents", "skills"),
    joinUserRoot(resolvedHome, ".config", "opencode", "skills"),
    joinUserRoot(resolvedHome, ".claude", "skills"),
    joinUserRoot(resolvedHome, ".pi", "agent", "skills"),
    joinUserRoot(resolvedHome, ".config", "agents", "skills"),
    joinUserRoot(resolvedHome, ".kimi-code", "skills"),
    joinUserRoot(resolvedHome, ".kimi", "skills"),
    joinUserRoot(resolvedHome, ".config", "kilo", "skills"),
    joinUserRoot(resolvedHome, ".gemini", "skills"),
    joinUserRoot(resolvedHome, ".gemini", "config", "skills"),
    joinUserRoot(resolvedHome, ".gemini", "antigravity", "skills"),
    joinUserRoot(resolvedHome, ".gemini", "antigravity-desktop", "skills"),
    joinUserRoot(resolvedHome, ".gemini", "antigravity-cli", "skills"),
    joinUserRoot(resolvedHome, ".cursor", "skills"),
    joinUserRoot(resolvedHome, ".copilot", "skills"),
    joinUserRoot(resolvedHome, ".codeium", "windsurf", "skills"),
    joinUserRoot(resolvedHome, ".qwen", "skills"),
    joinUserRoot(resolvedHome, ".kiro", "skills"),
    joinUserRoot(resolvedHome, ".openclaw", "skills"),
    joinUserRoot(resolvedHome, ".hermes", "skills"),
    joinUserRoot(resolvedHome, ".trae", "skills"),
  ];
  // `codexHome === undefined` → use process.env.CODEX_HOME, falling back to
  // ~/.codex/skills when unset. `codexHome === null` → explicitly disabled:
  // no CODEX_HOME/skills and no ~/.codex/skills fallback.
  let effectiveCodexHome: string | undefined;
  if (codexHome === undefined) {
    effectiveCodexHome = process.env.CODEX_HOME;
  } else if (codexHome !== null) {
    effectiveCodexHome = codexHome;
  }
  if (effectiveCodexHome) {
    dirs.push(resolve(effectiveCodexHome, "skills"));
  } else if (codexHome === undefined) {
    // Fallback: add .codex/skills under home when CODEX_HOME is not defined
    const fallback = resolve(resolvedHome, ".codex", "skills");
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
function separateSkillRoots(
  cwd: string,
  { home, codexHome }: { home?: string; codexHome?: string | null },
): {
  projectRoots: string[];
  userRoots: string[];
} {
  const projectRoots: string[] = PROJECT_SKILL_ROOTS.map((root) =>
    resolve(cwd, root),
  );
  const userRoots: string[] = userSkillDirs({ home, codexHome });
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
async function resolvedSkillRoots(
  cwd: string,
  { home, codexHome }: { home?: string; codexHome?: string | null },
): Promise<{
  projectRoots: string[];
  userRoots: string[];
}> {
  const { projectRoots, userRoots } = separateSkillRoots(cwd, {
    home,
    codexHome,
  });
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

/**
 * Maximum bytes of the file to read for frontmatter extraction.
 * Prevents reading entire large files when only the header is needed.
 */
const MAX_FRONTMATTER_BYTES = 64 * 1024; // 64KB

/**
 * Lee `disable-model-invocation` del frontmatter YAML de un SKILL.md.
 *
 * Retorna un resultado discriminado para que los consumidores puedan
 * distinguir ausencia, valor inválido y error de lectura. Ningún error de
 * parsing o lectura se convierte silenciosamente en `enabled` (lo que
 * permitiría invocación automática de una skill que debería ser manual).
 *
 * Reglas (P1.5):
 * - `enabled`: la invocación automática queda bloqueada.
 * - `disabled`: no existe esa restricción explícita.
 * - `absent`: aplicar la política predeterminada del proyecto.
 * - `invalid`: bloquear la invocación automática. Nunca se convierte en
 *   `absent` ni en `enabled`.
 * - Error de lectura o frontmatter incompleto: `invalid`.
 * - Claves duplicadas: `invalid`.
 * - Valores no booleanos estrictos (`1`, `0`, `null`, `"true"`, etc.): `invalid`.
 * - Comentarios al final de línea son válidos; `#` dentro de valores
 *   entrecomillados no se trata como comentario.
 */
export async function readDisableModelInvocation(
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

  // Normalize BOM if present
  if (content.charCodeAt(0) === 0xfeff) {
    content = content.slice(1);
  }

  // P1.5-C: The opening delimiter `---` must be at the very start of the file
  // (after optional BOM). Markdown content before `---` means this is NOT
  // frontmatter — it could be a horizontal rule or section divider.
  const lines = content.split(/\r?\n/);
  if (lines[0] !== "---") {
    // No frontmatter at the start of the file → valid absence of metadata
    return { kind: "absent" };
  }

  // Find closing delimiter — must be at line start after the opening one
  let frontmatterEnd = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---") {
      frontmatterEnd = i;
      break;
    }
  }

  if (frontmatterEnd === -1) {
    // No closing delimiter → invalid frontmatter (not enabled)
    return { kind: "invalid", reason: "unclosed frontmatter" };
  }

  const frontmatterLines = lines.slice(1, frontmatterEnd);

  const seenKeys = new Set<string>();
  let dmiValue: "enabled" | "disabled" | null = null;
  let dmiInvalid = false;
  let dmiDuplicate = false;

  for (const line of frontmatterLines) {
    // Skip empty lines
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }

    // Parse key: value, handling inline comments correctly.
    // Unquoted values: everything before an unquoted # is the value.
    // Quoted values: # inside quotes is part of the value.
    let key = "";
    let valueRaw: string;
    let inQuotes = false;
    let quoteChar = "";
    let separatorFound = false;
    let commentStart = -1;

    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inQuotes) {
        if (c === quoteChar) {
          inQuotes = false;
        }
        continue;
      }
      if (c === '"' || c === "'") {
        inQuotes = true;
        quoteChar = c;
        continue;
      }
      if (!separatorFound && c === ":") {
        separatorFound = true;
        key = line.slice(0, i).trim().toLowerCase();
        continue;
      }
      if (separatorFound && c === "#" && commentStart === -1) {
        commentStart = i;
        break;
      }
    }

    if (!separatorFound) {
      // Not a key-value line — skip (e.g., a bare comment or other YAML)
      continue;
    }

    if (commentStart !== -1) {
      // valueRaw is the comment text, not the value — value is between separator and #
      // Re-extract: everything after colon up to comment start
      const colonIdx = line.indexOf(":");
      valueRaw = line.slice(colonIdx + 1, commentStart).trim();
    } else {
      const colonIdx = line.indexOf(":");
      valueRaw = line.slice(colonIdx + 1).trim();
    }

    // Strip surrounding quotes from the value for comparison
    // Detect duplicate keys — any duplicate invalidates the whole setting for
    // this key. We keep scanning so ALL duplicates are detected.
    if (seenKeys.has(key)) {
      if (key === "disable-model-invocation") {
        dmiDuplicate = true;
      }
    } else {
      seenKeys.add(key);
    }

    if (key !== "disable-model-invocation") {
      continue;
    }

    // P1.5-A: Strict boolean validation WITHOUT stripping quotes.
    // `"false"` and `'true'` are quoted strings, not booleans.
    // Only unquoted `true`/`false` (case-insensitive) are accepted.
    // Do NOT return early — a later duplicate key invalidates the whole
    // setting, so we must scan ALL frontmatter lines before deciding.
    if (valueRaw.startsWith('"') || valueRaw.startsWith("'")) {
      dmiInvalid = true;
      continue;
    }

    const normalized = valueRaw.toLowerCase();
    if (normalized === "true") {
      dmiValue = "enabled";
    } else if (normalized === "false") {
      dmiValue = "disabled";
    } else {
      dmiInvalid = true;
    }
  }

  // After scanning ALL lines: duplicates or invalid values → invalid.
  if (dmiInvalid || dmiDuplicate) {
    return {
      kind: "invalid",
      reason: "duplicate or invalid disable-model-invocation",
    };
  }

  // Property never seen → absent (not enabled).
  if (dmiValue === null) {
    return { kind: "absent" };
  }

  return dmiValue === "enabled" ? { kind: "enabled" } : { kind: "disabled" };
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
    { home, codexHome }: { home?: string; codexHome?: string | null } = {},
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
    const { projectRoots, userRoots } = await resolvedSkillRoots(effectiveCwd, {
      home,
      codexHome,
    });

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
