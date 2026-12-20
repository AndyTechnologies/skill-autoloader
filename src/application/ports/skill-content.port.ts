import type { Skill } from "../../domain/entities/skill.ts";

/**
 * SkillContent — the result of reading a skill's SKILL.md instruction file.
 */
export interface SkillContent {
  readonly identity: string;
  readonly skillMdPath: string;
  readonly baseDir: string;
  readonly content: string;
  readonly size: number;
  readonly readError?: string;
}

/**
 * SkillContentPort — abstraction over reading skill instruction files.
 */
export interface SkillContentPort {
  /**
   * Read and normalize a single skill's SKILL.md (frontmatter stripped).
   * Never throws for a missing/unreadable file: report via readError instead.
   */
  readSkill(skill: Skill): Promise<SkillContent>;
}
