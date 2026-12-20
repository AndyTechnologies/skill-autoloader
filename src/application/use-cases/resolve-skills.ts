import type { Skill } from "../../domain/entities/skill.ts";
import type { SkillId } from "../../domain/value-objects/skill-id.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import type { MatchRule } from "../../domain/value-objects/match-rule.ts";
import type { SkillCatalogPort } from "../ports/skill-catalog.port.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * ResolvedSkill — a skill together with its resolved activation policy.
 */
export interface ResolvedSkill {
  readonly skill: Skill;
  readonly policy: ActivationPolicy;
  readonly policySource: "configured" | "default";
  readonly matchRule?: MatchRule;
  readonly reason: string;
}

/**
 * ResolveSkills — use case: resolve the effective activation policy for every
 * discovered skill using configured policies and the default policy.
 */
export class ResolveSkills {
  constructor(
    private readonly catalog: SkillCatalogPort,
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(defaultPolicy: ActivationPolicy): Promise<readonly ResolvedSkill[]> {
    const skills = await this.catalog.discover();
    const cfg = await this.config.read();
    const resolved: ResolvedSkill[] = [];
    for (const skill of skills) {
      const configured = cfg.skills[skill.identity.name]; // placeholder; identity keyed properly in T3
      const policy = configured?.policy ?? defaultPolicy;
      const source = configured ? "configured" : "default";
      resolved.push({
        skill,
        policy,
        policySource: source,
        matchRule: configured?.matchRule,
        reason: source === "configured" ? "user-configured policy" : "default policy",
      });
    }
    this.logger.debug(`resolved ${resolved.length} skills`);
    return resolved;
  }
}
