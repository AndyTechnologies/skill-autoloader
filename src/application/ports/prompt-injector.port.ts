import type { Skill } from "../../domain/entities/skill.ts";
import type { SkillContent } from "../ports/skill-content.port.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";

/**
 * PromptInjectorPort — abstraction over Pi system-prompt injection.
 *
 * Only `event.systemPromptOptions.sections.skill_autoloader` is touched; the
 * system prompt itself is never replaced.
 *
 * R3: no shared mutable state. `sections` is passed per-invocation to
 * `inject()`/`clear()` rather than stored via `bindSections()`.
 */
export interface PromptInjectorPort {
  /**
   * Inject the selected skills' instructions into the system prompt section.
   *
   * `sections` is the mutable sections map of the current `before_agent_start`
   * event. `skills` are the skills to inject for this invocation only.
   */
  inject(
    sections: Record<string, string>,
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
  clear(sections: Record<string, string>): Promise<void>;
}
