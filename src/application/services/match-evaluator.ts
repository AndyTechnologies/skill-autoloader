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
    // P1.2: relativize each path against projectRoot before glob evaluation.
    // Patterns in pathGlobs are relative to the project root (e.g. .github/workflows/**).
    // Use posix path operations so behavior is deterministic on Windows,
    // macOS and Linux: a path like /workspace/.github/workflows/ci.yml
    // relativizes against /workspace to .github/workflows/ci.yml on every OS.
    const posixResolve = path.posix.resolve.bind(path.posix);
    const posixIsAbsolute = path.posix.isAbsolute.bind(path.posix);
    const posixRelative = path.posix.relative.bind(path.posix);
    const relativized = projectRoot
      ? paths.map((p) => {
          // Resolve relative paths against projectRoot first, then compute relative.
          const fullPath = posixIsAbsolute(p)
            ? p
            : posixResolve(projectRoot, p);
          const rel = posixRelative(projectRoot, fullPath);
          // If the relative path starts with .., the file is outside the project root.
          return rel.startsWith("..") ? null : rel;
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
