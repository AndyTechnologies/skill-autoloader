import type { Skill } from "../../domain/entities/skill.ts";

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
   * `cwd` anchors project-relative skill roots; when omitted, the adapter's
   * configured cwd is used (P1.10: per-session cwd, not frozen process.cwd()).
   */
  discover(cwd?: string): Promise<readonly Skill[]>;
}
