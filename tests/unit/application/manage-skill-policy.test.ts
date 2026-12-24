import { describe, expect, it } from "bun:test";
import { ManageSkillPolicy } from "../../../src/application/use-cases/manage-skill-policy.ts";
import {
  SkillId,
  skillIdToString,
} from "../../../src/domain/value-objects/skill-id.ts";
import { ActivationPolicy } from "../../../src/domain/value-objects/activation-policy.ts";
import { MatchRule } from "../../../src/domain/value-objects/match-rule.ts";
import { CorruptConfigurationError } from "../../../src/domain/errors/domain-errors.ts";
import { ConfigRepositoryPort } from "../../../src/application/ports/config-repository.port.ts";
import { LoggerPort } from "../../../src/application/ports/logger.port.ts";

function makeLogger(): LoggerPort {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
}

function makeConfigRepository(
  initialConfig: Record<string, any>,
): ConfigRepositoryPort {
  let storedConfig = {
    ...initialConfig,
    skills: { ...(initialConfig.skills ?? {}) },
  };
  return {
    async read(): Promise<AutoLoaderConfig> {
      return {
        schemaVersion: storedConfig.schemaVersion ?? 1,
        onboarding: {
          completed: storedConfig.onboarding?.completed ?? false,
          dismissed: storedConfig.onboarding?.dismissed ?? false,
        },
        defaultPolicy: storedConfig.defaultPolicy ?? "optional",
        skills: { ...storedConfig.skills },
        preferences: {
          showLoadNotifications:
            storedConfig.preferences?.showLoadNotifications ?? true,
          softContextWarningCharacters:
            storedConfig.preferences?.softContextWarningCharacters ?? 50000,
        },
      } as AutoLoaderConfig;
    },
    async write(config: AutoLoaderConfig): Promise<void> {
      storedConfig = {
        schemaVersion: config.schemaVersion ?? 1,
        onboarding: {
          completed: config.onboarding?.completed ?? false,
          dismissed: config.onboarding?.dismissed ?? false,
        },
        defaultPolicy: config.defaultPolicy ?? "optional",
        skills: { ...config.skills },
        preferences: {
          showLoadNotifications:
            config.preferences?.showLoadNotifications ?? true,
          softContextWarningCharacters:
            config.preferences?.softContextWarningCharacters ?? 50000,
        },
      };
    },
    async reset(): Promise<void> {
      storedConfig = {
        schemaVersion: 1,
        onboarding: { completed: false, dismissed: false },
        defaultPolicy: "optional",
        skills: {},
        preferences: {
          showLoadNotifications: true,
          softContextWarningCharacters: 50000,
        },
      };
    },
    async update(
      mutator: (config: AutoLoaderConfig) => unknown,
    ): Promise<unknown> {
      const result = await mutator(storedConfig);
      return { result, config: storedConfig };
    },
    async initializeIfMissing(): Promise<{ readonly created: boolean }> {
      return { created: false };
    },
  };
}

interface AutoLoaderConfig {
  schemaVersion: number;
  onboarding: { completed: boolean; dismissed: boolean };
  defaultPolicy: ActivationPolicy;
  skills: Record<string, SkillConfig>;
  preferences: {
    showLoadNotifications: boolean;
    softContextWarningCharacters: number;
  };
}

interface SkillConfig {
  identity: string;
  policy: ActivationPolicy;
  matchRule?: MatchRule;
  disableModelInvocation?: boolean;
}

const baseSkill = {
  name: "rust-development",
  scope: "user" as const,
  source: "pi" as const,
};
const baseId: SkillId = {
  name: baseSkill.name,
  scope: baseSkill.scope,
  source: baseSkill.source,
};
const baseKey = skillIdToString(baseId);

