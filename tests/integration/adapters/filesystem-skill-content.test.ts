/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import { join, dirname } from "node:path";
import { writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { FilesystemSkillContentReader } from "../../../src/adapters/outbound/filesystem/skill-content.adapter.ts";
import { LoadSkills } from "../../../src/application/use-cases/load-skills.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";
import type { PromptInjectorPort } from "../../../src/application/ports/prompt-injector.port.ts";
import type { InteractionPort } from "../../../src/application/ports/interaction.port.ts";
import type { SkillCatalogPort } from "../../../src/application/ports/skill-catalog.port.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

describe("FilesystemSkillContentReader", () => {
  let dir = "";

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "skill-autoloader-content-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  async function writeSkill(name: string, body: string): Promise<string> {
    const skillDir = join(dir, name);
    await mkdir(skillDir, { recursive: true });
    const path = join(skillDir, "SKILL.md");
    await writeFile(path, body, "utf8");
    return path;
  }

  function skillAt(skillMdPath: string): Skill {
    return {
      identity: { name: "x", scope: "user", source: "pi" },
      name: "x",
      origin: "pi",
      baseDir: dirname(skillMdPath),
      skillMdPath,
      policy: "optional",
    };
  }

  it("strips only the YAML frontmatter", async () => {
    const path = await writeSkill(
      "rust",
      "---\nname: rust\ndescription: Rust help\n---\n\n# Rust Development\n\nBody here.\n",
    );
    const reader = new FilesystemSkillContentReader();
    const content = await reader.readSkill(skillAt(path));
    expect(content.readError).toBeUndefined();
    expect(content.content).not.toContain("name: rust");
    expect(content.content).toContain("# Rust Development");
    expect(content.content).toContain("Body here.");
    expect(content.identity).toBe("x:user:pi");
    expect(content.skillMdPath).toBe(path);
    expect(content.baseDir).toBe(dirname(path));
    expect(content.size).toBe(content.content.length);
  });

  it("preserves files without frontmatter unchanged", async () => {
    const path = await writeSkill("plain", "# Hello\n\njust instructions.\n");
    const reader = new FilesystemSkillContentReader();
    const content = await reader.readSkill(skillAt(path));
    expect(content.readError).toBeUndefined();
    expect(content.content).toBe("# Hello\n\njust instructions.\n");
    expect(content.size).toBe(content.content.length);
  });

  it("keeps malformed frontmatter as regular content", async () => {
    const path = await writeSkill(
      "broken",
      "---\nname: unclosed\n# still content\n",
    );
    const reader = new FilesystemSkillContentReader();
    const content = await reader.readSkill(skillAt(path));
    expect(content.readError).toBeUndefined();
    expect(content.content).toBe("---\nname: unclosed\n# still content\n");
  });

  it("reports unreadable skills via readError and never throws", async () => {
    const reader = new FilesystemSkillContentReader();

    const missing = await reader.readSkill(
      skillAt(join(dir, "missing", "SKILL.md")),
    );
    expect(missing.readError).toBeDefined();
    expect(missing.content).toBe("");
    expect(missing.size).toBe(0);

    await mkdir(join(dir, "is-a-dir", "SKILL.md"), { recursive: true });
    const notAFile = await reader.readSkill(
      skillAt(join(dir, "is-a-dir", "SKILL.md")),
    );
    expect(notAFile.readError).toBeDefined();
    expect(notAFile.readError).toContain("is not a regular file");
    expect(notAFile.content).toBe("");
    expect(notAFile.size).toBe(0);
  });

  it("skills with read errors are never loaded by LoadSkills", async () => {
    const path = await writeSkill("rust", "---\n---\n# Rust\n");
    const reader = new FilesystemSkillContentReader();
    const broken: Skill = {
      ...skillAt(join(dir, "missing", "SKILL.md")),
      name: "broken",
    };
    const catalog: SkillCatalogPort = {
      discover: async () => [broken],
    };
    const injected: unknown[] = [];
    const injector: PromptInjectorPort = {
      inject: async (_sections: any, skills: any) => {
        injected.push(...skills);
      },
      clear: async (_sections: any) => {},
    };
    const interaction: InteractionPort = {
      select: async () => null,
      confirm: async () => false,
      input: async () => null,
      editor: async () => null,
      notify: async () => {},
    };

    const useCase = new LoadSkills(catalog, reader, injector, logger, () =>
      Promise.resolve({
        showLoadNotifications: false,
      }),
    );
    const loaded = await useCase.execute(
      {},
      [broken],
      (s) => ({
        reason: `reason:${s.name}`,
        effectivePolicy: "optional" as const,
      }),
      interaction,
    );
    expect(loaded).toEqual([]);
    expect(injected).toEqual([]);
  });
});

/* eslint-enable */
