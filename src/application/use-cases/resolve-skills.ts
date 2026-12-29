import type { Skill } from "../../domain/entities/skill.ts";
import { skillIdToString } from "../../domain/value-objects/skill-id.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import { DEFAULT_ACTIVATION_POLICY } from "../../domain/value-objects/activation-policy.ts";
import type {
  MatchRule,
  DisableModelInvocation,
} from "../../domain/value-objects/match-rule.ts";
import { shouldBlockAutoInvocation } from "../../domain/value-objects/match-rule.ts";
import { PolicyResolver } from "../../domain/services/policy-resolver.ts";
import type { SkillCatalogPort } from "../ports/skill-catalog.port.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";
import type { PiInventorySkill } from "../ports/skill-catalog.port.ts";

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
 * Mapea un valor booleano opcional (configuración de la skill o skill
 * descubierta) al tipo discriminado `DisableModelInvocation` para poder
 * reutilizar `shouldBlockAutoInvocation` como única implementación del
 * contrato "enabled || invalid" (P1.5 fail-closed).
 *
 * `true` → `enabled`, `false` → `disabled`, ausencia → `absent`. Nunca
 * produce `invalid`: ese caso solo surge al parsear el frontmatter del
 * SKILL.md en el adaptador de registro (P2.7).
 */
function toDisableModelInvocation(
  value: boolean | undefined,
): DisableModelInvocation {
  if (value === true) return { kind: "enabled" };
  if (value === false) return { kind: "disabled" };
  return { kind: "absent" };
}

/**
 * ResolveSkills — use case: resolve the effective activation policy for every
 * discovered skill using configured policies and the default policy (S6).
 *
 * Each skill is keyed by its canonical identity string
 * (`name:scope:source`) so configuration lookups match real skill identity.
 * Policy resolution delegates to the domain `PolicyResolver`, which applies
 * the configured-over-default precedence and the `disable-model-invocation`
 * guard.
 *
 * R1/R3: `piSkills` and `isProjectTrusted` are passed per-invocation — no
 * shared mutable state.
 */
export class ResolveSkills {
  constructor(
    private readonly catalog: SkillCatalogPort,
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    defaultPolicy: ActivationPolicy = DEFAULT_ACTIVATION_POLICY,
    cwd?: string,
    piSkills?: readonly PiInventorySkill[],
    isProjectTrusted?: () => boolean,
  ): Promise<readonly ResolvedSkill[]> {
    const skills = await this.catalog.discover(cwd, piSkills, isProjectTrusted);
    const cfg = await this.config.read();
    const resolver = new PolicyResolver();
    // The persisted config's defaultPolicy wins when present; otherwise the
    // caller-supplied default, which itself defaults to `optional` (S6 rule 2).
    const effectiveDefault = cfg.defaultPolicy ?? defaultPolicy;
    const resolved: ResolvedSkill[] = [];
    for (const skill of skills) {
      const identityString = skillIdToString(skill.identity);
      const configured = cfg.skills[identityString];
      const resolution = resolver.resolvePolicy(skill.identity, {
        configured: configured?.policy,
        defaultPolicy: effectiveDefault,
        matchRule: configured?.matchRule,
        // P1.5: disableModelInvocation se propaga desde cualquiera de las dos
        // fuentes (configuración de la skill o skill descubierta). Cada booleano
        // se mapea a `DisableModelInvocation` y se evalúa con
        // `shouldBlockAutoInvocation`, la única implementación del contrato
        // "enabled || invalid" (fail-closed): no hay una segunda lógica de
        // bloqueo aparte del helper.
        disableModelInvocation:
          shouldBlockAutoInvocation(
            toDisableModelInvocation(configured?.disableModelInvocation),
          ) ||
          shouldBlockAutoInvocation(
            toDisableModelInvocation(skill.disableModelInvocation),
          ),
      });
      resolved.push({
        skill,
        policy: resolution.policy,
        policySource: resolution.source,
        matchRule: resolution.matchRule,
        reason: resolution.reason,
      });
    }
    this.logger.debug(`resolved ${resolved.length} skills`);
    return resolved;
  }
}
