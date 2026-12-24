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
 * and any other skill-level metadata).
 *
 * - `clearMatchRule === true` removes the match rule (delete).
 * - `matchRule` provided validates and sets the rule.
 * - neither keeps the existing rule unchanged.
 *
 * `undefined` is never used for both "no change" and "explicit delete":
 * use `clearMatchRule: true` for delete, and omit `clearMatchRule` for "no change".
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
    clearMatchRule?: boolean,
  ): Promise<void> {
    const cfg = await this.config.read();
    const key = `${identity.name}:${identity.scope}:${identity.source}`;
    const existing = cfg.skills[key];

    // Determine the effective matchRule:
    // - clearMatchRule === true → remove matchRule (delete).
    // - matchRule provided → validate and set.
    // - neither → keep existing rule.
    // undefined is never used for both "no change" and "explicit delete".
    let effectiveMatchRule: MatchRule | undefined;
    if (clearMatchRule === true) {
      // Explicit delete: remove the match rule.
      effectiveMatchRule = undefined;
    } else if (matchRule !== undefined) {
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

  /**
   * Update only the MatchRule of a single skill, preserving its current
   * activation policy and all other metadata.
   *
   * - `clearMatchRule === true` removes the match rule (delete).
   * - `matchRule` provided validates and sets the rule.
   * - neither keeps the existing rule unchanged.
   *
   * This avoids overwriting a concurrently-changed policy because it never
   * writes the `policy` field.
   */
  async updateMatchRule(
    identity: SkillId,
    matchRule?: MatchRule | undefined,
    clearMatchRule?: boolean,
  ): Promise<void> {
    const cfg = await this.config.read();
    const key = `${identity.name}:${identity.scope}:${identity.source}`;
    const existing = cfg.skills[key];

    let effectiveMatchRule: MatchRule | undefined;
    if (clearMatchRule === true) {
      effectiveMatchRule = undefined;
    } else if (matchRule !== undefined) {
      validateMatchRule(matchRule);
      effectiveMatchRule = matchRule;
    } else if (existing?.matchRule !== undefined) {
      effectiveMatchRule = existing.matchRule;
    }

    const next: SkillConfig = {
      identity: key,
      policy: existing?.policy ?? "optional",
      ...(effectiveMatchRule !== undefined
        ? { matchRule: effectiveMatchRule }
        : {}),
      ...(existing?.disableModelInvocation !== undefined
        ? { disableModelInvocation: existing.disableModelInvocation }
        : {}),
    };
    cfg.skills[key] = next;
    await this.config.write(cfg);
    this.logger.info(`match rule updated for ${key}`);
  }
}
