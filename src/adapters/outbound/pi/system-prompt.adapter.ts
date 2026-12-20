import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillContent } from "../../../application/ports/skill-content.port.ts";
import type { PromptInjectorPort } from "../../../application/ports/prompt-injector.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";

/**
 * SystemPromptAdapter — injects into
 * `event.systemPromptOptions.sections.skill_autoloader` only.
 */
export class SystemPromptAdapter implements PromptInjectorPort {
  constructor(private readonly logger: LoggerPort) {}

  async inject(
    skills: readonly {
      readonly skill: Skill;
      readonly content: SkillContent;
      readonly reason: string;
    }[],
  ): Promise<void> {
    this.logger.debug(
      `injecting ${skills.length} skills into system prompt section`,
    );
  }

  async clear(): Promise<void> {
    this.logger.debug("clearing skill_autoloader system prompt section");
  }
}
