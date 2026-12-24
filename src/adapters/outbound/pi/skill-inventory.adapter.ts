import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../../../application/ports/skill-catalog.port.ts";
import type { PiInventorySkill } from "../../../application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import { DEFAULT_ACTIVATION_POLICY } from "../../../domain/value-objects/activation-policy.ts";
import { dirname } from "node:path";

/**
 * DiscoveredSkill — a domain `Skill` with discovery metadata preserved on the
 * object, so consumers can distinguish user skills, project skills, package
 * skills and disable-model-invocation skills.
 *
 * The metadata lives beyond the `Skill` interface (the domain layer keeps no
 * discovery concerns) but is carried on every skill returned by the discovery
 * adapters: `sourceScope` (user/project/temporary), `sourceOrigin`
 * (package/top-level), `disableModelInvocation` from the skill frontmatter,
 * and `source` (raw source string reported by the inventory).
 */
export interface DiscoveredSkill extends Skill {
  readonly disableModelInvocation: boolean;
  readonly sourceScope: string;
  readonly sourceOrigin: "package" | "top-level";
  readonly source: string;
}

/**
 * PiSkillInventoryAdapter — discovers skills from `event.systemPromptOptions.skills`,
 * the Pi Skill Inventory (authoritative source, S4/S5).
 *
 * Each inventory record maps to a domain `Skill`:
 *   - identity: `name:scope:source` (scope from the inventory record's
 *     source scope, source is always `"pi"`)
 *   - name, description, origin `"pi"`
 *   - baseDir: skill base directory
 *   - skillMdPath: absolute path to the skill's SKILL.md
 *   - policy: `optional` until the configuration layer resolves it (S6)
 *   - matchRule: none — the Pi inventory carries no match rules
 *
 * R1: no shared mutable state. Inventory records are passed per-invocation
 * to `discover()` rather than stored on the adapter via `setPiSkills()`.
 */
export class PiSkillInventoryAdapter implements SkillCatalogPort {
  constructor(private readonly logger: LoggerPort) {}

  /**
   * Discovers skills from the provided Pi inventory records (one invocation,
   * one set of records — no cross-invocation state).
   */
  async discover(
    _cwd?: string,
    piSkills: readonly PiInventorySkill[] = [],
  ): Promise<readonly Skill[]> {
    this.logger.debug(
      `discovering skills from pi inventory (${piSkills.length} records)`,
    );
    const skills: DiscoveredSkill[] = [];
    for (const record of piSkills) {
      const sourceInfo = record.sourceInfo;
      const scope = sourceInfo?.scope ?? "user";
      const identity = { name: record.name, scope, source: "pi" };
      const baseDir =
        record.baseDir ?? sourceInfo?.baseDir ?? dirname(record.filePath);
      skills.push({
        identity,
        name: record.name,
        description: record.description,
        origin: "pi",
        baseDir,
        skillMdPath: record.filePath,
        policy: DEFAULT_ACTIVATION_POLICY,
        matchRule: undefined,
        disableModelInvocation: record.disableModelInvocation === true,
        sourceScope: scope,
        sourceOrigin: sourceInfo?.origin ?? "top-level",
        source: sourceInfo?.source ?? "pi",
      });
    }
    await Promise.resolve();
    return skills;
  }
}
