import type { Skill } from "../../domain/entities/skill.ts";
import type { SkillCatalogPort } from "../ports/skill-catalog.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";
import type { PiInventorySkill } from "../ports/skill-catalog.port.ts";

/**
 * DiscoverSkills — use case: enumerate all skills from configured catalogs.
 */
export class DiscoverSkills {
  constructor(
    private readonly catalog: SkillCatalogPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    cwd?: string,
    piSkills?: readonly PiInventorySkill[],
    isProjectTrusted?: () => boolean,
  ): Promise<readonly Skill[]> {
    const skills = await this.catalog.discover(cwd, piSkills, isProjectTrusted);
    this.logger.debug(`discovered ${skills.length} skills`);
    return skills;
  }
}
