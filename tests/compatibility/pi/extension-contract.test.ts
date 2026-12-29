/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import createSkillAutoloaderExtension from "../../../src/adapters/inbound/pi/extension.ts";
import { Container } from "../../../src/bootstrap/container.ts";
import { LifecycleHandler } from "../../../src/adapters/inbound/pi/lifecycle-handler.ts";
import { PiUiAdapter } from "../../../src/adapters/inbound/pi/ui-adapter.ts";
import { InitializeConfiguration } from "../../../src/application/use-cases/initialize-configuration.ts";
import { FilesystemConfigRepository } from "../../../src/adapters/outbound/filesystem/config-repository.adapter.ts";
import { initialAutoLoaderConfig } from "../../../src/domain/value-objects/autoloader-config.ts";
import { MatchEvaluator } from "../../../src/application/services/match-evaluator.ts";
import type {
  ExtensionContext,
  ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";
import { DiscoverSkills } from "../../../src/application/use-cases/discover-skills.ts";
import { ResolveSkills } from "../../../src/application/use-cases/resolve-skills.ts";
import { LoadSkills } from "../../../src/application/use-cases/load-skills.ts";
import { ManageSkillPolicy } from "../../../src/application/use-cases/manage-skill-policy.ts";
import { FilesystemSkillContentReader } from "../../../src/adapters/outbound/filesystem/skill-content.adapter.ts";
import type { SkillCatalogPort } from "../../../src/application/ports/skill-catalog.port.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";
import type { ResolvedSkill } from "../../../src/application/use-cases/resolve-skills.ts";
import type { LoadedSkill } from "../../../src/application/use-cases/load-skills.ts";
import type { Preferences } from "../../../src/domain/value-objects/autoloader-config.ts";

const FIXTURES = new URL("../../../tests/fixtures/", import.meta.url);
const RUST_SKILL_MD = fileURLToPath(
  new URL("./skills/rust-development/SKILL.md", FIXTURES),
);

let agentDir = "";
let previousAgentDir: string | undefined = undefined;

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

/**
 * Minimal in-memory `ExtensionAPI` double: records `on` lifecycle hooks and
 * `registerCommand` options objects, exactly as the real Pi API receives them.
 */
class FakeExtensionAPI {
  readonly events = new Map<
    string,
    (event: unknown, ctx: unknown) => unknown
  >();
  readonly commands = new Map<
    string,
    {
      readonly description?: string;
      readonly handler: (args: unknown, ctx: unknown) => Promise<unknown>;
    }
  >();

  on(event: string, handler: Function): () => void {
    this.events.set(event, handler as (event: unknown, ctx: unknown) => void);
    return () => {};
  }

  registerCommand(
    name: string,
    options: {
      readonly description?: string;
      readonly handler: (args: unknown, ctx: unknown) => Promise<unknown>;
    },
  ): void {
    this.commands.set(name, options);
  }
}

class FakeCatalog implements SkillCatalogPort {
  async discover(): Promise<readonly Skill[]> {
    return [];
  }
}

class FakeResolveSkills {
  async execute(): Promise<readonly ResolvedSkill[]> {
    return [];
  }
}

class FakeLoadSkills {
  async execute(
    _skills: readonly Skill[],
    _reasonFor: (skill: Skill) => string,
  ): Promise<readonly LoadedSkill[]> {
    return [];
  }
}

class FakeManageSkillPolicy {
  async execute(
    _identity: {
      readonly name: string;
      readonly scope: string;
      readonly source: string;
    },
    _policy: "always" | "match" | "optional" | "disabled",
    _matchRule?: unknown,
  ): Promise<void> {
    return;
  }
}

beforeAll(async () => {
  previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  agentDir = await mkdtemp(join(tmpdir(), "skill-autoloader-extension-"));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterAll(async () => {
  if (previousAgentDir === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
  await rm(agentDir, { recursive: true, force: true }).catch(() => {});
});

function interactiveCtx(ui: unknown): ExtensionContext {
  return {
    mode: "tui",
    hasUI: true,
    ui,
    cwd: "/",
    isProjectTrusted: () => true,
  } as unknown as ExtensionContext;
}

describe("Pi extension contract", () => {
  it("is loadable through the default entrypoint", () => {
    const pi = new FakeExtensionAPI();
    expect(() => createSkillAutoloaderExtension(pi)).not.toThrow();
    expect(pi.events.has("session_start")).toBe(true);
    expect(pi.events.has("before_agent_start")).toBe(true);
    expect(pi.commands.has("skill-autoloader")).toBe(true);
  });

  it("registers session_start, before_agent_start and the skill-autoloader command", () => {
    const pi = new FakeExtensionAPI();
    new Container(pi).build();
    expect(pi.events.has("session_start")).toBe(true);
    expect(pi.events.has("before_agent_start")).toBe(true);

    const command = pi.commands.get("skill-autoloader");
    expect(command).toBeDefined();
    // `registerCommand` receives an options object ({ description, handler }),
    // never a bare function.
    expect(command?.description).toContain("skill autoloader");
    expect(typeof command?.handler).toBe("function");
  });

  it("before_agent_start injects only skill_autoloader from the event inventory", async () => {
    const configRepository = new FilesystemConfigRepository();
    const config = initialAutoLoaderConfig();
    config.skills["rust-development:user:pi"] = {
      identity: "rust-development:user:pi",
      policy: "always",
    };
    await configRepository.update(() => ({
      config,
      result: undefined,
    }));

    const pi = new FakeExtensionAPI();
    new Container(pi).build();
    const beforeAgentStart = pi.events.get("before_agent_start");
    expect(beforeAgentStart).toBeDefined();

    const sections: Record<string, string> = { other: "keep me" };
    await (beforeAgentStart as (event: unknown, ctx: unknown) => Promise<void>)(
      {
        type: "before_agent_start",
        systemPrompt: "",
        systemPromptOptions: {
          skills: [
            {
              name: "rust-development",
              filePath: RUST_SKILL_MD,
              sourceInfo: { scope: "user", origin: "top-level", source: "pi" },
            },
          ],
          sections,
        },
      },
      interactiveCtx({}),
    );

    expect(sections.skill_autoloader).toBeDefined();
    expect(sections.skill_autoloader).toContain("# Skill: rust-development");
    expect(sections.skill_autoloader).toContain("- origin: pi");
    expect(sections.skill_autoloader).toContain("- baseDir:");
    expect(sections.skill_autoloader).toContain("always");
    expect(sections.skill_autoloader).toContain("- activation reason:");
    expect(sections.other).toBe("keep me");
  });

  it("dispatches every /skill-autoloader subcommand and diagnoses unknown ones", async () => {
    const pi = new FakeExtensionAPI();
    new Container(pi).build();
    const command = pi.commands.get("skill-autoloader");
    expect(command).toBeDefined();
    expect(typeof command?.handler).toBe("function");

    const notified: { message: string; kind?: string }[] = [];
    const ctx = interactiveCtx({
      notify: (message: string, type?: string) => {
        notified.push({ message, kind: type });
      },
    });

    const run = (args: string) =>
      (command!.handler as (args: string, ctx: unknown) => Promise<void>)(
        args,
        ctx,
      );

    await run("");
    await run("list");
    await run("status");
    await run("reset");
    await run("diagnostics");
    await run("setup");

    const infos = notified.filter((n) => n.kind === "info");
    expect(infos.length).toBeGreaterThanOrEqual(3);

    await run("bogus");
    const errors = notified.filter((n) => n.kind === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain("Unknown /skill-autoloader");
  });

  it("offers onboarding via ctx.ui.select and saves nothing when cancelled", async () => {
    const configRepository = new FilesystemConfigRepository();
    const initializeConfiguration = new InitializeConfiguration(
      configRepository,
      logger,
    );
    const selectCalls: number[] = [];
    const ui = {
      select: async () => {
        selectCalls.push(1);
        return undefined;
      },
      confirm: async () => false,
      input: async () => undefined,
      editor: async () => undefined,
      notify: () => {},
    } as unknown as ExtensionUIContext;

    const handler = new LifecycleHandler(
      initializeConfiguration,
      new DiscoverSkills(new FakeCatalog(), logger),
      new ResolveSkills(new FakeCatalog(), configRepository, logger),
      new LoadSkills(
        new FakeCatalog(),
        new FilesystemSkillContentReader(),
        {
          inject: async (_sections: any, skills: any) => {},
          clear: async (_sections: any) => {},
        },
        logger,
        () => Promise.resolve(initialAutoLoaderConfig().preferences),
      ),
      new ManageSkillPolicy(configRepository, logger),
      {
        inject: async (_sections: any, skills: any) => {},
        clear: async (_sections: any) => {},
      },
      (_ctx: ExtensionContext) => new PiUiAdapter(ui),
      new MatchEvaluator(),
      configRepository,
      logger,
    );

    await handler.handleSessionStart(interactiveCtx(ui));

    expect(selectCalls).toEqual([1]);
    expect(await configRepository.read()).toEqual(initialAutoLoaderConfig());
  });

  it("opens no dialogs in non-interactive hosts", async () => {
    const configRepository = new FilesystemConfigRepository();
    const initializeConfiguration = new InitializeConfiguration(
      configRepository,
      logger,
    );
    const ui = {
      select: async () => {
        throw new Error("select must not be called outside interactive hosts");
      },
      confirm: async () => {
        throw new Error("confirm must not be called outside interactive hosts");
      },
      input: async () => {
        throw new Error("input must not be called outside interactive hosts");
      },
      editor: async () => {
        throw new Error("editor must not be called outside interactive hosts");
      },
      notify: () => {},
    } as unknown as ExtensionUIContext;

    const handler = new LifecycleHandler(
      initializeConfiguration,
      new DiscoverSkills(new FakeCatalog(), logger),
      new ResolveSkills(new FakeCatalog(), configRepository, logger),
      new LoadSkills(
        new FakeCatalog(),
        new FilesystemSkillContentReader(),
        {
          inject: async (_sections: any, skills: any) => {},
          clear: async (_sections: any) => {},
        },
        logger,
        () => Promise.resolve(initialAutoLoaderConfig().preferences),
      ),
      new ManageSkillPolicy(configRepository, logger),
      {
        inject: async (_sections: any, skills: any) => {},
        clear: async (_sections: any) => {},
      },
      (_ctx: ExtensionContext) => new PiUiAdapter(ui),
      new MatchEvaluator(),
      configRepository,
      logger,
    );

    await handler.handleSessionStart({
      mode: "print",
      hasUI: false,
      ui,
      cwd: "/",
      isProjectTrusted: () => true,
    } as unknown as ExtensionContext);
    expect(await configRepository.read()).toEqual(initialAutoLoaderConfig());
  });
});

/* eslint-enable */
