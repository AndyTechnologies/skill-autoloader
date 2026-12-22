import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../../../application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import { DEFAULT_ACTIVATION_POLICY } from "../../../domain/value-objects/activation-policy.ts";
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
  }
  return dirs;
}

function joinUserRoot(home: string, ...parts: string[]): string {
  return resolve(home, ...parts);
}

/**
 * All roots a registry skill may live under: project roots (relative to
 * `cwd`) plus user roots (S5f).
 */
function allowedSkillRoots(cwd: string): string[] {
  return [
    ...PROJECT_SKILL_ROOTS.map((root) => resolve(cwd, root)),
    ...userSkillDirs(),
  ];
}

/**
 * Resolve every allowed skill root to its canonical (realpath) form once per
 * `discover()` call. Roots that cannot be resolved (missing, permission)
 * fall back to their unresolved form. Resolving roots makes the allowlist
 * comparison symmetric with canonical skill paths: on macOS, `fs.realpath()`
 * resolves `/var/folders` symlinks, so an unresolved root would no longer be
 * a prefix of a canonical skill path beneath it (S5f).
 */
async function resolvedSkillRoots(cwd: string): Promise<string[]> {
  const roots = allowedSkillRoots(cwd);
  const resolved: string[] = [];
  for (const root of roots) {
    try {
      resolved.push(await fs.realpath(root));
    } catch {
      resolved.push(root);
    }
  }
  return resolved;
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

const SEPARATOR_CELL = /^:?-+:?$/;
const HEADER_NAME = "skill";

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
 * Convert forward separators to `path.sep` so stored `baseDir`/`skillMdPath`
 * match `join()`-based expectations on every OS. Registry declarations may
 * use forward slashes (the fixture does), which on Windows would diverge
 * from the backslashes `join()` produces.
 */
function normalizePath(p: string): string {
  return p.split("/").join(sep);
}

/**
 * Lee `disableModelInvocation` del frontmatter YAML de un SKILL.md (bloque
 * delimitado por `---`). Nunca falla: devuelve `false` cuando el archivo no
 * se puede leer, no tiene frontmatter o no define la clave.
 */
async function readDisableModelInvocation(
  skillMdPath: string,
): Promise<boolean> {
  let content: string;
  try {
    content = await fs.readFile(skillMdPath, "utf8");
  } catch {
    return false;
  }
  if (!content.startsWith("---\n")) {
    return false;
  }
  const end = content.indexOf("\n---", 4);
  if (end === -1) {
    return false;
  }
  const frontmatter = content.slice(4, end);
  for (const line of frontmatter.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    if (key !== "disable-model-invocation") {
      continue;
    }
    return line.slice(separator + 1).trim() === "true";
  }
  return false;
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
 *   f. Skill roots allowlist: project roots + `userSkillDirs()` user roots.
 *   g. The registry file is never written or modified.
 *   h. Missing registry → continue with Pi inventory only (no blocking).
 */
export class GentleShellRegistryAdapter implements SkillCatalogPort {
  private constructor(
    private readonly logger: LoggerPort,
    private readonly isProjectTrusted: () => boolean,
    private readonly cwd: string,
  ) {}

  static create(
    logger: LoggerPort,
    isProjectTrusted: () => boolean,
    cwd: string,
  ) {
    return new GentleShellRegistryAdapter(logger, isProjectTrusted, cwd);
  }

  async discover(cwd?: string): Promise<readonly Skill[]> {
    const effectiveCwd = cwd ?? this.cwd;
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
    const roots = await resolvedSkillRoots(effectiveCwd);

    for (const entry of entries) {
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
      if (!isWithinAllowedRoots(canonical, roots)) {
        this.logger.warn(
          `registry entry "${entry.name}": path escapes allowed skill roots, skipping`,
        );
        continue;
      }

      // P1.4: determine effective scope from canonical location.
      // If the skill is under a project skill root, its effective scope is "project"
      // regardless of the registry's free-text scope label.
      const isUnderProjectRoot = roots.some(
        (root) => canonical === root || canonical.startsWith(root + sep),
      );
      const effectiveScope = isUnderProjectRoot ? "project" : entry.scope;

      // Rule c: project-scoped skills only in a trusted project.
      // Use effective scope (location-derived) rather than registry label.
      if (effectiveScope === "project" && !this.isProjectTrusted()) {
        this.logger.warn(
          `registry entry "${entry.name}": project-scoped skill in untrusted project, skipping`,
        );
        continue;
      }

      // Rule b: deduplicate by identity and canonical path.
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

      // P1.5: disableModelInvocation del frontmatter del SKILL.md. Si el
      // archivo no se puede leer o el frontmatter no lo define, se deja false.
      const disableModelInvocation = await readDisableModelInvocation(
        entry.skillMdPath,
      );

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
