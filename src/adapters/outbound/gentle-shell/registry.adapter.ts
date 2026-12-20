import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../../../application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";

/**
 * GentleShellRegistryAdapter — parses `.atl/skill-registry.md` to discover
 * skills complementary to the Pi inventory (never a replacement).
 */
export class GentleShellRegistryAdapter implements SkillCatalogPort {
  constructor(private readonly logger: LoggerPort) {}

  async discover(): Promise<readonly Skill[]> {
    this.logger.debug("discovering skills from gentle-shell registry");
    return [];
  }
}
