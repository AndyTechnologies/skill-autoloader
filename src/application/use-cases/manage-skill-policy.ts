import type { SkillId } from "../../domain/value-objects/skill-id.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import type { MatchRule } from "../../domain/value-objects/match-rule.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * ManageSkillPolicy — use case: update the activation policy of a single skill.
 */
export class ManageSkillPolicy {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    identity: SkillId,
    policy: ActivationPolicy,
    matchRule?: MatchRule,
  ): Promise<void> {
    const cfg = await this.config.read();
    const key = `${identity.name}:${identity.scope}:${identity.source}`;
    cfg.skills[key] = {
      identity: key,
      policy,
      ...(matchRule ? { matchRule } : {}),
    };
    await this.config.write(cfg);
    this.logger.info(`policy updated for ${key}: ${policy}`);
  }
}
