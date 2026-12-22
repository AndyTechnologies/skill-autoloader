import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillContent } from "../../../application/ports/skill-content.port.ts";
import type { PromptInjectorPort } from "../../../application/ports/prompt-injector.port.ts";
import type { ActivationPolicy } from "../../../domain/value-objects/activation-policy.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import { skillIdToString } from "../../../domain/value-objects/skill-id.ts";

/**
 * Injected skill record — the shape passed to `inject`.
 * Carries the effective resolved policy (not the discovery default), so the
 * prompt injector can display the actual activation policy that the use case
 * resolved (P2.1).
 */
export type InjectedSkill = {
  readonly skill: Skill;
  readonly content: SkillContent;
  readonly reason: string;
  readonly effectivePolicy: ActivationPolicy;
};

/**
 * PiSystemPromptAdapter — injects loaded skills into the Pi system prompt
 * exclusively via `event.systemPromptOptions.sections.skill_autoloader` (S4).
 *
 * The `before_agent_start` inbound adapter binds the current event's mutable
 * sections via `bindSections()` before calling `inject()`/`clear()` (the port
 * exposes no event parameter, so per-event state is handed in explicitly).
 *
 * Never touches `systemPrompt`, `forceSystemPrompt` or `appendSystemPrompt`;
 * never rewrites gentle-shell instructions or other extensions' sections —
 * only the `skill_autoloader` key is set or removed.
 */
export class PiSystemPromptAdapter implements PromptInjectorPort {
  private sections: Record<string, string> | null = null;
  private readonly logger: LoggerPort;

  constructor(logger: LoggerPort) {
    this.logger = logger;
  }

  /**
   * Binds the mutable prompt sections of the current `before_agent_start`
   * event. Called by the Pi inbound adapter before each inject/clear pass.
   */
  bindSections(sections: Record<string, string>): void {
    this.sections = sections;
  }

  async inject(skills: readonly InjectedSkill[]): Promise<void> {
    this.ensureSections();
    if (skills.length === 0) {
      // No skills selected: remove only the skill_autoloader section.
      delete this.sections!.skill_autoloader;
      this.logger.debug(
        "removed skill_autoloader section (no skills selected)",
      );
      return;
    }
    this.sections!.skill_autoloader = buildInstructions(skills);
    this.logger.debug(
      `injected ${skills.length} skill(s) into skill_autoloader section`,
    );
  }

  async clear(): Promise<void> {
    if (this.sections) {
      delete this.sections.skill_autoloader;
      this.logger.debug("cleared skill_autoloader section");
    }
  }

  private ensureSections(): void {
    if (!this.sections) {
      throw new Error(
        "PiSystemPromptAdapter: no system prompt sections bound; call bindSections before inject",
      );
    }
  }
}

/**
 * Build the `skill_autoloader` section text. Every loaded skill is identified
 * by origin, activation reason and baseDir, and its full (unsummarized)
 * SKILL.md instruction content is preserved (S4/S9).
 *
 * The code fence uses enough backticks to never be terminated by the skill
 * content itself (P2.2): if the content contains triple backticks, a 4-backtick
 * fence is used, and so on. Nested code blocks are preserved intact.
 */
function buildInstructions(skills: readonly InjectedSkill[]): string {
  const lines: string[] = [];
  lines.push("# skill-autoloader — loaded skills");
  lines.push("");
  lines.push(
    "The following skills are active for this agent start. Each skill is identified by its origin, activation reason and base directory.",
  );
  lines.push("");

  for (const { skill, content, reason, effectivePolicy } of skills) {
    const fenceSize = maxBacktickRun(content.content) + 1;
    const fence = "`".repeat(Math.max(fenceSize, 3));
    lines.push(`# Skill: ${skill.identity.name}`);
    lines.push(`- origin: ${skill.origin}`);
    lines.push(`- policy: ${effectivePolicy}`);
    lines.push(`- activation reason: ${reason}`);
    lines.push(`- baseDir: ${skill.baseDir}`);
    lines.push(`- path: ${skill.skillMdPath}`);
    lines.push(`- content size: ${content.size} characters`);
    lines.push("");
    lines.push("## Instructions");
    lines.push(fence);
    lines.push(content.content);
    lines.push(fence);
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Returns the length of the longest run of consecutive backtick characters in
 * `text`. Used to size the code fence so skill content never terminates it
 * prematurely (P2.2).
 */
function maxBacktickRun(text: string): number {
  let max = 0;
  let run = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === "`") {
      run += 1;
      if (run > max) {
        max = run;
      }
    } else {
      run = 0;
    }
  }
  return max;
}
