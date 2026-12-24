import type { Skill } from "../../domain/entities/skill.ts";
import type { SkillContent } from "../ports/skill-content.port.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";

/**
 * PromptInjectorPort — abstraction over Pi system-prompt injection.
 *
 * Only `event.systemPromptOptions.sections.skill_autoloader` is touched; the
 * system prompt itself is never replaced.
 */
export interface PromptInjectorPort {
  /**
   * Binds the mutable prompt sections of the current `before_agent_start`
   * event. Called before each `inject`/`clear` pass (the port exposes no
   * event parameter, so per-event state is handed in explicitly).
   */
  bindSections(sections: Record<string, string>): void;

  /**
   * Inject the selected skills' instructions into the system prompt section.
   */
  inject(
    skills: readonly {
      readonly skill: Skill;
      readonly content: SkillContent;
      readonly reason: string;
      readonly effectivePolicy: ActivationPolicy;
    }[],
  ): Promise<void>;
  /**
   * Remove only the skill_autoloader section when no skills are selected.
   */
  clear(): Promise<void>;
}
