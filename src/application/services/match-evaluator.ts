import type { MatchRule } from "../../domain/value-objects/match-rule.ts";

/**
 * MatchContext — the information available to evaluate a match rule (S6).
 */
export interface MatchContext {
  readonly prompt: string;
  readonly referencedFiles: readonly string[];
  readonly contextFilePaths: readonly string[];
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
      globConfigured && this.matchGlobs(rule.pathGlobs, allPaths);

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
  ): boolean {
    if (globs.length === 0) {
      return false;
    }
    // Rigorous, dependency-free glob matching (no picomatch at runtime here;
    // picomatch can be added as a runtime dependency later if desired).
    return globs.some((g) => paths.some((p) => this.globMatches(g, p)));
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
          // Pass through valid character-class content (negation, ranges,
          // escaped chars). Wrap in non-capturing group.
          out += "(?:";
          out += this.escapeCharClass(classContent);
          out += ")";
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
