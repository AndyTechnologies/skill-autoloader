import { CorruptConfigurationError } from "../errors/domain-errors.ts";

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

/**
 * True when `value` is a plain object (not null, not array, Object.prototype).
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/**
 * True when `value` is an array of non-empty, non-whitespace-only strings.
 * Empty arrays are allowed; individual strings must not be blank.
 * @internal Suppressed: unused internal helper.
 */
function _isNonEmptyStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item): item is string => typeof item === "string" && item.trim() !== "",
    )
  );
}

/**
 * Validate a match rule value. Throws `CorruptConfigurationError` when the
 * rule is malformed:
 * - `null` is rejected explicitly.
 * - `mode` must be `"any"` or `"all"` (required).
 * - `promptTerms`, `extensions`, `pathGlobs` must be arrays of strings
 *   (required, not optional/undefined). Empty arrays are allowed per
 *   category, but at least one category must contain a condition.
 * - No empty or whitespace-only strings in any category.
 * - At least one condition must exist across all categories.
 *
 * Never returns false on invalid input — it throws, so no malformed rule
 * can silently reach the MatchEvaluator (P1.2).
 */
export function validateMatchRule(value: unknown): asserts value is MatchRule {
  if (value === null) {
    throw new CorruptConfigurationError("matchRule must not be null");
  }
  if (!isPlainObject(value)) {
    throw new CorruptConfigurationError("matchRule must be a JSON object");
  }
  const rule = value;
  if (rule.mode !== "any" && rule.mode !== "all") {
    throw new CorruptConfigurationError(
      'matchRule.mode must be "any" or "all"',
    );
  }
  for (const category of ["promptTerms", "extensions", "pathGlobs"]) {
    const categoryValue = rule[category];
    if (!Array.isArray(categoryValue)) {
      throw new CorruptConfigurationError(
        `matchRule.${category} must be an array of strings`,
      );
    }
    for (const item of categoryValue) {
      if (typeof item !== "string" || item.trim() === "") {
        throw new CorruptConfigurationError(
          `matchRule.${category} must be an array of non-empty strings`,
        );
      }
    }
  }
  if (
    (rule.promptTerms as unknown[]).length === 0 &&
    (rule.extensions as unknown[]).length === 0 &&
    (rule.pathGlobs as unknown[]).length === 0
  ) {
    throw new CorruptConfigurationError(
      "matchRule must have at least one condition in promptTerms, extensions or pathGlobs",
    );
  }
}

/**
 * DisableModelInvocation — discriminated result of parsing the
 * `disable-model-invocation` frontmatter key in a SKILL.md file.
 *
 * The distinction matters for fail-safe behavior: `enabled` and `invalid`
 * both block automatic invocation (fail-closed: an invalid, ambiguous or
 * unreadable value must never silently enable it); `disabled` and `absent`
 * do not block it, so the configured/default policy applies instead.
 */
export type DisableModelInvocation =
  | { readonly kind: "enabled" } // explicit `true`
  | { readonly kind: "disabled" } // explicit `false`
  | { readonly kind: "absent" } // property not present
  | { readonly kind: "invalid"; readonly reason: string }; // malformed/invalid/error

/**
 * Política de bloqueo de auto-invocación por `disable-model-invocation`.
 *
 * Devuelve `true` cuando la auto-invocación debe bloquearse:
 *   - `enabled`: el skill declara explícitamente `disable-model-invocation: true`.
 *   - `invalid`: valor malformado, duplicado, entrecomillado o error de lectura —
 *     fail-closed: nunca se habilita la auto-invocación en silencio.
 *
 * Devuelve `false` cuando no hay restricción explícita:
 *   - `disabled`: el skill declara explícitamente `false`.
 *   - `absent`: la propiedad no está presente; aplicar la política configurada.
 */
export function shouldBlockAutoInvocation(
  dmi: DisableModelInvocation,
): dmi is
  | { readonly kind: "enabled" }
  | { readonly kind: "invalid"; readonly reason: string } {
  return dmi.kind === "enabled" || dmi.kind === "invalid";
}
