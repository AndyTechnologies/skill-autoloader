import type { SkillId } from "../../domain/value-objects/skill-id.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import type { MatchRule } from "../../domain/value-objects/match-rule.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { SkillConfig } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";
import { validateMatchRule } from "../../domain/value-objects/match-rule.ts";

/**
 * ManageSkillPolicy — use case: update the activation policy of a single skill.
 *
 * Reads the existing configuration, modifies only the fields corresponding to
 * the arguments, and preserves everything else (matchRule, disableModelInvocation,
 * and any other skill-level metadata). Passing `undefined` for `matchRule`
 * explicitly deletes an existing match rule.
 */
export class ManageSkillPolicy {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    identity: SkillId,
    policy: ActivationPolicy,
    matchRule?: MatchRule | undefined,
  ): Promise<void> {
    const cfg = await this.config.read();
    const key = `${identity.name}:${identity.scope}:${identity.source}`;
    const existing = cfg.skills[key];

    // Determine the effective matchRule:
    // - explicit `undefined` deletes an existing rule;
    // - a provided rule replaces the existing one (after validation);
    // - absent argument keeps the existing rule.
    let effectiveMatchRule: MatchRule | undefined;
    if (matchRule !== undefined) {
      validateMatchRule(matchRule);
      effectiveMatchRule = matchRule;
    } else if (existing?.matchRule !== undefined) {
      effectiveMatchRule = existing.matchRule;
    }

    const next: SkillConfig = {
      identity: key,
      policy,
      ...(effectiveMatchRule !== undefined
        ? { matchRule: effectiveMatchRule }
        : {}),
      ...(existing?.disableModelInvocation !== undefined
        ? { disableModelInvocation: existing.disableModelInvocation }
        : {}),
    };
    cfg.skills[key] = next;
    await this.config.write(cfg);
    this.logger.info(`policy updated for ${key}: ${policy}`);
  }
}
