import type { Skill } from "../../domain/entities/skill.ts";

/**
 * PiInventorySkill — the shape of one record exposed by Pi in
 * `event.systemPromptOptions.skills` (Pi Skill Inventory, authoritative).
 *
 * Defined here (not in an adapter) so the application-layer port can declare
 * per-invocation data without importing infrastructure.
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
 * SkillCatalogPort — abstraction over skill discovery sources.
 *
 * The application layer orchestrates discovery through this port; concrete
 * implementations live in the outbound adapters (Pi Skill Inventory, Gentle
 * Shell Registry). No infrastructure imports here.
 */
export interface SkillCatalogPort {
  /**
   * Discover all skills available in the current runtime context.
   *
   * `cwd` anchors project-relative skill roots; when omitted, the adapter's
   * configured cwd is used (P1.10: per-session cwd, not frozen process.cwd()).
   *
   * `piSkills` carries the current event's Pi Skill Inventory records (R1:
   * per-invocation data, not shared mutable state). When omitted, the adapter
   * uses no inventory records (e.g. non-Pi hosts).
   */
  discover(
    cwd?: string,
    piSkills?: readonly PiInventorySkill[],
    isProjectTrusted?: () => boolean,
  ): Promise<readonly Skill[]>;
}
