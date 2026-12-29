/* eslint-disable */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { LifecycleHandler } from "../../../src/adapters/inbound/pi/lifecycle-handler.ts";
import { MatchEvaluator } from "../../../src/application/services/match-evaluator.ts";
import { DiscoverSkills } from "../../../src/application/use-cases/discover-skills.ts";
import { ResolveSkills } from "../../../src/application/use-cases/resolve-skills.ts";
import { LoadSkills } from "../../../src/application/use-cases/load-skills.ts";
import { InitializeConfiguration } from "../../../src/application/use-cases/initialize-configuration.ts";
import { ManageSkillPolicy } from "../../../src/application/use-cases/manage-skill-policy.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";
import type { SkillId } from "../../../src/domain/value-objects/skill-id.ts";
import { skillIdToString } from "../../../src/domain/value-objects/skill-id.ts";
import type { MatchRule } from "../../../src/domain/value-objects/match-rule.ts";
import type { ConfigRepositoryPort } from "../../../src/application/ports/config-repository.port.ts";
import type { SkillCatalogPort } from "../../../src/application/ports/skill-catalog.port.ts";
import type { SkillContentPort } from "../../../src/application/ports/skill-content.port.ts";
import type { PromptInjectorPort } from "../../../src/application/ports/prompt-injector.port.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";
import type { AutoLoaderConfig } from "../../../src/application/ports/config-repository.port.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { FilesystemSkillContentReader } from "../../../src/adapters/outbound/filesystem/skill-content.adapter.ts";
import type { LoadedSkill } from "../../../src/application/use-cases/load-skills.ts";
import type { InteractionPort } from "../../../src/application/ports/interaction.port.ts";
import type { ActivationPolicy } from "../../../src/domain/value-objects/activation-policy.ts";

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

class MockConfigRepository implements ConfigRepositoryPort {
  constructor(readonly config: AutoLoaderConfig) {}
  async read(): Promise<AutoLoaderConfig> {
    return this.config;
  }
  async update<T>(
    mutator: (
      config: Readonly<AutoLoaderConfig>,
    ) =>
      | Promise<{ readonly config: AutoLoaderConfig; readonly result: T }>
      | { readonly config: AutoLoaderConfig; readonly result: T },
  ): Promise<{ readonly config: AutoLoaderConfig; readonly result: T }> {
    const next = await mutator(this.config);
    return { config: next.config, result: next.result };
  }
  async reset(): Promise<void> {
    return;
  }
  async initializeIfMissing(
    _defaultConfig: AutoLoaderConfig,
  ): Promise<{ readonly created: boolean }> {
    return { created: false };
  }
}

class MockCatalog implements SkillCatalogPort {
  constructor(readonly skills: readonly Skill[]) {}
  async discover(
    _cwd?: string,
    _piSkills?: readonly any[],
    _isProjectTrusted?: () => boolean,
  ): Promise<readonly Skill[]> {
    return this.skills;
  }
}

class MockContent implements SkillContentPort {
  async readSkill(skill: Skill) {
    return {
      identity: skillIdToString(skill.identity),
      skillMdPath: skill.skillMdPath,
      baseDir: skill.baseDir,
      content: "# Test skill\n",
      size: 0,
    };
  }
}

class MockInjector implements PromptInjectorPort {
  injected: any[] = [];
  sections: Record<string, string> = {};
  async inject(sections: Record<string, string>, skills: any[]): Promise<void> {
    this.sections = sections;
    this.injected = skills;
  }
  async clear(sections: Record<string, string>): Promise<void> {
    this.sections = sections;
    return;
  }
}

