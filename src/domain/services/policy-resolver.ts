import type { SkillId } from "../value-objects/skill-id.ts";
import type { ActivationPolicy } from "../value-objects/activation-policy.ts";
import type { MatchRule } from "../value-objects/match-rule.ts";
import type { SkillPolicy } from "../entities/skill-policy.ts";

/**
 * ResolvedPolicy — the outcome of resolving a skill's effective activation
 * policy (S6).
 *
 * - `source: "configured"` when the user configured a policy for this skill;
 *   configured policy always wins over the default.
 * - `source: "default"` when falling back to `defaultPolicy` (`optional`).
 * - `reason`: human-readable explanation of why this policy was selected.
 */
export interface ResolvedPolicy {
  readonly identity: SkillId;
  readonly policy: ActivationPolicy;
  readonly source: "configured" | "default";
  readonly matchRule?: MatchRule;
  readonly reason: string;
}

export interface PolicyResolverContext {
  readonly configured?: ActivationPolicy;
  readonly defaultPolicy?: ActivationPolicy;
  readonly disableModelInvocation?: boolean;
  readonly matchRule?: MatchRule;
}

/**
 * PolicyResolver — domain service that resolves effective activation policies.
 *
 * Rules (S6):
 *   1. Configured policy wins over default policy.
 *   2. `defaultPolicy` defaults to `optional`.
 *   3. `disable-model-invocation: true` prevents automatic `always`/`match`
 *      policies from silently overriding an explicit configuration.
 *
 * Implemented in this block (T2): service contract only. Block T3 fills in
 * the resolution logic and the `disable-model-invocation` guard.
 */
export interface PolicyResolver {
  /**
   * Resolve the effective activation policy for one skill.
   */
  resolvePolicy(identity: SkillId, context: PolicyResolverContext): ResolvedPolicy;
}
