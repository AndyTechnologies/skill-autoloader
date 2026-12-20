import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillContent } from "../../../application/ports/skill-content.port.ts";
import type { SkillContentPort } from "../../../application/ports/skill-content.port.ts";

/**
 * FilesystemSkillContentReader — reads SKILL.md and strips YAML frontmatter.
 */
export class FilesystemSkillContentReader implements SkillContentPort {
  async readSkill(_skill: Skill): Promise<SkillContent> {
    return {
      identity: "",
      skillMdPath: "",
      baseDir: "",
      content: "",
      size: 0,
    };
  }
}
