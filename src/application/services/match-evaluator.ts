import type { MatchRule } from "../../domain/value-objects/match-rule.ts";
import * as path from "node:path";

/**
 * MatchContext — the information available to evaluate a match rule (S6).
 */
export interface MatchContext {
  readonly prompt: string;
  readonly referencedFiles: readonly string[];
  readonly contextFilePaths: readonly string[];
  /** projectRoot is the effective cwd of the current Pi session. */
  readonly projectRoot?: string;
}

/**
 * MatchEvaluator — deterministic match-rule evaluation (no LLM classifier).
 *
 * Rules (S6):
 *   - `any`: one matching condition suffices.
 *   - `all`: every configured category must hold.
 *   - Empty rule (no terms, no extensions, no path globs) never matches.
 *   - Prompt terms matched case-insensitively.
 */
export class MatchEvaluator {
  evaluate(rule: MatchRule, ctx: MatchContext): boolean {
    if (this.isEmpty(rule)) {
      return false;
    }

    const promptLower = ctx.prompt.toLowerCase();
    const allPaths = [...ctx.referencedFiles, ...ctx.contextFilePaths];

    // Only categories that are actually configured count. Empty categories
    // yield no result: `all` requires every configured category to hold and
    // `any` requires at least one configured category to match.
    const termConfigured = rule.promptTerms.length > 0;
    const termMatch =
      termConfigured &&
      rule.promptTerms.some((term) => promptLower.includes(term.toLowerCase()));

    const extensionConfigured = rule.extensions.length > 0;
    const extensionMatch =
      extensionConfigured &&
      rule.extensions.some((ext) =>
        allPaths.some((p) => p.toLowerCase().endsWith(ext.toLowerCase())),
      );

    const globConfigured = rule.pathGlobs.length > 0;
    const globMatch =
      globConfigured &&
      this.matchGlobs(rule.pathGlobs, allPaths, ctx.projectRoot);

    const configured: boolean[] = [];
    if (termConfigured) {
      configured.push(termMatch);
    }
    if (extensionConfigured) {
      configured.push(extensionMatch);
    }
    if (globConfigured) {
      configured.push(globMatch);
    }

    if (rule.mode === "any") {
      return configured.some((result) => result === true);
    }
    // "all": every configured category must hold
    return configured.every((result) => result === true);
  }

  private isEmpty(rule: MatchRule): boolean {
    return (
      rule.promptTerms.length === 0 &&
      rule.extensions.length === 0 &&
      rule.pathGlobs.length === 0
    );
  }

  private matchGlobs(
    globs: readonly string[],
    paths: readonly string[],
    projectRoot?: string,
  ): boolean {
    if (globs.length === 0) {
      return false;
    }
    // ODD-01: normalize paths using platform-consistent semantics so native
    // Windows paths (C:\...) and POSIX paths (/workspace/...) are both handled
    // correctly. Never mix posix and win32 operations on the same path.
    const pathOps = PathOps.for(projectRoot ?? "");
    const relativized = projectRoot
      ? paths.map((p) => {
          // P12-18/P12-19: Mixed Windows/POSIX absolute paths can never be
          // relativized to a meaningful project-relative path. Reject upfront.
          // Relative paths (no drive letter, no UNC) are allowed: they resolve
          // against projectRoot normally.
          const pIsWindows = PathOps.isWindowsPath(p);
          const rootIsWindows = PathOps.isWindowsPath(projectRoot);
          if (
            pIsWindows !== rootIsWindows &&
            (pIsWindows || pathOps.isAbsolutePath(p))
          ) {
            return null;
          }
          const fullPath = pathOps.isAbsolutePath(p)
            ? p
            : pathOps.resolvePath(projectRoot, p);
          // P1.2: A path on a different volume/UNC than the project root can
          // never be relativized to a meaningful project-relative path. If
          // path.win32.relative() returns the absolute path (cross-volume), it
          // bypasses the ".." prefix check below. Reject such paths upfront.
          if (!pathOps.sameVolumeOrRoot(projectRoot, fullPath)) {
            return null;
          }
          const rel = pathOps.relativePath(projectRoot, fullPath);
          // Normalize backslashes to forward slashes so the glob engine
          // (which uses / separators) works on Windows paths too.
          const normalized = rel.replace(/\\/g, "/");
          // If the relative path starts with .., the file is outside the project root.
          return normalized.startsWith("..") ? null : normalized;
        })
      : paths.map((p) => p);
    return globs.some((g) =>
      relativized.some((p) => p !== null && this.globMatches(g, p)),
    );
  }

  private globMatches(pattern: string, path: string): boolean {
    let regex: RegExp;
    try {
      regex = new RegExp(`^${this.globToRegex(pattern)}$`);
    } catch {
      // Invalid glob pattern (e.g. malformed character class): never matches.
      return false;
    }
    return regex.test(path);
  }