describe("ManageSkillPolicy", () => {
  const baseSkill = {
    name: "rust-development",
    scope: "user" as const,
    source: "pi" as const,
  };
  const baseKey = `${baseSkill.name}:${baseSkill.scope}:${baseSkill.source}`;

  it("sets policy to always", async () => {
    const repo = makeConfigRepository({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "optional",
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await useCase.execute(
      { name: "rust-development", scope: "user", source: "pi" },
      "always",
    );
    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.policy).toBe("always");
  });

  it("adds a match rule", async () => {
    const repo = makeConfigRepository({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "match",
          matchRule: undefined,
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await useCase.execute(
      { name: "rust-development", scope: "user", source: "pi" },
      "match",
      {
        mode: "any",
        promptTerms: ["rust"],
        extensions: [],
        pathGlobs: [],
      },
    );
    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule?.promptTerms).toEqual(["rust"]);
  });

  it("keeps existing matchRule when none provided", async () => {
    const existingRule: MatchRule = {
      mode: "any",
      promptTerms: ["rust"],
      extensions: [],
      pathGlobs: [],
    };
    const repo = makeConfigRepository({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "match",
          matchRule: existingRule,
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await useCase.execute(
      { name: "rust-development", scope: "user", source: "pi" },
      "always",
    );
    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toEqual(existingRule);
    expect(skill?.policy).toBe("always");
  });

  it("execute with clearMatchRule deletes the MatchRule", async () => {
    const repo = makeConfigRepository({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "match",
          matchRule: {
            mode: "any",
            promptTerms: ["rust"],
            extensions: [],
            pathGlobs: [],
          },
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await useCase.execute(baseId, "match", undefined, true);

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toBeUndefined();
    expect(skill?.policy).toBe("match");
  });

  it("execute rejects invalid matchRule without changing config", async () => {
    const repo = makeConfigRepository({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "optional",
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await expect(
      useCase.execute(baseId, "optional", { mode: "invalid" } as MatchRule),
    ).rejects.toThrow();

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toBeUndefined();
    expect(skill?.policy).toBe("optional");
  });
});

describe("ManageSkillPolicy — ODD-06: MatchRule delete and atomic update", () => {
  const baseSkill = {
    name: "rust-development",
    scope: "user" as const,
    source: "pi" as const,
  };
  const baseId: SkillId = {
    name: baseSkill.name,
    scope: baseSkill.scope,
    source: baseSkill.source,
  };
  const baseKey = skillIdToString(baseId);

  function makeRepo(
    config: Partial<AutoLoaderConfig> = {},
  ): ConfigRepositoryPort {
    const full: AutoLoaderConfig = {
      schemaVersion: 1,
      onboarding: { completed: false, dismissed: false },
      defaultPolicy: "optional",
      skills: {},
      preferences: {
        showLoadNotifications: true,
        softContextWarningCharacters: 50000,
      },
      ...config,
    };
    return new FakeConfigRepo(full);
  }

  class FakeConfigRepo implements ConfigRepositoryPort {
    private stored: AutoLoaderConfig;
    constructor(initial: AutoLoaderConfig) {
      this.stored = { ...initial };
    }
    async read(): Promise<AutoLoaderConfig> {
      return { ...this.stored, skills: { ...this.stored.skills } };
    }
    async write(config: AutoLoaderConfig): Promise<void> {
      this.stored = {
        ...config,
        skills: { ...config.skills },
      };
    }
    async reset(): Promise<void> {
      this.stored = {
        schemaVersion: 1,
        onboarding: { completed: false, dismissed: false },
        defaultPolicy: "optional",
        skills: {},
        preferences: {
          showLoadNotifications: true,
          softContextWarningCharacters: 50000,
        },
      };
    }
    async update(
      mutator: (config: AutoLoaderConfig) => unknown,
    ): Promise<unknown> {
      const result = await mutator(this.stored);
      return { result, config: this.stored };
    }
    async initializeIfMissing(): Promise<{ readonly created: boolean }> {
      return { created: false };
    }
  }

  it("deletes an existing MatchRule via updateMatchRule", async () => {
    const repo = makeRepo({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "match",
          matchRule: {
            mode: "any",
            promptTerms: ["rust"],
            extensions: [],
            pathGlobs: [],
          },
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await useCase.updateMatchRule(baseId, undefined, true);

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toBeUndefined();
    expect(skill?.policy).toBe("match");
  });

  it("deleting a non-existent MatchRule is a no-op", async () => {
    const repo = makeRepo({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "optional",
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await expect(
      useCase.updateMatchRule(baseId, undefined, true),
    ).resolves.toBeUndefined();

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toBeUndefined();
    expect(skill?.policy).toBe("optional");
  });

  it("updates MatchRule without touching the current policy", async () => {
    const repo = makeRepo({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "always",
          matchRule: {
            mode: "any",
            promptTerms: ["old"],
            extensions: [],
            pathGlobs: [],
          },
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await useCase.updateMatchRule(baseId, {
      mode: "any",
      promptTerms: ["new"],
      extensions: [],
      pathGlobs: [],
    });

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.policy).toBe("always");
    expect(skill?.matchRule?.promptTerms).toEqual(["new"]);
  });

  it("concurrent policy change is not overwritten by MatchRule update", async () => {
    const repo = makeRepo({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "optional",
          matchRule: {
            mode: "any",
            promptTerms: ["old"],
            extensions: [],
            pathGlobs: [],
          },
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await repo.write({
      ...(await repo.read()),
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "always",
          matchRule: {
            mode: "any",
            promptTerms: ["old"],
            extensions: [],
            pathGlobs: [],
          },
        },
      },
    });

    await useCase.updateMatchRule(baseId, {
      mode: "any",
      promptTerms: ["new"],
      extensions: [],
      pathGlobs: [],
    });

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.policy).toBe("always");
    expect(skill?.matchRule?.promptTerms).toEqual(["new"]);
  });

  it("execute with clearMatchRule deletes the MatchRule", async () => {
    const repo = makeRepo({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "match",
          matchRule: {
            mode: "any",
            promptTerms: ["rust"],
            extensions: [],
            pathGlobs: [],
          },
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await useCase.execute(baseId, "match", undefined, true);

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toBeUndefined();
    expect(skill?.policy).toBe("match");
  });

  it("execute rejects invalid matchRule without changing config", async () => {
    const repo = makeRepo({
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "optional",
        },
      },
    });
    const useCase = new ManageSkillPolicy(repo, makeLogger());

    await expect(
      useCase.execute(baseId, "optional", { mode: "invalid" } as MatchRule),
    ).rejects.toThrow();

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toBeUndefined();
    expect(skill?.policy).toBe("optional");
  });
});
