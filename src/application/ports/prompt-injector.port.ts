import type { Skill } from "../../domain/entities/skill.ts";
import type { SkillContent } from "../ports/skill-content.port.ts";

/**
 * PromptInjectorPort — abstraction over Pi system-prompt injection.
 *
 * Only `event.systemPromptOptions.sections.skill_autoloader` is touched; the
 * system prompt itself is never replaced.
 */
export interface PromptInjectorPort {
  /**
   * Inject the selected skills' instructions into the system prompt section.
   */
  inject(
    skills: readonly {
      readonly skill: Skill;
      readonly content: SkillContent;
      readonly reason: string;
    }[],
  ): Promise<void>;
  /**
   * Remove only the skill_autoloader section when no skills are selected.
   */
  clear(): Promise<void>;
}
