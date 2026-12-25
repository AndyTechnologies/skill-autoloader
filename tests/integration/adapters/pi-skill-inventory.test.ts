/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { PiSkillInventoryAdapter } from "../../../src/adapters/outbound/pi/skill-inventory.adapter.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";
import type { PiInventorySkill } from "../../../src/application/ports/skill-catalog.port.ts";

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

describe("PiSkillInventoryAdapter", () => {
  it("maps inventory records to domain skills with metadata", async () => {
    const adapter = new PiSkillInventoryAdapter(logger);
    const piSkills: readonly PiInventorySkill[] = [
      {
        name: "rust-development",
        description: "Rust help",
        filePath: "/home/agent/skills/rust-development/SKILL.md",
        baseDir: "/home/agent/skills/rust-development",
        disableModelInvocation: true,
        sourceInfo: {
          path: "/home/agent/skills/rust-development/SKILL.md",
          source: "pi",
          scope: "project",
          origin: "top-level",
          baseDir: "/home/agent/skills/rust-development",
        },
      },
      {
        name: "github-actions",
        filePath: "/home/agent/skills/github-actions/SKILL.md",
      },
    ];
    const skills = await adapter.discover(undefined, piSkills);
    expect(skills).toHaveLength(2);

    const rust = skills[0] as {
      disableModelInvocation: boolean;
      sourceScope: string;
      sourceOrigin: string;
      source: string;
    };
    expect(rust.identity).toEqual({
      name: "rust-development",
      scope: "project",
      source: "pi",
    });
    expect(rust.name).toBe("rust-development");
    expect(rust.description).toBe("Rust help");
    expect(rust.origin).toBe("pi");
    expect(rust.policy).toBe("optional");
    expect(rust.baseDir).toBe("/home/agent/skills/rust-development");
    expect(rust.skillMdPath).toBe(
      "/home/agent/skills/rust-development/SKILL.md",
    );
    expect(rust.disableModelInvocation).toBe(true);
    expect(rust.sourceScope).toBe("project");
    expect(rust.sourceOrigin).toBe("top-level");
    expect(rust.source).toBe("pi");

    const gh = skills[1] as {
      disableModelInvocation: boolean;
      sourceScope: string;
    };
    expect(gh.identity).toEqual({
      name: "github-actions",
      scope: "user",
      source: "pi",
    });
    expect(gh.baseDir).toBe("/home/agent/skills/github-actions");
    expect(gh.disableModelInvocation).toBe(false);
    expect(gh.sourceScope).toBe("user");
  });

  it("falls back baseDir to dirname(filePath)", async () => {
    const adapter = new PiSkillInventoryAdapter(logger);
    const piSkills: readonly PiInventorySkill[] = [
      {
        name: "fallback",
        filePath: "/home/agent/skills/fallback/nested/SKILL.md",
      },
    ];
    const skills = await adapter.discover(undefined, piSkills);
    expect(skills[0].baseDir).toBe("/home/agent/skills/fallback/nested");
  });

  it("returns an empty list for an empty inventory", async () => {
    const adapter = new PiSkillInventoryAdapter(logger);
    expect(await adapter.discover()).toEqual([]);
  });
});

/* eslint-enable */
