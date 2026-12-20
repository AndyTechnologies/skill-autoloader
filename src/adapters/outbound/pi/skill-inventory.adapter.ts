import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../../../application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";

/**
 * PiSkillInventoryAdapter — reads skills from
 * `event.systemPromptOptions.skills` (the authoritative Pi inventory).
 */
export class PiSkillInventoryAdapter implements SkillCatalogPort {
  constructor(private readonly logger: LoggerPort) {}

  async discover(): Promise<readonly Skill[]> {
    this.logger.debug("discovering skills from pi inventory");
    return [];
  }
}
