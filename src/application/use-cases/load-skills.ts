import type { Skill } from "../../domain/entities/skill.ts";
import type { SkillContent } from "../ports/skill-content.port.ts";
import type { PromptInjectorPort } from "../ports/prompt-injector.port.ts";
import type { SkillCatalogPort } from "../ports/skill-catalog.port.ts";
import type { SkillContentPort } from "../ports/skill-content.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * LoadedSkill — a skill ready for injection, with its read result.
 */
export interface LoadedSkill {
  readonly skill: Skill;
  readonly content: SkillContent;
  readonly reason: string;
}

/**
 * LoadSkills — use case: read selected skills' SKILL.md and prepare injection.
 */
export class LoadSkills {
  constructor(
    private readonly catalog: SkillCatalogPort,
    private readonly content: SkillContentPort,
    private readonly injector: PromptInjectorPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    skills: readonly Skill[],
    reasonFor: (skill: Skill) => string,
  ): Promise<readonly LoadedSkill[]> {
    const loaded: LoadedSkill[] = [];
    for (const skill of skills) {
      const content = await this.content.readSkill(skill);
      if (content.readError) {
        this.logger.warn(
          `skipping skill ${skill.identity.name}: ${content.readError}`,
        );
        continue;
      }
      loaded.push({ skill, content, reason: reasonFor(skill) });
    }
    await this.injector.inject(
      loaded.map((l) => ({
        skill: l.skill,
        content: l.content,
        reason: l.reason,
      })),
    );
    this.logger.debug(`loaded ${loaded.length} skills`);
    return loaded;
  }
}
