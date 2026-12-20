import type { SkillId } from "../value-objects/skill-id.ts";
import type { ActivationPolicy } from "../value-objects/activation-policy.ts";
import type { MatchRule } from "../value-objects/match-rule.ts";

/**
 * SkillPolicy — the activation policy assigned to a single skill, together
 * with the optional match rule that applies when `policy === "match"`.
 *
 * The policy may come from user configuration (configured, wins over default)
 * or from the default policy (S6 precedence). Identity-based so it can be
 * stored in and read from `skill-autoloader.json`.
 *
 * Implemented in this block (T2): interface only. Resolution logic is
 * implemented in block T3 (domain/services/policy-resolver).
 */
export interface SkillPolicy {
  readonly identity: SkillId;
  readonly policy: ActivationPolicy;
  readonly matchRule?: MatchRule;
}
