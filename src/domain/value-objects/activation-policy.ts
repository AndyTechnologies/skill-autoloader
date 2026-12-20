/**
 * ActivationPolicy — one of the four skill activation policies (S6).
 *
 * - `always`: the skill is loaded for every agent start.
 * - `match`: the skill is loaded when its match rule matches the request context.
 * - `optional`: the skill is offered to the user during onboarding / setup.
 * - `disabled`: the skill is never loaded automatically.
 *
 * Implemented in this block (T2): type, default and classification helpers.
 * Precedence and disable-model-invocation handling are implemented in
 * block T3 (domain/services/policy-resolver).
 */
export type ActivationPolicy = "always" | "match" | "optional" | "disabled";

export const DEFAULT_ACTIVATION_POLICY: ActivationPolicy = "optional";

export const ACTIVATION_POLICIES: readonly ActivationPolicy[] = [
  "always",
  "match",
  "optional",
  "disabled",
];

/**
 * Policies that load a skill automatically without explicit user choice.
 * When `disable-model-invocation: true` is active these must not silently
 * override an explicit configuration (see policy-resolver, block T3).
 */
export const AUTOMATIC_POLICIES: readonly ActivationPolicy[] = [
  "always",
  "match",
];

/**
 * Type guard: true when `value` is one of the four activation policies.
 */
export function isActivationPolicy(value: unknown): value is ActivationPolicy {
  return (
    typeof value === "string" &&
    ACTIVATION_POLICIES.includes(value as ActivationPolicy)
  );
}
