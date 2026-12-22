import { describe, expect, it } from "bun:test";
import { ManageSkillPolicy } from "../../../src/application/use-cases/manage-skill-policy.ts";
import { SkillId } from "../../../src/domain/value-objects/skill-id.ts";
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
  // storedConfig always holds a full AutoLoaderConfig shape.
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
  };
}

function baseConfig(skills: Record<string, any> = {}): ConfigRepositoryPort {
  const initial: AutoLoaderConfig = {
    schemaVersion: 1,
    onboarding: { completed: false, dismissed: false },
    defaultPolicy: "optional",
    skills,
    preferences: {
      showLoadNotifications: true,
      softContextWarningCharacters: 50000,
    },
  };
  return makeConfigRepository(initial);
}

describe("ManageSkillPolicy", () => {
  describe("execute with clearMatchRule", () => {
    it("clearMatchRule === true deletes the match rule", async () => {
      const cfg = baseConfig({
        "rust-development:user:pi": {
          identity: "rust-development:user:pi",
          policy: "optional",
          matchRule: {
            mode: "any",
            promptTerms: ["rust"],
            extensions: [],
            pathGlobs: [],
          },
        },
      });
      const useCase = new ManageSkillPolicy(cfg, makeLogger());
      await useCase.execute(
        { name: "rust-development", scope: "user", source: "pi" },
        "optional",
        undefined,
        true, // clearMatchRule
      );
      const readCfg = await cfg.read();
      const skill = readCfg.skills["rust-development:user:pi"];
      expect(skill).toBeDefined();
      expect(skill?.matchRule).toBeUndefined();
      expect(skill?.policy).toBe("optional");
    });

    it("clearMatchRule === true with no existing match rule keeps config unchanged", async () => {
      const cfg = baseConfig({
        "rust-development:user:pi": {
          identity: "rust-development:user:pi",
          policy: "optional",
          // no matchRule
        },
      });
      const useCase = new ManageSkillPolicy(cfg, makeLogger());
      await useCase.execute(
        { name: "rust-development", scope: "user", source: "pi" },
        "optional",
        undefined,
        true, // clearMatchRule
      );
      const readCfg = await cfg.read();
      const skill = readCfg.skills["rust-development:user:pi"];
      expect(skill?.matchRule).toBeUndefined();
      expect(skill?.policy).toBe("optional");
    });
  });

  describe("execute with matchRule provided", () => {
    it("matchRule provided validates and sets the rule", async () => {
      const cfg = baseConfig({
        "rust-development:user:pi": {
          identity: "rust-development:user:pi",
          policy: "optional",
          matchRule: {
            mode: "any",
            promptTerms: ["old"],
            extensions: [],
            pathGlobs: [],
          },
        },
      });
      const useCase = new ManageSkillPolicy(cfg, makeLogger());
      await useCase.execute(
        { name: "rust-development", scope: "user", source: "pi" },
        "optional",
        { mode: "any", promptTerms: ["new"], extensions: [], pathGlobs: [] },
      );
      const readCfg = await cfg.read();
      const skill = readCfg.skills["rust-development:user:pi"];
      expect(skill?.matchRule?.promptTerms).toEqual(["new"]);
      expect(skill?.policy).toBe("optional");
    });

    it("matchRule provided rejects null", async () => {
      const cfg = baseConfig();
      const useCase = new ManageSkillPolicy(cfg, makeLogger());
      await expect(
        useCase.execute(
          { name: "rust-development", scope: "user", source: "pi" },
          "optional",
          null as any,
        ),
      ).rejects.toThrow(CorruptConfigurationError);
    });

    it("matchRule provided rejects invalid rule shape", async () => {
      const cfg = baseConfig();
      const useCase = new ManageSkillPolicy(cfg, makeLogger());
      await expect(
        useCase.execute(
          { name: "rust-development", scope: "user", source: "pi" },
          "optional",
          { mode: "invalid" } as any,
        ),
      ).rejects.toThrow(CorruptConfigurationError);
    });
  });

  describe("execute with neither matchRule nor clearMatchRule", () => {
    it("neither argument keeps the existing match rule", async () => {
      const cfg = baseConfig({
        "rust-development:user:pi": {
          identity: "rust-development:user:pi",
          policy: "optional",
          matchRule: {
            mode: "any",
            promptTerms: ["old"],
            extensions: [],
            pathGlobs: [],
          },
        },
      });
      const useCase = new ManageSkillPolicy(cfg, makeLogger());
      await useCase.execute(
        { name: "rust-development", scope: "user", source: "pi" },
        "always",
        // no matchRule, no clearMatchRule
      );
      const readCfg = await cfg.read();
      const skill = readCfg.skills["rust-development:user:pi"];
      expect(skill?.matchRule?.promptTerms).toEqual(["old"]); // existing preserved
      expect(skill?.policy).toBe("always");
    });

    it("neither argument with no existing match rule keeps config unchanged", async () => {
      const cfg = baseConfig({
        "rust-development:user:pi": {
          identity: "rust-development:user:pi",
          policy: "optional",
          // no matchRule
        },
      });
      const useCase = new ManageSkillPolicy(cfg, makeLogger());
      await useCase.execute(
        { name: "rust-development", scope: "user", source: "pi" },
        "always",
        // no matchRule, no clearMatchRule
      );
      const readCfg = await cfg.read();
      const skill = readCfg.skills["rust-development:user:pi"];
      expect(skill?.matchRule).toBeUndefined();
      expect(skill?.policy).toBe("always");
    });
  });
});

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
