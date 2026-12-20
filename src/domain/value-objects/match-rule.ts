/**
 * MatchRule — conditions under which a `match` policy skill activates (S6).
 *
 * - `mode: "any"` — one matching condition suffices.
 * - `mode: "all"` — every configured category must hold.
 * - Empty rule (no terms, no extensions, no path globs) never matches.
 * - Prompt terms are matched case-insensitively.
 *
 * Implemented in this block (T2): shape, empty rule and normalization helpers.
 * Match evaluation semantics are implemented in block T3
 * (application/services/match-evaluator).
 */
export type MatchMode = "any" | "all";

export interface MatchRule {
  readonly mode: MatchMode;
  readonly promptTerms: readonly string[];
  readonly extensions: readonly string[];
  readonly pathGlobs: readonly string[];
}

export const EMPTY_MATCH_RULE: MatchRule = Object.freeze({
  mode: "any",
  promptTerms: [],
  extensions: [],
  pathGlobs: [],
});

/**
 * True when the rule has no conditions in any category.
 */
export function isEmptyMatchRule(rule: MatchRule): boolean {
  return (
    rule.promptTerms.length === 0 &&
    rule.extensions.length === 0 &&
    rule.pathGlobs.length === 0
  );
}

/**
 * Normalized rule: prompt terms lower-cased for case-insensitive matching.
 * Duplicates are preserved on purpose; callers may deduplicate.
 */
export function normalizeMatchRule(rule: MatchRule): MatchRule {
  return {
    mode: rule.mode,
    promptTerms: rule.promptTerms.map((term) => term.toLowerCase()),
    extensions: rule.extensions.map((ext) => ext.toLowerCase()),
    pathGlobs: rule.pathGlobs,
  };
}
