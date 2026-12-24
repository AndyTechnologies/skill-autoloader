import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../../../application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import { DEFAULT_ACTIVATION_POLICY } from "../../../domain/value-objects/activation-policy.ts";
import { dirname } from "node:path";

/**
 * PiInventorySkill — the shape of one record exposed by Pi in
 * `event.systemPromptOptions.skills` (Pi Skill Inventory, authoritative).
 * The fields mirror the Pi SDK `Skill`/`SourceInfo` shape without importing
 * the Pi package (the project declares its own minimal typing for it).
 */
export interface PiInventorySkill {
  readonly name: string;
  readonly description?: string;
  readonly filePath: string;
  readonly baseDir?: string;
  readonly disableModelInvocation?: boolean;
  readonly sourceInfo?: {
    readonly path?: string;
    readonly source?: string;
    readonly scope?: "user" | "project" | "temporary";
    readonly origin?: "package" | "top-level";
    readonly baseDir?: string;
  };
}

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
 * The Pi inbound adapter feeds the current event's inventory via
 * `setPiSkills()` before each `discover()` pass (the port exposes no
 * parameters, so per-event data is handed in explicitly).
 */
export class PiSkillInventoryAdapter implements SkillCatalogPort {
  private piSkills: readonly PiInventorySkill[] = [];

  constructor(private readonly logger: LoggerPort) {}

  /**
   * Feeds the inventory from the current `before_agent_start` event.
   * Called by the Pi inbound adapter before each `discover()` pass.
   */
  setPiSkills(skills: readonly PiInventorySkill[]): void {
    this.piSkills = skills;
  }

  async discover(_cwd?: string): Promise<readonly Skill[]> {
    this.logger.debug(
      `discovering skills from pi inventory (${this.piSkills.length} records)`,
    );
    const skills: DiscoveredSkill[] = [];
    for (const record of this.piSkills) {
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
