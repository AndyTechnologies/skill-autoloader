import type { Skill } from "../../../domain/entities/skill.ts";
import type { SkillContent } from "../../../application/ports/skill-content.port.ts";
import type { SkillContentPort } from "../../../application/ports/skill-content.port.ts";
import { skillIdToString } from "../../../domain/value-objects/skill-id.ts";
import { SkillContentReadError } from "../../../domain/errors/domain-errors.ts";
import { promises as fs, type Stats } from "node:fs";

/**
 * YAML frontmatter marker: a leading `---` block at the very start of the file.
 * Only the frontmatter is stripped; the full instruction content is preserved.
 */
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---/;

/**
 * FilesystemSkillContentReader — reads a skill's SKILL.md, validates it exists
 * and is a regular file, strips only the YAML frontmatter, and associates the
 * absolute path and baseDir with the content (S9).
 *
 * Read failures are reported via `SkillContent.readError`; the skill is never
 * declared loaded (the `LoadSkills` use case skips skills with a read error).
 * This adapter never throws for a missing or unreadable file.
 */
export class FilesystemSkillContentReader implements SkillContentPort {
  async readSkill(skill: Skill): Promise<SkillContent> {
    const identity = skillIdToString(skill.identity);

    let stat;
    try {
      stat = await fs.stat(skill.skillMdPath);
    } catch (err) {
      return this.unreadable(skill, identity, err);
    }
    if (!stat.isFile()) {
      return this.unreadable(
        skill,
        identity,
        new Error(`skill path is not a regular file: ${skill.skillMdPath}`),
      );
    }

    let raw: string;
    try {
      raw = await fs.readFile(skill.skillMdPath, { encoding: "utf8" });
    } catch (err) {
      return this.unreadable(skill, identity, err);
    }

    const content = stripFrontmatter(raw);
    return {
      identity,
      skillMdPath: skill.skillMdPath,
      baseDir: skill.baseDir,
      content,
      size: content.length,
    };
  }

  private unreadable(
    skill: Skill,
    identity: string,
    cause: unknown,
  ): SkillContent {
    const error = new SkillContentReadError(skill.skillMdPath, cause);
    return {
      identity,
      skillMdPath: skill.skillMdPath,
      baseDir: skill.baseDir,
      content: "",
      size: 0,
      readError: error.message,
    };
  }
}

/**
 * Strip ONLY the leading YAML frontmatter block (`--- ... ---` at the start
 * of the file). Everything after the closing marker — including the full
 * instruction content — is preserved unchanged. No summarization, ever.
 */
function stripFrontmatter(markdown: string): string {
  const match = FRONTMATTER_PATTERN.exec(markdown);
  if (!match) {
    return markdown;
  }
  let rest = markdown.slice(match.index + match[0].length);
  if (rest.startsWith("\n")) {
    rest = rest.slice(1);
  }
  return rest;
}
