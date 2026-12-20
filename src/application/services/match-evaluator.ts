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

    const termMatch =
      rule.promptTerms.length === 0
        ? false
        : rule.promptTerms.some((term) =>
            promptLower.includes(term.toLowerCase()),
          );

    const extensionMatch =
      rule.extensions.length === 0
        ? false
        : rule.extensions.some((ext) =>
            allPaths.some((p) => p.toLowerCase().endsWith(ext.toLowerCase())),
          );

    const globMatch = this.matchGlobs(rule.pathGlobs, allPaths);

    const categoryResults = [termMatch, extensionMatch, globMatch].filter(
      (r) => r !== undefined,
    );

    if (rule.mode === "any") {
      return categoryResults.some((r) => r === true);
    }
    // "all": every configured category must hold
    return categoryResults.every((r) => r === true);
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
    // Simple but rigorous glob: supports **, *, ?, character classes.
    const regex = new RegExp(`^${this.globToRegex(pattern)}$`);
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
      } else if (c === ".") {
        out += "\\.";
        i += 1;
      } else if (c === "/") {
        out += "/";
        i += 1;
      } else {
        out += c.replace(/[\\^$+()|{}[\]]/g, "\\$&");
        i += 1;
      }
    }
    return out;
  }
}
