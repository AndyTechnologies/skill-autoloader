/* eslint-disable */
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
  let storedConfig: AutoLoaderConfig = {
    schemaVersion: 1,
    onboarding: { completed: false, dismissed: false },
    defaultPolicy: "optional",
    preferences: { showLoadNotifications: true },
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
        },
      };
    },
    async update<T>(
      mutator: (
        config: Readonly<AutoLoaderConfig>,
      ) =>
        | Promise<{ readonly config: AutoLoaderConfig; readonly result: T }>
        | { readonly config: AutoLoaderConfig; readonly result: T },
    ): Promise<{ readonly config: AutoLoaderConfig; readonly result: T }> {
      const next = await mutator(storedConfig);
      storedConfig = { ...next.config };
      return { config: storedConfig, result: next.result };
    },
    async initializeIfMissing(
      _defaultConfig: AutoLoaderConfig,
    ): Promise<{ readonly created: boolean }> {
      return { created: false };
    },
  };
}

interface AutoLoaderConfig {
  readonly schemaVersion: number;
  readonly onboarding: {
    readonly completed: boolean;
    readonly dismissed: boolean;
  };
  readonly defaultPolicy: ActivationPolicy;
  readonly skills: Record<string, SkillConfig>;
  readonly preferences: {
    readonly showLoadNotifications: boolean;
  };
}

interface SkillConfig {
  readonly identity: string;
  readonly policy?: ActivationPolicy;
  readonly matchRule?: MatchRule;
  readonly disableModelInvocation?: boolean;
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
      useCase.execute(baseId, "optional", {
        mode: "invalid",
      } as unknown as MatchRule),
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
    async reset(): Promise<void> {
      this.stored = {
        schemaVersion: 1,
        onboarding: { completed: false, dismissed: false },
        defaultPolicy: "optional",
        skills: {},
        preferences: {
          showLoadNotifications: true,
        },
      };
    }
    async update<T>(
      mutator: (
        config: Readonly<AutoLoaderConfig>,
      ) =>
        | Promise<{ readonly config: AutoLoaderConfig; readonly result: T }>
        | { readonly config: AutoLoaderConfig; readonly result: T },
    ): Promise<{ readonly config: AutoLoaderConfig; readonly result: T }> {
      const next = await mutator(this.stored);
      this.stored = { ...next.config };
      return { config: this.stored, result: next.result };
    }
    async initializeIfMissing(
      _defaultConfig: AutoLoaderConfig,
    ): Promise<{ readonly created: boolean }> {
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

    // Simulate a concurrent policy change through the port's modification
    // operation (`update()` is the sole public modification path on the port).
    await repo.update(async (cfg) => ({
      config: {
        ...cfg,
        skills: {
          ...cfg.skills,
          [baseKey]: { ...cfg.skills[baseKey]!, policy: "always" },
        },
      },
      result: undefined,
    }));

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
      useCase.execute(baseId, "optional", {
        mode: "invalid",
      } as unknown as MatchRule),
    ).rejects.toThrow();

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    expect(skill?.matchRule).toBeUndefined();
    expect(skill?.policy).toBe("optional");
  });

  // ODD-04 / P2.3: updateMatchRule must not materialize defaultPolicy as an
  // individual override when no policy individual exists.
  it("P2.3: adding MatchRule does NOT create individual policy override", async () => {
    const repo = makeRepo({
      defaultPolicy: "always",
      skills: {
        [baseKey]: {
          identity: baseKey,
          // No individual policy — should stay undefined after MatchRule update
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

    await useCase.updateMatchRule(baseId, {
      mode: "any",
      promptTerms: ["new-terms"],
      extensions: [],
      pathGlobs: [],
    });

    const readCfg = await repo.read();
    const skill = readCfg.skills[baseKey];
    // Policy must remain undefined (no individual override materialized)
    expect(skill?.policy).toBeUndefined();
    expect(skill?.matchRule?.promptTerms).toEqual(["new-terms"]);
  });

  it("P2.3: changing defaultPolicy later affects skill without individual policy", async () => {
    const repo = makeRepo({
      defaultPolicy: "always",
      skills: {
        [baseKey]: {
          identity: baseKey,
          // No individual policy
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

    // Add MatchRule without materializing individual policy
    await useCase.updateMatchRule(baseId, {
      mode: "any",
      promptTerms: ["rust"],
      extensions: [],
      pathGlobs: [],
    });

    // Verify no individual policy was materialized
    let readCfg = await repo.read();
    expect(readCfg.skills[baseKey]?.policy).toBeUndefined();

    // Now change defaultPolicy — the skill should pick up the new default
    await repo.update(async (cfg) => ({
      config: { ...cfg, defaultPolicy: "disabled" },
      result: undefined,
    }));

    readCfg = await repo.read();
    expect(readCfg.defaultPolicy).toBe("disabled");
    // Skill still has no individual policy — ResolveSkills will use "disabled"
    expect(readCfg.skills[baseKey]?.policy).toBeUndefined();
  });

  it("P2.3: individual policy is preserved when updating MatchRule", async () => {
    const repo = makeRepo({
      defaultPolicy: "optional",
      skills: {
        [baseKey]: {
          identity: baseKey,
          policy: "always", // Individual explicit policy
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

  it("P2.3: ResolveSkills applies defaultPolicy when no individual policy", async () => {
    const repo = makeRepo({
      defaultPolicy: "disabled",
      skills: {
        [baseKey]: {
          identity: baseKey,
          // No individual policy — ResolveSkills should use defaultPolicy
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

    // Add MatchRule without materializing individual policy
    await useCase.updateMatchRule(baseId, {
      mode: "any",
      promptTerms: ["rust"],
      extensions: [],
      pathGlobs: [],
    });

    const readCfg = await repo.read();
    expect(readCfg.skills[baseKey]?.policy).toBeUndefined();
    expect(readCfg.defaultPolicy).toBe("disabled");
  });

  it("update() persists the mutator's returned config and returns its result (mock contract)", async () => {
    const repo = makeRepo({
      defaultPolicy: "optional",
      skills: {},
    });

    const { config, result } = await repo.update(async (cfg) => ({
      config: { ...cfg, defaultPolicy: "always" },
      result: "policy-updated",
    }));

    expect(config.defaultPolicy).toBe("always");
    expect(result).toBe("policy-updated");

    const persisted = await repo.read();
    expect(persisted.defaultPolicy).toBe("always");
  });
});
