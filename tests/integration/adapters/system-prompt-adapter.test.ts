/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { PiSystemPromptAdapter } from "../../../src/adapters/inbound/pi/system-prompt.adapter.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";
import type { SkillContent } from "../../../src/application/ports/skill-content.port.ts";

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const skill: Skill = {
  identity: { name: "rust-development", scope: "user", source: "pi" },
  name: "rust-development",
  origin: "pi",
  baseDir: "/home/agent/skills/rust-development",
  skillMdPath: "/home/agent/skills/rust-development/SKILL.md",
  policy: "always",
};

const content: SkillContent = {
  identity: "rust-development:user:pi",
  skillMdPath: "/home/agent/skills/rust-development/SKILL.md",
  baseDir: "/home/agent/skills/rust-development",
  content: "# Rust",
  size: 6,
};

describe("PiSystemPromptAdapter", () => {
  it("injects only into the skill_autoloader section", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = { other: "keep me" };
    await adapter.inject(sections, [
      { skill, content, reason: "matched prompt terms" },
    ]);

    expect(sections.skill_autoloader).toBeDefined();
    expect(sections.skill_autoloader).toContain("# Skill: rust-development");
    expect(sections.skill_autoloader).toContain("- origin: pi");
    expect(sections.skill_autoloader).toContain(
      "- activation reason: matched prompt terms",
    );
    expect(sections.skill_autoloader).toContain(
      "- baseDir: /home/agent/skills/rust-development",
    );
    expect(sections.skill_autoloader).toContain("# Rust");
    expect(sections.other).toBe("keep me");
    expect(Object.keys(sections)).toEqual(["other", "skill_autoloader"]);
  });

  it("clears only its own section", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = { other: "keep me" };
    await adapter.inject(sections, [{ skill, content, reason: "r" }]);
    await adapter.clear(sections);

    expect(sections.skill_autoloader).toBeUndefined();
    expect(sections.other).toBe("keep me");
  });

  it("removes only its own section when no skills are selected", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = { other: "keep me" };
    await adapter.inject(sections, [{ skill, content, reason: "r" }]);
    await adapter.inject(sections, []);

    expect(sections.skill_autoloader).toBeUndefined();
    expect(sections.other).toBe("keep me");
  });

  it("injects without requiring bound sections (no shared state)", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = {};
    // Should not throw — sections are passed per-invocation
    await adapter.inject(sections, [{ skill, content, reason: "r" }]);

    expect(sections.skill_autoloader).toBeDefined();
  });
});

/* eslint-enable */
