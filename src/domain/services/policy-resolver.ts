import type { SkillId } from "../value-objects/skill-id.ts";
import { skillIdToString } from "../value-objects/skill-id.ts";
import type { ActivationPolicy } from "../value-objects/activation-policy.ts";
import {
  DEFAULT_ACTIVATION_POLICY,
  AUTOMATIC_POLICIES,
} from "../value-objects/activation-policy.ts";
import type { MatchRule } from "../value-objects/match-rule.ts";

/**
 * ResolvedPolicy — the outcome of resolving a skill's effective activation
 * policy (S6).
 *
 * - `source: "configured"` when the user configured a policy for this skill;
 *   configured policy always wins over the default.
 * - `source: "default"` when falling back to `defaultPolicy` (`optional`).
 * - `reason`: human-readable explanation of why this policy was selected.
 * - `flagged`: true when `disable-model-invocation` influenced the outcome —
 *   an explicit configured automatic policy is kept despite the constraint,
 *   or a silent automatic default was suppressed.
 */
export interface ResolvedPolicy {
  readonly identity: SkillId;
  readonly policy: ActivationPolicy;
  readonly source: "configured" | "default";
  readonly matchRule?: MatchRule;
  readonly reason: string;
  readonly flagged?: boolean;
}

export interface PolicyResolverContext {
  readonly configured?: ActivationPolicy;
  readonly defaultPolicy?: ActivationPolicy;
  readonly disableModelInvocation?: boolean;
  readonly matchRule?: MatchRule;
}

/**
 * True when `policy` loads a skill automatically without explicit user
 * choice (`always` / `match`). When `disable-model-invocation` is active
 * these must not silently override an explicit configuration.
 */
function isAutomaticPolicy(policy: ActivationPolicy): boolean {
  return AUTOMATIC_POLICIES.includes(policy);
}

/**
 * PolicyResolver — domain service that resolves effective activation policies.
 *
 * Rules (S6):
 *   1. Configured policy wins over default policy.
 *   2. `defaultPolicy` defaults to `optional`.
 *   3. `disable-model-invocation: true` prevents automatic `always`/`match`
 *      policies from silently overriding an explicit configuration:
 *      - an explicit configured automatic policy is kept but flagged;
 *      - an automatic default policy is suppressed and the skill is
 *        resolved to `disabled` (never silently auto-invoked).
 *
 * `disable-model-invocation` is a skill-level constraint: auto `always`/
 * `match` cannot silently override it.
 */
// Intentional same-name class/interface: the port interface `PolicyResolver`
// is implemented by the domain service `PolicyResolver`; they are consumed
// together through the port contract.
/* eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging */
export class PolicyResolver implements PolicyResolver {
  /**
   * Resolve the effective activation policy for one skill.
   */
  resolvePolicy(
    identity: SkillId,
    context: PolicyResolverContext,
  ): ResolvedPolicy {
    const defaultPolicy = context.defaultPolicy ?? DEFAULT_ACTIVATION_POLICY;
    const configured = context.configured;
    const identityString = skillIdToString(identity);

    // Rule 1: configured policy wins over default policy.
    if (configured !== undefined) {
      if (context.disableModelInvocation && isAutomaticPolicy(configured)) {
        // Explicit user configuration is not silent: keep it, but flag it.
        return {
          identity,
          policy: configured,
          source: "configured",
          matchRule: context.matchRule,
          flagged: true,
          reason: `skill ${identityString}: configured policy "${configured}" wins over default "${defaultPolicy}"; disable-model-invocation is active but the explicit configuration is kept`,
        };
      }
      return {
        identity,
        policy: configured,
        source: "configured",
        matchRule: context.matchRule,
        reason: `skill ${identityString}: configured policy "${configured}" wins over default "${defaultPolicy}"`,
      };
    }

    // No explicit configuration: fall back to the default (rule 2).
    if (context.disableModelInvocation && isAutomaticPolicy(defaultPolicy)) {
      // A silent automatic default would violate disable-model-invocation:
      // suppress it and resolve to `disabled` (never auto-invoke).
      return {
        identity,
        policy: "disabled",
        source: "default",
        matchRule: undefined,
        flagged: true,
        reason: `skill ${identityString}: default policy "${defaultPolicy}" suppressed by disable-model-invocation; skill resolved to "disabled" (automatic policies cannot be silently applied)`,
      };
    }

    return {
      identity,
      policy: defaultPolicy,
      source: "default",
      matchRule: context.matchRule,
      reason: `skill ${identityString}: no configured policy; falling back to default policy "${defaultPolicy}"`,
    };
  }
}

/**
 * PolicyResolver — domain service contract that resolves effective activation
 * policies (S6). Implemented by the `PolicyResolver` class in this block
 * (T3).
 */
// Intentional same-name class/interface: the port interface `PolicyResolver`
// is implemented by the domain service `PolicyResolver`.
/* eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging */
export interface PolicyResolver {
  /**
   * Resolve the effective activation policy for one skill.
   */
  resolvePolicy(
    identity: SkillId,
    context: PolicyResolverContext,
  ): ResolvedPolicy;
}
