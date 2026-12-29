/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { ResolveSkills } from "../../../src/application/use-cases/resolve-skills.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";
import { skillIdToString } from "../../../src/domain/value-objects/skill-id.ts";
import type { AutoLoaderConfig } from "../../../src/application/ports/config-repository.port.ts";
import type { SkillCatalogPort } from "../../../src/application/ports/skill-catalog.port.ts";
import type { ConfigRepositoryPort } from "../../../src/application/ports/config-repository.port.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";

function makeSkill(name: string): Skill {
  return {
    identity: { name, scope: "user", source: "pi" },
    name,
    origin: "pi",
    baseDir: `/skills/${name}`,
    skillMdPath: `/skills/${name}/SKILL.md`,
    policy: "optional",
  };
}

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

class FakeCatalog implements SkillCatalogPort {
  constructor(private readonly skills: readonly Skill[]) {}

  async discover(): Promise<readonly Skill[]> {
    return this.skills;
  }
}

class FakeConfigRepository implements ConfigRepositoryPort {
  constructor(private readonly config: AutoLoaderConfig) {}

  async read(): Promise<AutoLoaderConfig> {
    return this.config;
  }

  async reset(): Promise<void> {
    return;
  }

  async update<T>(
    mutator: (
      config: Readonly<AutoLoaderConfig>,
    ) =>
      | Promise<{ readonly config: AutoLoaderConfig; readonly result: T }>
      | { readonly config: AutoLoaderConfig; readonly result: T },
  ): Promise<{ readonly config: AutoLoaderConfig; readonly result: T }> {
    const next = await mutator(this.config);
    return next;
  }

  async initializeIfMissing(
    _defaultConfig: AutoLoaderConfig,
  ): Promise<{ readonly created: boolean }> {
    return { created: false };
  }
}

function baseConfig(skills: AutoLoaderConfig["skills"]): AutoLoaderConfig {
  return {
    schemaVersion: 1,
    onboarding: { completed: false, dismissed: false },
    defaultPolicy: "optional",
    skills,
    preferences: { showLoadNotifications: true },
  };
}

describe("ResolveSkills", () => {
  it("resolves an empty catalog to an empty list", async () => {
    const useCase = new ResolveSkills(
      new FakeCatalog([]),
      new FakeConfigRepository(baseConfig({})),
      logger,
    );
    const resolved = await useCase.execute();
    expect(resolved).toEqual([]);
  });

  it("looks up skills by canonical skillIdToString key", async () => {
    const rust = makeSkill("rust-development");
    const go = makeSkill("go-modules");
    const config = baseConfig({
      [skillIdToString(rust.identity)]: {
        identity: skillIdToString(rust.identity),
        policy: "always",
      },
    });
    const useCase = new ResolveSkills(
      new FakeCatalog([rust, go]),
      new FakeConfigRepository(config),
      logger,
    );
    const resolved = await useCase.execute();
    const byId = Object.fromEntries(
      resolved.map((r) => [skillIdToString(r.skill.identity), r]),
    );
    expect(byId["rust-development:user:pi"]!.policy).toBe("always");
    expect(byId["rust-development:user:pi"]!.policySource).toBe("configured");
    expect(byId["go-modules:user:pi"]!.policy).toBe("optional");
    expect(byId["go-modules:user:pi"]!.policySource).toBe("default");
  });

  it("applies the configured default policy from the persisted config", async () => {
    const rust = makeSkill("rust-development");
    const config: AutoLoaderConfig = {
      ...baseConfig({}),
      defaultPolicy: "match",
    };
    const useCase = new ResolveSkills(
      new FakeCatalog([rust]),
      new FakeConfigRepository(config),
      logger,
    );
    const resolved = await useCase.execute();
    expect(resolved).toHaveLength(1);
    expect(resolved[0]!.policy).toBe("match");
    expect(resolved[0]!.policySource).toBe("default");
  });

  it("passes the match rule through and keeps a reason per skill", async () => {
    const rust = makeSkill("rust-development");
    const config = baseConfig({
      [skillIdToString(rust.identity)]: {
        identity: skillIdToString(rust.identity),
        policy: "match",
        matchRule: {
          mode: "any",
          promptTerms: ["rust"],
          extensions: [],
          pathGlobs: [],
        },
      },
    });
    const useCase = new ResolveSkills(
      new FakeCatalog([rust]),
      new FakeConfigRepository(config),
      logger,
    );
    const resolved = await useCase.execute();
    expect(resolved).toHaveLength(1);
    expect(resolved[0]!.matchRule?.mode).toBe("any");
    expect(resolved[0]!.matchRule?.promptTerms).toEqual(["rust"]);
    expect(resolved[0]!.policySource).toBe("configured");
    expect(resolved[0]!.reason).toContain("rust-development");
  });
});

/* eslint-enable */
