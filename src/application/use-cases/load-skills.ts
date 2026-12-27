import type { Skill } from "../../domain/entities/skill.ts";
import type { SkillContent } from "../ports/skill-content.port.ts";
import type { PromptInjectorPort } from "../ports/prompt-injector.port.ts";
import type { SkillCatalogPort } from "../ports/skill-catalog.port.ts";
import type { SkillContentPort } from "../ports/skill-content.port.ts";
import type { InteractionPort } from "../ports/interaction.port.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import type { Preferences } from "../../domain/value-objects/autoloader-config.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * LoadedSkill — a skill ready for injection, with its read result.
 */
export interface LoadedSkill {
  readonly skill: Skill;
  readonly content: SkillContent;
  readonly reason: string;
  readonly effectivePolicy: ActivationPolicy;
}

/**
 * LoadSkills — use case: read selected skills' SKILL.md and prepare injection.
 *
 * R4: `showLoadNotifications` preference controls whether a notification is
 * shown via `InteractionPort.notify()` when skills are loaded.
 */
export class LoadSkills {
  constructor(
    private readonly catalog: SkillCatalogPort,
    private readonly content: SkillContentPort,
    private readonly injector: PromptInjectorPort,
    private readonly logger: LoggerPort,
    private readonly getPreferences: () => Promise<Preferences>,
  ) {}

  async execute(
    sections: Record<string, string>,
    skills: readonly Skill[],
    reasonFor: (skill: Skill) => {
      reason: string;
      effectivePolicy: ActivationPolicy;
    },
    interaction?: InteractionPort,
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
      const resolution = reasonFor(skill);
      loaded.push({
        skill,
        content,
        reason: resolution.reason,
        effectivePolicy: resolution.effectivePolicy,
      });
    }
    await this.injector.inject(
      sections,
      loaded.map((l) => ({
        skill: l.skill,
        content: l.content,
        reason: l.reason,
        effectivePolicy: l.effectivePolicy,
      })),
    );

    // R4: showLoadNotifications — when enabled, notify via InteractionPort
    // about loaded skills. Notification failure does not fail skill loading.
    const prefs = await this.getPreferences();
    if (prefs.showLoadNotifications && loaded.length > 0 && interaction) {
      try {
        await interaction.notify({
          message: `skill-autoloader: ${loaded.length} skill(s) loaded`,
          kind: "info",
        });
      } catch {
        // Notification failure is non-fatal: loading continues.
      }
    }

    this.logger.debug(`loaded ${loaded.length} skills`);
    return loaded;
  }
}
