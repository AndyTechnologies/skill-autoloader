import type { SkillId } from "../value-objects/skill-id.ts";
import type { ActivationPolicy } from "../value-objects/activation-policy.ts";
import type { MatchRule } from "../value-objects/match-rule.ts";

/**
 * SkillOrigin — where a skill was discovered from (S4, S5).
 */
export type SkillOrigin = "pi" | "gentle-shell";

/**
 * Skill — a discoverable skill as seen by the domain layer.
 *
 * - `identity`: composite `name:scope:source` identity.
 * - `origin`: discovery source (Pi Skill Inventory or Gentle Shell Registry).
 * - `baseDir`: absolute base directory of the skill.
 * - `skillMdPath`: absolute path to the skill's SKILL.md instruction file.
 * - `policy` / `matchRule`: effective activation policy and match rule.
 *
 * Implemented in this block (T2): interface only. Instantiation and enrichment
 * happen in the discovery adapters and application use cases (blocks T4/T5).
 */
export interface Skill {
  readonly identity: SkillId;
  readonly name: string;
  readonly description?: string;
  readonly origin: SkillOrigin;
  readonly baseDir: string;
  readonly skillMdPath: string;
  readonly policy: ActivationPolicy;
  readonly matchRule?: MatchRule;
  readonly disableModelInvocation?: boolean;
}
