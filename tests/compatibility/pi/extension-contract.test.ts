import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import { join } from "node:path";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { PiExtensionAdapter } from "../../../src/adapters/inbound/pi/extension.ts";
import { Container } from "../../../src/bootstrap/container.ts";
import { LifecycleHandler } from "../../../src/adapters/inbound/pi/lifecycle-handler.ts";
import { InitializeConfiguration } from "../../../src/application/use-cases/initialize-configuration.ts";
import { FilesystemConfigRepository } from "../../../src/adapters/outbound/filesystem/config-repository.adapter.ts";
import { initialAutoLoaderConfig } from "../../../src/domain/value-objects/autoloader-config.ts";
import { MatchEvaluator } from "../../../src/application/services/match-evaluator.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { InteractionPort } from "../../../src/application/ports/interaction.port.ts";
import type { ConfigRepositoryPort } from "../../../src/application/ports/config-repository.port.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";
import type { SkillCatalogPort } from "../../../src/application/ports/skill-catalog.port.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";
import type { ResolvedSkill } from "../../../src/application/use-cases/resolve-skills.ts";
import type { LoadedSkill } from "../../../src/application/use-cases/load-skills.ts";
import type { PromptInjectorPort } from "../../../src/application/ports/prompt-injector.port.ts";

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

class FakeExtensionAPI implements ExtensionAPI {
  readonly events = new Map<string, (...args: unknown[]) => unknown>();
  readonly commands = new Map<string, (...args: unknown[]) => unknown>();

  on(event: string, handler: (...args: unknown[]) => unknown): void {
    this.events.set(event, handler);
  }

  registerCommand(
    name: string,
    handler: (...args: unknown[]) => unknown,
  ): void {
    this.commands.set(name, handler);
  }
}

class FakeCatalog implements SkillCatalogPort {
  async discover(): Promise<readonly Skill[]> {
    return [];
  }
  async execute(): Promise<readonly Skill[]> {
    return [];
  }
}

class FakeResolveSkills {
  async execute(
    defaultPolicy?: "always" | "match" | "optional" | "disabled",
  ): Promise<readonly ResolvedSkill[]> {
    return [];
  }
}

class FakeLoadSkills {
  async execute(
    skills: readonly Skill[],
    reasonFor: (skill: Skill) => string,
  ): Promise<readonly LoadedSkill[]> {
    return [];
  }
}

class FakeManageSkillPolicy {
  async execute(
    identity: {
      readonly name: string;
      readonly scope: string;
      readonly source: string;
    },
    policy: "always" | "match" | "optional" | "disabled",
    matchRule?: unknown,
  ): Promise<void> {
    return;
  }
}

function recordingInteraction(selectResult: unknown): InteractionPort & {
  readonly notified: readonly { message: string; kind?: string }[];
} {
  const notified: { message: string; kind?: string }[] = [];
  const ui: InteractionPort = {
    select: async () => selectResult,
    confirm: async () => false,
    input: async () => null,
    editor: async () => null,
    notify: (options) => {
      notified.push(options);
    },
  };
  return ui as InteractionPort & {
    readonly notified: readonly { message: string; kind?: string }[];
  };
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

describe("Pi extension contract", () => {
  it("registers session_start, before_agent_start and the skill-autoloader command", () => {
    const pi = new FakeExtensionAPI();
    const adapter = new PiExtensionAdapter(
      pi,
      recordingInteraction(null),
      logger,
    );
    adapter.register();
    expect(pi.events.has("session_start")).toBe(true);
    expect(pi.events.has("before_agent_start")).toBe(true);
    expect(pi.commands.has("skill-autoloader")).toBe(true);
  });

  it("before_agent_start injects only skill_autoloader from the event inventory", async () => {
    const configRepository = new FilesystemConfigRepository();
    const config = initialAutoLoaderConfig();
    config.skills["rust-development:user:pi"] = {
      identity: "rust-development:user:pi",
      policy: "always",
    };
    await configRepository.write(config);

    const pi = new FakeExtensionAPI();
    new Container(pi).build();
    const beforeAgentStart = pi.events.get("before_agent_start");
    expect(beforeAgentStart).toBeDefined();

    const sections: Record<string, string> = { other: "keep me" };
    await (beforeAgentStart as (event: unknown, ctx: unknown) => Promise<void>)(
      {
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
      { host: "tui" } as unknown as ExtensionContext,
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

    const notified: { message: string; kind?: string }[] = [];
    const ctx = {
      ui: {
        notify: (options: { message: string; kind?: string }) => {
          notified.push(options);
        },
      },
    } as unknown as ExtensionContext;

    const run = (args: unknown) =>
      (command as (rawArgs: unknown, ctx: unknown) => Promise<void>)(args, ctx);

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
    const interaction = recordingInteraction(null);
    interaction.select = async () => {
      selectCalls.push(1);
      return null;
    };

    const handler = new LifecycleHandler(
      { trusted: false },
      initializeConfiguration,
      new FakeCatalog(),
      new FakeResolveSkills(),
      new FakeLoadSkills(),
      new FakeManageSkillPolicy(),
      { bindSections: () => {}, inject: async () => {}, clear: async () => {} },
      new MatchEvaluator(),
      interaction,
      configRepository,
      logger,
    );

    await handler.handleSessionStart({
      isProjectTrusted: () => true,
      host: "tui",
    } as unknown as ExtensionContext);

    expect(selectCalls).toEqual([1]);
    expect(await configRepository.read()).toEqual(initialAutoLoaderConfig());
  });

  it("opens no dialogs in non-interactive hosts", async () => {
    const configRepository = new FilesystemConfigRepository();
    const initializeConfiguration = new InitializeConfiguration(
      configRepository,
      logger,
    );
    const interaction: InteractionPort = {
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
    };

    const handler = new LifecycleHandler(
      { trusted: false },
      initializeConfiguration,
      new FakeCatalog(),
      new FakeResolveSkills(),
      new FakeLoadSkills(),
      new FakeManageSkillPolicy(),
      { bindSections: () => {}, inject: async () => {}, clear: async () => {} },
      new MatchEvaluator(),
      interaction,
      configRepository,
      logger,
    );

    await handler.handleSessionStart({
      isProjectTrusted: () => true,
      host: "print",
    } as unknown as ExtensionContext);
    expect(await configRepository.read()).toEqual(initialAutoLoaderConfig());
  });
});
