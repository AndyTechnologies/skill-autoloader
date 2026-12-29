/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { PiUiAdapter } from "../../../src/adapters/inbound/pi/ui-adapter.ts";
import { LifecycleHandler } from "../../../src/adapters/inbound/pi/lifecycle-handler.ts";
import { InitializeConfiguration } from "../../../src/application/use-cases/initialize-configuration.ts";
import { FilesystemConfigRepository } from "../../../src/adapters/outbound/filesystem/config-repository.adapter.ts";
import { initialAutoLoaderConfig } from "../../../src/domain/value-objects/autoloader-config.ts";
import { MatchEvaluator } from "../../../src/application/services/match-evaluator.ts";
import type {
  ExtensionContext,
  ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import type { InteractionPort } from "../../../src/application/ports/interaction.port.ts";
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

let agentDir = "";
let previousAgentDir: string | undefined = undefined;
let previousInteractiveHost: string | undefined = undefined;

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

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
  agentDir = await mkdtemp(join(tmpdir(), "skill-autoloader-gpui-rpc-"));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterAll(async () => {
  if (previousAgentDir === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
  if (previousInteractiveHost === undefined) {
    delete process.env.GENTLE_SHELL_INTERACTIVE_HOST;
  } else {
    process.env.GENTLE_SHELL_INTERACTIVE_HOST = previousInteractiveHost;
  }
  await rm(agentDir, { recursive: true, force: true }).catch(() => {});
});

function handlerWith(
  createInteraction: (ctx: ExtensionContext) => InteractionPort,
): LifecycleHandler {
  return new LifecycleHandler(
    new InitializeConfiguration(new FilesystemConfigRepository(), logger),
    new DiscoverSkills(new FakeCatalog(), logger),
    new ResolveSkills(
      new FakeCatalog(),
      new FilesystemConfigRepository(),
      logger,
    ),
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
    new ManageSkillPolicy(new FilesystemConfigRepository(), logger),
    {
      inject: async (_sections: any, skills: any) => {},
      clear: async (_sections: any) => {},
    },
    createInteraction,
    new MatchEvaluator(),
    new FilesystemConfigRepository(),
    logger,
  );
}

async function withInteractiveHost(
  value: string | undefined,
  action: () => Promise<void>,
): Promise<void> {
  previousInteractiveHost = process.env.GENTLE_SHELL_INTERACTIVE_HOST;
  if (value === undefined) {
    delete process.env.GENTLE_SHELL_INTERACTIVE_HOST;
  } else {
    process.env.GENTLE_SHELL_INTERACTIVE_HOST = value;
  }
  try {
    await action();
  } finally {
    if (previousInteractiveHost === undefined) {
      delete process.env.GENTLE_SHELL_INTERACTIVE_HOST;
    } else {
      process.env.GENTLE_SHELL_INTERACTIVE_HOST = previousInteractiveHost;
    }
    previousInteractiveHost = undefined;
  }
}

function rpcCtx(ui: unknown): ExtensionContext {
  return {
    mode: "rpc",
    hasUI: true,
    ui,
    cwd: "/",
    isProjectTrusted: () => false,
  } as unknown as ExtensionContext;
}

function silentUi(): ExtensionUIContext {
  return {
    select: async () => undefined,
    confirm: async () => false,
    input: async () => undefined,
    editor: async () => undefined,
    notify: () => {},
  } as unknown as ExtensionUIContext;
}

describe("gpui-rpc contract", () => {
  it("maps select/confirm/input/editor/notify to the host dialogs", async () => {
    const dialogs: string[] = [];
    const ui = {
      select: async (_title: string, options: string[]) => {
        dialogs.push("select");
        return options[0];
      },
      confirm: async (_title: string, _message: string) => {
        dialogs.push("confirm");
        return true;
      },
      input: async (_title: string, _placeholder?: string) => {
        dialogs.push("input");
        return "text";
      },
      editor: async (_title: string, _prefill?: string) => {
        dialogs.push("editor");
        return "json";
      },
      notify: (_message: string, _type?: "info" | "warning" | "error") => {
        dialogs.push("notify");
      },
    } as unknown as ExtensionUIContext;

    const port = new PiUiAdapter(ui);
    expect(
      await port.select({ items: [{ label: "a", value: "a" }], prompt: "p" }),
    ).toBe("a");
    expect(await port.confirm({ prompt: "p" })).toBe(true);
    expect(await port.input({ prompt: "p" })).toBe("text");
    expect(await port.editor({ prompt: "p" })).toBe("json");
    port.notify({ message: "m" });
    expect(dialogs).toEqual(["select", "confirm", "input", "editor", "notify"]);
  });

  it("treats cancelled dialogs as null or false", async () => {
    const port = new PiUiAdapter(silentUi());

    expect(await port.select({ items: [], prompt: "p" })).toBe(null);
    expect(await port.confirm({ prompt: "p" })).toBe(false);
    expect(await port.input({ prompt: "p" })).toBe(null);
    expect(await port.editor({ prompt: "p" })).toBe(null);
  });

  it("treats dialog failures as cancellation", async () => {
    const ui = {
      select: async () => {
        throw new Error("dialog crashed");
      },
      confirm: async () => {
        throw new Error("dialog crashed");
      },
      input: async () => {
        throw new Error("dialog crashed");
      },
      editor: async () => {
        throw new Error("dialog crashed");
      },
      notify: () => {},
    } as unknown as ExtensionUIContext;
    const port = new PiUiAdapter(ui);

    expect(await port.select({ items: [], prompt: "p" })).toBe(null);
    expect(await port.confirm({ prompt: "p" })).toBe(false);
    expect(await port.input({ prompt: "p" })).toBe(null);
    expect(await port.editor({ prompt: "p" })).toBe(null);
  });

  it("awaits slow dialogs instead of imposing its own timeout", async () => {
    let resolveSelect!: (value: string) => void;
    const ui = {
      select: async () =>
        new Promise<string | undefined>((resolve) => {
          resolveSelect = resolve;
        }),
      confirm: async () => false,
      input: async () => undefined,
      editor: async () => undefined,
      notify: () => {},
    } as unknown as ExtensionUIContext;
    const port = new PiUiAdapter(ui);

    const promise = port.select({
      items: [{ label: "a", value: "a" }],
      prompt: "p",
    });
    setTimeout(() => resolveSelect("a"), 50);
    await expect(promise).resolves.toBe("a");
  });

  it("offers onboarding in rpc only when GENTLE_SHELL_INTERACTIVE_HOST=1", async () => {
    await withInteractiveHost("1", async () => {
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
      const handler = handlerWith(() => new PiUiAdapter(ui));
      await handler.handleSessionStart(rpcCtx(ui));
      expect(selectCalls).toEqual([1]);
      expect(await new FilesystemConfigRepository().read()).toEqual(
        initialAutoLoaderConfig(),
      );
    });

    await withInteractiveHost(undefined, async () => {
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
      const handler = handlerWith(() => new PiUiAdapter(ui));
      await handler.handleSessionStart(rpcCtx(ui));
      expect(selectCalls).toEqual([]);
      expect(await new FilesystemConfigRepository().read()).toEqual(
        initialAutoLoaderConfig(),
      );
    });
  });

  it("uses only ctx.ui primitives and no GPUI-specific UI", async () => {
    const touched: string[] = [];
    const ui = new Proxy(
      {},
      {
        get: (_target, prop: string) => {
          touched.push(prop);
          return () => {};
        },
      },
    ) as unknown as ExtensionUIContext;

    const port = new PiUiAdapter(ui);
    await port.select({ items: [], prompt: "p" });
    await port.confirm({ prompt: "p" });
    await port.input({ prompt: "p" });
    await port.editor({ prompt: "p" });
    port.notify({ message: "p" });

    expect(touched.sort()).toEqual([
      "confirm",
      "editor",
      "input",
      "notify",
      "select",
    ]);
  });
});

/* eslint-enable */