  private globToRegex(pattern: string): string {
    let out = "";
    let i = 0;
    while (i < pattern.length) {
      const c = pattern.charAt(i);
      if (c === "*" && pattern[i + 1] === "*") {
        out += ".*";
        i += 2;
        // consume following slash if present
        if (i < pattern.length && pattern[i] === "/") {
          i += 1;
        }
      } else if (c === "*") {
        out += "[^/]*";
        i += 1;
      } else if (c === "?") {
        out += "[^/]";
        i += 1;
      } else if (c === "[") {
        // Character class [..], [^..], [a-z]: locate closing bracket.
        const close = pattern.indexOf("]", i + 1);
        if (close === -1) {
          // Unclosed bracket: escape as literal.
          out += "\\[";
          i += 1;
        } else {
          const classContent = pattern.slice(i + 1, close);
          // Emit a real character class [...], preserving negation and ranges.
          // Escape only ] (always), ^ (non-leading), - (non-leading/trailing), \\.
          // Invalid/malformed classes (unclosed handled above) don't throw —
          // try/catch in globMatches returns false.
          out += "[";
          out += this.escapeCharClass(classContent);
          out += "]";
          i = close + 1;
        }
      } else if (c === ".") {
        out += "\\.";
        i += 1;
      } else if (c === "/") {
        out += "/";
        i += 1;
      } else {
        out += c.replace(/[\\^$+()|{}]/g, "\\$&");
        i += 1;
      }
    }
    return out;
  }

  /**
   * Escape a character-class body for safe inclusion inside `(?:...)`.
   * Inside a character class only `]`, `^` (when not leading) and `-` (when
   * not leading/trailing) need escaping; backslash is always escaped.
   */
  private escapeCharClass(content: string): string {
    let out = "";
    for (let i = 0; i < content.length; i++) {
      const c = content.charAt(i);
      if (c === "\\") {
        out += "\\\\";
        // Skip the escaped character: pass it through literally.
        if (i + 1 < content.length) {
          out += content.charAt(i + 1);
          i += 1;
        }
      } else if (c === "]") {
        out += "\\]";
      } else if (c === "^" && i !== 0) {
        out += "\\^";
      } else if (c === "-" && i !== 0 && i !== content.length - 1) {
        // `-` between two characters could be a range; keep as-is.
        out += "-";
      } else {
        out += c;
      }
    }
    return out;
  }
}

/**
 * PathOps — platform-consistent path operations used by MatchEvaluator.
 *
 * Detects whether a path is native Windows (drive letter `C:\...` or UNC
 * `\\server\share\...`) and uses path.win32 for those paths, path.posix for
 * POSIX paths. Never mixes posix and win32 operations on the same path, so
 * Windows paths keep backslash separators and are relativized correctly
 * against a Windows projectRoot.
 */
export class PathOps {
  private readonly resolve: (p: string, ...paths: string[]) => string;
  private readonly isAbsolute: (p: string) => boolean;
  private readonly relative: (from: string, to: string) => string;

  private constructor(pathModule: typeof path.posix) {
    this.resolve = pathModule.resolve.bind(pathModule);
    this.isAbsolute = pathModule.isAbsolute.bind(pathModule);
    this.relative = pathModule.relative.bind(pathModule);
  }

  /** Create PathOps for the platform implied by `projectRoot` (fallback POSIX). */
  static for(projectRoot: string): PathOps {
    if (PathOps.isWindowsPath(projectRoot)) {
      return new PathOps(path.win32);
    }
    return new PathOps(path.posix);
  }

  /** Create PathOps for the platform implied by a single path. */
  static forPath(p: string): PathOps {
    if (PathOps.isWindowsPath(p)) {
      return new PathOps(path.win32);
    }
    return new PathOps(path.posix);
  }

  static isWindowsPath(p: string): boolean {
    // Drive letter: C:\..., C:/...
    if (/^[a-zA-Z]:[\\/]/.test(p)) {
      return true;
    }
    // UNC: \\server\share\...
    if (p.startsWith("\\\\")) {
      return true;
    }
    return false;
  }

  resolvePath(from: string, ...paths: string[]): string {
    return this.resolve(from, ...paths);
  }

  isAbsolutePath(p: string): boolean {
    return this.isAbsolute(p);
  }

  relativePath(from: string, to: string): string {
    return this.relative(from, to);
  }

  /**
   * Returns true when `from` and `to` share the same volume/root space, so a
   * relative path between them is meaningful.
   *
   * - POSIX: always true (single root /).
   * - Windows: same drive letter (case-insensitive) or same UNC server+share.
   * Different volumes (C: vs D:) or different UNC servers/shares cannot produce
   * a meaningful relative path, and a path.globs evaluation against them must
   * never match.
   */
  sameVolumeOrRoot(from: string, to: string): boolean {
    if (PathOps.isWindowsPath(from) || PathOps.isWindowsPath(to)) {
      // Both must be Windows paths on the same volume.
      const fDrive = this.windowsVolumeKey(from);
      const tDrive = this.windowsVolumeKey(to);
      if (!fDrive || !tDrive) {
        return false;
      }
      return fDrive === tDrive;
    }
    // Mixed Windows/POSIX: never the same volume space.
    if (PathOps.isWindowsPath(from) || PathOps.isWindowsPath(to)) {
      return false;
    }
    return true;
  }

  private windowsVolumeKey(p: string): string | null {
    // Drive letter: C:\... or C:/...
    const driveMatch = p.match(/^([a-zA-Z]):[\\/]/);
    if (driveMatch?.[1]) {
      return driveMatch[1].toUpperCase();
    }
    // UNC: \\server\share\... → server+share key
    if (p.startsWith("\\\\")) {
      const rest = p.slice(2);
      const sepIdx = rest.search(/[\\/]/);
      if (sepIdx === -1) {
        return null;
      }
      const server = rest.slice(0, sepIdx);
      const afterShare = rest.slice(sepIdx + 1);
      const shareEnd = afterShare.search(/[\\/]/);
      const share =
        shareEnd === -1 ? afterShare : afterShare.slice(0, shareEnd);
      if (!server || !share) {
        return null;
      }
      return `unc:${server.toLowerCase()}/${share.toLowerCase()}`;
    }
    return null;
  }
}