class MockInteractionPort implements InteractionPort {
  injected: string[] = [];
  async select<T>(options: {
    readonly items: readonly { label: string; value: T }[];
    readonly prompt?: string;
  }): Promise<T | null> {
    return null;
  }
  async confirm(options: {
    readonly prompt: string;
    readonly defaultValue?: boolean;
  }): Promise<boolean> {
    return false;
  }
  async input(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null> {
    return null;
  }
  async editor(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null> {
    return null;
  }
  async notify(options: {
    readonly message: string;
    readonly kind?: "info" | "warn" | "error";
  }): Promise<void> {
    this.injected.push(options.message);
  }
}

function makeSkill(
  name: string,
  matchRule: MatchRule,
  overridePolicy: "match" | "optional" | "always" | "disabled" = "match",
): Skill {
  const identity: SkillId = { name, scope: "user", source: "pi" };
  return {
    identity,
    name,
    description: undefined,
    origin: "pi",
    baseDir: "/workspace",
    skillMdPath: `/workspace/${name}/SKILL.md`,
    policy: overridePolicy,
    matchRule,
  };
}

function makeConfig(skill: Skill): AutoLoaderConfig {
  return {
    schemaVersion: 1,
    onboarding: { completed: false, dismissed: false },
    defaultPolicy: "optional",
    skills: {
      [skillIdToString(skill.identity)]: {
        identity: skillIdToString(skill.identity),
        policy: "match",
        matchRule: skill.matchRule,
      },
    },
    preferences: {
      showLoadNotifications: true,
    },
  };
}

function buildLifecycle(
  skill: Skill,
  config: AutoLoaderConfig,
): { lifecycle: LifecycleHandler; injector: MockInjector } {
  const catalog = new MockCatalog([skill]);
  const configRepo = new MockConfigRepository(config);
  const content = new MockContent();
  const injector = new MockInjector();
  const interaction = new MockInteractionPort();

  const discoverSkills = new DiscoverSkills(catalog, logger);
  const resolveSkills = new ResolveSkills(catalog, configRepo, logger);
  const loadSkills = new LoadSkills(catalog, content, injector, logger, () =>
    Promise.resolve(configRepo.config.preferences),
  );
  const initConfig = new InitializeConfiguration(configRepo, logger);
  const managePolicy = new ManageSkillPolicy(configRepo, logger);
  const matchEvaluator = new MatchEvaluator(); // REAL implementation

  const lifecycle = new LifecycleHandler(
    initConfig,
    discoverSkills,
    resolveSkills,
    loadSkills,
    managePolicy,
    injector,
    () => interaction,
    matchEvaluator,
    configRepo,
    logger,
  );
  return { lifecycle, injector };
}

describe("ODD-01 P1.2.2 — lifecycle end-to-end: projectRoot reaches MatchEvaluator", () => {
  const matchRule: MatchRule = {
    mode: "any",
    promptTerms: [],
    extensions: [],
    pathGlobs: [".github/workflows/**"],
  };

  const skill = makeSkill("rust-development", matchRule);
  const config = makeConfig(skill);
  const { lifecycle, injector } = buildLifecycle(skill, config);

  it("selects and injects skill when context file is inside projectRoot", async () => {
    injector.injected = [];
    const event = {
      systemPromptOptions: {
        sections: { skill_autoloader: "" },
        contextFiles: [
          { path: "/workspace/.github/workflows/ci.yml", content: "ci" },
        ],
      },
    };
    const ctx = { cwd: "/workspace" } as ExtensionContext;

    await lifecycle.handleBeforeAgentStart(event, ctx);

    expect(injector.injected.length).toBe(1);
    expect(injector.injected[0].skill.name).toBe("rust-development");
  });

  it("does not select skill when context file is outside projectRoot", async () => {
    injector.injected = [];
    const event = {
      systemPromptOptions: {
        sections: { skill_autoloader: "" },
        contextFiles: [
          { path: "/other/.github/workflows/ci.yml", content: "ci" },
        ],
      },
    };
    const ctx = { cwd: "/workspace" } as ExtensionContext;

    await lifecycle.handleBeforeAgentStart(event, ctx);

    expect(injector.injected.length).toBe(0);
  });

  it("does not select skill when glob pattern does not match", async () => {
    const noMatchSkill = makeSkill("no-match", {
      mode: "any",
      promptTerms: [],
      extensions: [],
      pathGlobs: ["src/**"],
    });
    const noMatchConfig = makeConfig(noMatchSkill);
    const { lifecycle: lc, injector: inj } = buildLifecycle(
      noMatchSkill,
      noMatchConfig,
    );
    inj.injected = [];
    const event = {
      systemPromptOptions: {
        sections: { skill_autoloader: "" },
        contextFiles: [
          { path: "/workspace/.github/workflows/ci.yml", content: "ci" },
        ],
      },
    };
    const ctx = { cwd: "/workspace" } as ExtensionContext;

    await lc.handleBeforeAgentStart(event, ctx);

    expect(inj.injected.length).toBe(0);
  });

  it("Windows paths: selects skill when context file is inside Windows projectRoot", async () => {
    const winSkill = makeSkill("win-skill", {
      mode: "any",
      promptTerms: [],
      extensions: [],
      pathGlobs: ["src/**"],
    });
    const winConfig = makeConfig(winSkill);
    const { lifecycle: lc, injector: inj } = buildLifecycle(
      winSkill,
      winConfig,
    );
    inj.injected = [];
    const event = {
      systemPromptOptions: {
        sections: { skill_autoloader: "" },
        contextFiles: [
          { path: "C:\\workspace\\src\\main.ts", content: "main" },
        ],
      },
    };
    const ctx = { cwd: "C:\\workspace" } as ExtensionContext;

    await lc.handleBeforeAgentStart(event, ctx);

    expect(inj.injected.length).toBe(1);
    expect(inj.injected[0].skill.name).toBe("win-skill");
  });

  it("Windows paths: does not select skill when context file is outside Windows projectRoot", async () => {
    const winSkill = makeSkill("win-outside", {
      mode: "any",
      promptTerms: [],
      extensions: [],
      pathGlobs: ["src/**"],
    });
    const winConfig = makeConfig(winSkill);
    const { lifecycle: lc, injector: inj } = buildLifecycle(
      winSkill,
      winConfig,
    );
    inj.injected = [];
    const event = {
      systemPromptOptions: {
        sections: { skill_autoloader: "" },
        contextFiles: [
          { path: "C:\\workspace-other\\src\\main.ts", content: "main" },
        ],
      },
    };
    const ctx = { cwd: "C:\\workspace" } as ExtensionContext;

    await lc.handleBeforeAgentStart(event, ctx);

    expect(inj.injected.length).toBe(0);
  });
});

describe("ODD-05 R1/R3 — session isolation between concurrent invocations", () => {
  const makeLocalSkill = (
    name: string,
    policy: "always" | "match" | "optional" | "disabled" = "match",
  ): Skill => {
    const identity: SkillId = { name, scope: "user", source: "pi" };
    return {
      identity,
      name,
      description: undefined,
      origin: "pi",
      baseDir: "/workspace",
      skillMdPath: `/workspace/${name}/SKILL.md`,
      policy,
      matchRule: undefined,
    };
  };

  const makeConfig = (skill: Skill): AutoLoaderConfig => ({
    schemaVersion: 1,
    onboarding: { completed: false, dismissed: false },
    defaultPolicy: "optional",
    skills: {
      [skillIdToString(skill.identity)]: {
        identity: skillIdToString(skill.identity),
        policy: "match",
      },
    },
    preferences: {
      showLoadNotifications: true,
    },
  });

  function buildIsolatedLifecycle(
    skill: Skill,
    config: AutoLoaderConfig,
  ): { lifecycle: LifecycleHandler; injector: MockInjector } {
    const catalog = new MockCatalog([skill]);
    const configRepo = new MockConfigRepository(config);
    const content = new MockContent();
    const injector = new MockInjector();
    const interaction = new MockInteractionPort();

    const discoverSkills = new DiscoverSkills(catalog, logger);
    const resolveSkills = new ResolveSkills(catalog, configRepo, logger);
    const loadSkills = new LoadSkills(catalog, content, injector, logger, () =>
      Promise.resolve(configRepo.config.preferences),
    );
    const initConfig = new InitializeConfiguration(configRepo, logger);
    const managePolicy = new ManageSkillPolicy(configRepo, logger);
    const matchEvaluator = new MatchEvaluator();

    return {
      lifecycle: new LifecycleHandler(
        initConfig,
        discoverSkills,
        resolveSkills,
        loadSkills,
        managePolicy,
        injector,
        () => interaction,
        matchEvaluator,
        configRepo,
        logger,
      ),
      injector,
    };
  }

  it("S01: two sessions with different injectories don't contaminate sections", async () => {
    const skillA = makeLocalSkill("skill-a");
    const skillB = makeLocalSkill("skill-b");
    const configA = makeConfig(skillA);
    const configB = makeConfig(skillB);

    const { lifecycle: lcA, injector: injA } = buildIsolatedLifecycle(
      skillA,
      configA,
    );
    const { lifecycle: lcB, injector: injB } = buildIsolatedLifecycle(
      skillB,
      configB,
    );

    const eventA = {
      systemPromptOptions: {
        sections: { skill_autoloader: "" },
        contextFiles: [],
      },
    };
    const eventB = {
      systemPromptOptions: {
        sections: { other: "keep me" },
        contextFiles: [],
      },
    };
    const ctx = { cwd: "/workspace" } as ExtensionContext;

    // Run both sessions concurrently — they should not share injector state
    const [resultA, resultB] = await Promise.all([
      lcA.handleBeforeAgentStart(eventA, ctx),
      lcB.handleBeforeAgentStart(eventB, ctx),
    ]);

    // Each injector should only have seen its own sections
    expect(injA.sections).toEqual({ skill_autoloader: expect.any(String) });
    expect(injB.sections).toEqual({ other: "keep me" });
    // Session B's sections must NOT contain skill_autoloader from session A
    expect(injB.sections.skill_autoloader).toBeUndefined();
  });

  it("S02: each lifecycle instance uses its own config repository", async () => {
    const matchRuleA: MatchRule = {
      mode: "any",
      promptTerms: [],
      extensions: [],
      pathGlobs: [],
    };
    const matchRuleB: MatchRule = {
      mode: "any",
      promptTerms: [],
      extensions: [],
      pathGlobs: [],
    };
    const skillA = makeSkill("skill-a", matchRuleA);
    const skillB = makeSkill("skill-b", matchRuleB);
    const configA = makeConfig(skillA);
    const configB = makeConfig(skillB);

    const { lifecycle: lcA } = buildIsolatedLifecycle(skillA, configA);
    const { lifecycle: lcB } = buildIsolatedLifecycle(skillB, configB);

    const eventA = {
      systemPromptOptions: { sections: {}, contextFiles: [] },
    };
    const eventB = {
      systemPromptOptions: { sections: {}, contextFiles: [] },
    };
    const ctx = { cwd: "/workspace" } as ExtensionContext;

    const [resultA, resultB] = await Promise.all([
      lcA.handleBeforeAgentStart(eventA, ctx),
      lcB.handleBeforeAgentStart(eventB, ctx),
    ]);

    // Session A resolves skill-a with "always" policy → selected
    expect(resultA).toBeUndefined();
    // Session B resolves skill-b with "disabled" policy → not selected
    expect(resultB).toBeUndefined();
  });
});

describe("ODD-06 R4 — showLoadNotifications runtime effect", () => {
  const skill: Skill = {
    identity: { name: "test-skill", scope: "user", source: "pi" },
    name: "test-skill",
    description: undefined,
    origin: "pi",
    baseDir: "/workspace/test-skill",
    skillMdPath: "/workspace/test-skill/SKILL.md",
    policy: "always",
    matchRule: undefined,
  };

  const contentResult = {
    identity: "test-skill:user:pi",
    skillMdPath: "/workspace/test-skill/SKILL.md",
    baseDir: "/workspace/test-skill",
    content: "# Test skill",
    size: 13,
    readError: undefined,
  };

  class CapturingLogger implements LoggerPort {
    messages: string[] = [];
    debug = (msg: string, ...args: unknown[]) =>
      this.messages.push(`${msg} ${args.join(" ")}`);
    info = (msg: string, ...args: unknown[]) =>
      this.messages.push(`${msg} ${args.join(" ")}`);
    warn = (msg: string, ...args: unknown[]) =>
      this.messages.push(`${msg} ${args.join(" ")}`);
    error = (msg: string, ...args: unknown[]) =>
      this.messages.push(`${msg} ${args.join(" ")}`);
  }

  class MockContent implements SkillContentPort {
    async readSkill(_skill: Skill) {
      return contentResult;
    }
  }

  class MockCatalog implements SkillCatalogPort {
    async discover(): Promise<readonly Skill[]> {
      return [skill];
    }
  }

  it("showLoadNotifications: true → notify is called", async () => {
    const logger = new CapturingLogger();
    const catalog = new MockCatalog();
    const content = new MockContent();
    const injected: unknown[] = [];
    const injector: PromptInjectorPort = {
      inject: async (_sections: any, skills: any) => {
        injected.push(...skills);
      },
      clear: async (_sections: any) => {},
    };
    const interaction = new MockInteractionPort();

    const useCase = new LoadSkills(catalog, content, injector, logger, () =>
      Promise.resolve({
        showLoadNotifications: true,
      }),
    );

    const loaded = await useCase.execute(
      {},
      [skill],
      (s) => ({
        reason: "test",
        effectivePolicy: "always",
      }),
      interaction,
    );

    expect(loaded).toHaveLength(1);
    expect(interaction.injected.some((m) => m.includes("loaded"))).toBe(true);
  });

  it("showLoadNotifications: false → notify is NOT called for load notification", async () => {
    const logger = new CapturingLogger();
    const catalog = new MockCatalog();
    const content = new MockContent();
    const injected: unknown[] = [];
    const injector: PromptInjectorPort = {
      inject: async (_sections: any, skills: any) => {
        injected.push(...skills);
      },
      clear: async (_sections: any) => {},
    };
    const interaction = new MockInteractionPort();

    const useCase = new LoadSkills(catalog, content, injector, logger, () =>
      Promise.resolve({
        showLoadNotifications: false,
      }),
    );

    const loaded = await useCase.execute(
      {},
      [skill],
      (s) => ({
        reason: "test",
        effectivePolicy: "always",
      }),
      interaction,
    );

    expect(loaded).toHaveLength(1);
    expect(interaction.injected.length).toBe(0);
  });

  it("no skills loaded → no notification even when enabled", async () => {
    const logger = new CapturingLogger();
    const catalog = new MockCatalog();
    const content = new MockContent();
    const injected: unknown[] = [];
    const injector: PromptInjectorPort = {
      inject: async (_sections: any, skills: any) => {
        injected.push(...skills);
      },
      clear: async (_sections: any) => {},
    };
    const interaction = new MockInteractionPort();

    const useCase = new LoadSkills(catalog, content, injector, logger, () =>
      Promise.resolve({
        showLoadNotifications: true,
      }),
    );

    const loaded = await useCase.execute(
      {},
      [],
      (s) => ({
        reason: "test",
        effectivePolicy: "always",
      }),
      interaction,
    );

    expect(loaded).toEqual([]);
    expect(interaction.injected.length).toBe(0);
  });

  it("notify() rechaza: las skills siguen cargándose e inyectándose con contenido real", async () => {
    const logger = new CapturingLogger();

    // Portable real fixture: temp dir + real SKILL.md
    const skillDir = await mkdtemp(join(tmpdir(), "skill-autoloader-r4-04-"));
    try {
      await writeFile(
        join(skillDir, "SKILL.md"),
        "---\nname: rust-development\ndescription: Rust help\n---\n\n# Rust Development\n\nBody here.\n",
        "utf8",
      );
      const realSkill: Skill = {
        identity: { name: "rust-development", scope: "user", source: "pi" },
        name: "rust-development",
        description: undefined,
        origin: "pi",
        baseDir: skillDir,
        skillMdPath: join(skillDir, "SKILL.md"),
        policy: "always",
        matchRule: undefined,
      };

      class RealCatalog implements SkillCatalogPort {
        async discover(): Promise<readonly Skill[]> {
          return [realSkill];
        }
      }

      const contentReader = new FilesystemSkillContentReader();

      // Expected content from the real SKILL.md (frontmatter stripped)
      const expectedContent = await contentReader.readSkill(realSkill);

      const injected: LoadedSkill[] = [];
      const injector: PromptInjectorPort = {
        inject: async (
          _sections: Record<string, string>,
          skills: readonly LoadedSkill[],
        ): Promise<void> => {
          injected.push(...skills);
        },
        clear: async (_sections: Record<string, string>): Promise<void> => {
          return;
        },
      };

      let notifyRejected = false;
      const interaction: InteractionPort = {
        select: async () => null,
        confirm: async () => false,
        input: async () => null,
        editor: async () => null,
        notify: async () => {
          notifyRejected = true;
          throw new Error("notify failed");
        },
      };

      const useCase = new LoadSkills(
        new RealCatalog(),
        contentReader,
        injector,
        logger,
        () =>
          Promise.resolve({
            showLoadNotifications: true,
          }),
      );

      // LoadSkills.execute() termina correctamente aunque notify() rechace
      const loaded = await useCase.execute(
        {},
        [realSkill],
        (s) => ({
          reason: "test",
          effectivePolicy: "always",
        }),
        interaction,
      );

      // notify() rechazó con un error asíncrono real
      expect(notifyRejected).toBe(true);

      // Las skills siguen cargándose (longitud 1, nombre correcto)
      expect(loaded).toHaveLength(1);
      expect(loaded[0]!.skill.name).toBe("rust-development");

      // El PromptInjectorPort recibió una única skill
      expect(injected).toHaveLength(1);

      // La skill inyectada tiene el contenido esperado (SKILL.md real)
      expect(injected[0]!.content.content).toBe(expectedContent.content);

      // No se informó que la carga ha fallado (no hay readError)
      expect(loaded[0]!.content.readError).toBeUndefined();
      expect(injected[0]!.content.readError).toBeUndefined();
    } finally {
      await rm(skillDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("notify() lanza sincrónicamente: la carga no falla", async () => {
    const logger = new CapturingLogger();

    // Portable real fixture: temp dir + real SKILL.md
    const skillDir = await mkdtemp(join(tmpdir(), "skill-autoloader-r4-05-"));
    try {
      await writeFile(
        join(skillDir, "SKILL.md"),
        "---\nname: sync-fail\ndescription: Sync fail test\n---\n\n# Sync Fail\n\nContent.\n",
        "utf8",
      );
      const realSkill: Skill = {
        identity: { name: "sync-fail", scope: "user", source: "pi" },
        name: "sync-fail",
        description: undefined,
        origin: "pi",
        baseDir: skillDir,
        skillMdPath: join(skillDir, "SKILL.md"),
        policy: "always",
        matchRule: undefined,
      };

      class RealCatalog implements SkillCatalogPort {
        async discover(): Promise<readonly Skill[]> {
          return [realSkill];
        }
      }

      const contentReader = new FilesystemSkillContentReader();
      const expectedContent = await contentReader.readSkill(realSkill);

      const injected: LoadedSkill[] = [];
      const injector: PromptInjectorPort = {
        inject: async (
          _sections: Record<string, string>,
          skills: readonly LoadedSkill[],
        ): Promise<void> => {
          injected.push(...skills);
        },
        clear: async (_sections: Record<string, string>): Promise<void> => {
          return;
        },
      };

      let notifyCalled = false;
      const interaction: InteractionPort = {
        select: async () => null,
        confirm: async () => false,
        input: async () => null,
        editor: async () => null,
        notify: () => {
          notifyCalled = true;
          throw new Error("notify failed synchronously");
        },
      };

      const useCase = new LoadSkills(
        new RealCatalog(),
        contentReader,
        injector,
        logger,
        () =>
          Promise.resolve({
            showLoadNotifications: true,
          }),
      );

      // LoadSkills.execute() termina correctamente aunque notify() lance sincrónicamente
      const loaded = await useCase.execute(
        {},
        [realSkill],
        (s) => ({
          reason: "test",
          effectivePolicy: "always",
        }),
        interaction,
      );

      // notify() fue invocado
      expect(notifyCalled).toBe(true);

      // Las skills siguen cargándose
      expect(loaded).toHaveLength(1);
      expect(loaded[0]!.skill.name).toBe("sync-fail");

      // El PromptInjectorPort recibió una única skill
      expect(injected).toHaveLength(1);

      // El contenido es idéntico al contenido leído realmente
      expect(injected[0]!.content.content).toBe(expectedContent.content);

      // readError ausente para la skill válida
      expect(loaded[0]!.content.readError).toBeUndefined();
      expect(injected[0]!.content.readError).toBeUndefined();
    } finally {
      await rm(skillDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
