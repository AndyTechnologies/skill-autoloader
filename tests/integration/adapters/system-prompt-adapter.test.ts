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
      {
        skill,
        content,
        reason: "matched prompt terms",
        effectivePolicy: "optional",
      },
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
    await adapter.inject(sections, [
      { skill, content, reason: "r", effectivePolicy: "optional" },
    ]);
    await adapter.clear(sections);

    expect(sections.skill_autoloader).toBeUndefined();
    expect(sections.other).toBe("keep me");
  });

  it("removes only its own section when no skills are selected", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = { other: "keep me" };
    await adapter.inject(sections, [
      { skill, content, reason: "r", effectivePolicy: "optional" },
    ]);
    await adapter.inject(sections, []);

    expect(sections.skill_autoloader).toBeUndefined();
    expect(sections.other).toBe("keep me");
  });

  it("injects without requiring bound sections (no shared state)", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = {};
    // Should not throw — sections are passed per-invocation
    await adapter.inject(sections, [
      { skill, content, reason: "r", effectivePolicy: "optional" },
    ]);

    expect(sections.skill_autoloader).toBeDefined();
  });

  it("P2.1: effectivePolicy appears in the injected prompt", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = {};

    const skillsWithPolicies = [
      {
        skill,
        content,
        reason: "matched prompt terms",
        effectivePolicy: "always" as const,
      },
      {
        skill: {
          ...skill,
          name: "skill-optional",
          identity: { ...skill.identity, name: "skill-optional" },
        },
        content: { ...content, identity: "skill-optional:user:pi" },
        reason: "matched extensions",
        effectivePolicy: "optional" as const,
      },
      {
        skill: {
          ...skill,
          name: "skill-disabled",
          identity: { ...skill.identity, name: "skill-disabled" },
        },
        content: { ...content, identity: "skill-disabled:user:pi" },
        reason: "matched path globs",
        effectivePolicy: "disabled" as const,
      },
    ];

    await adapter.inject(sections, skillsWithPolicies);

    const prompt = sections.skill_autoloader;
    expect(prompt).toBeDefined();
    expect(prompt!).toContain("- policy: always");
    expect(prompt!).toContain("- policy: optional");
    expect(prompt!).toContain("- policy: disabled");

    // Each skill's effectivePolicy should appear in its section
    const rustSection = prompt!
      .split("# Skill: rust-development\n")[1]!
      .split("\n## Instructions")[0];
    const optionalSection = prompt!
      .split("# Skill: skill-optional\n")[1]!
      .split("\n## Instructions")[0];
    const disabledSection = prompt!
      .split("# Skill: skill-disabled\n")[1]!
      .split("\n## Instructions")[0];

    expect(rustSection).toContain("- policy: always");
    expect(optionalSection).toContain("- policy: optional");
    expect(disabledSection).toContain("- policy: disabled");
  });

  it("P2.1: effectivePolicy overrides skill.policy in the prompt", async () => {
    const adapter = new PiSystemPromptAdapter(logger);
    const sections: Record<string, string> = {};

    // skill.policy is "always" but effectivePolicy is "disabled"
    await adapter.inject(sections, [
      { skill, content, reason: "test", effectivePolicy: "disabled" },
    ]);

    expect(sections.skill_autoloader).toContain("- policy: disabled");
    expect(sections.skill_autoloader).not.toContain("- policy: always");
  });
});
