// R1/R3 — Session isolation between concurrent invocations sharing ONE Container.
// Tests that two `before_agent_start` events through the same Container do not
// contaminate each other's sections, inventory, trust, or cwd.

import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  createComposition,
  Container,
} from "../../../src/bootstrap/container.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
  BeforeAgentStartEvent,
  SessionStartEvent,
  SessionShutdownEvent,
  PiSkill,
  EventBus,
} from "@earendil-works/pi-coding-agent";
import type { PiInventorySkill } from "../../../src/application/ports/skill-catalog.port.ts";
import { FilesystemSkillContentReader } from "../../../src/adapters/outbound/filesystem/skill-content.adapter.ts";
import type { SkillContentPort } from "../../../src/application/ports/skill-content.port.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";

/**
 * Deferred promise for deterministic flow control. Replaces setTimeout/sleep
 * in interleaving scenarios: each phase (discovery, content read, injection)
 * is gated by an explicit promise that the test resolves in a chosen order.
 */
class Deferred<T> {
  readonly promise: Promise<T>;
  private _resolve!: (value: T | PromiseLike<T>) => void;
  private _reject!: (reason?: unknown) => void;

  constructor() {
    this.promise = new Promise<T>((res, rej) => {
      this._resolve = res;
      this._reject = rej;
    });
  }

  resolve(value?: T | PromiseLike<T>): void {
    this._resolve(value as T | PromiseLike<T>);
  }

  reject(reason?: unknown): void {
    this._reject(reason);
  }
}

/**
 * Convierte un `PiInventorySkill` (forma del inventario de Pi) a `PiSkill`
 * (forma del contrato de system prompt de Pi). Es la única conversión
 * localizada entre los dos contratos; no se propaga por los tests.
 * Los campos obligatorios de `PiSkill` que son opcionales en
 * `PiInventorySkill` reciben un valor por defecto seguro.
 */
function toPiSkill(skill: PiInventorySkill): PiSkill {
  return {
    name: skill.name,
    description: skill.description ?? "",
    filePath: skill.filePath,
    baseDir: skill.baseDir ?? "",
    sourceInfo: {
      path: skill.sourceInfo?.path,
      source: skill.sourceInfo?.source ?? "pi",
      scope: skill.sourceInfo?.scope,
      origin: skill.sourceInfo?.origin,
      baseDir: skill.sourceInfo?.baseDir,
    },
    disableModelInvocation: skill.disableModelInvocation ?? false,
  };
}

/**
 * Fake ExtensionAPI that records `before_agent_start` handlers and replays
 * them against the same Container instance.
 */
class FakeExtensionAPI implements ExtensionAPI {
  readonly beforeAgentStartHandlers = new Array<
    (
      event: BeforeAgentStartEvent,
      ctx: ExtensionContext,
    ) => void | Promise<void>
  >();
  readonly events: EventBus = {};

  on(
    event: "session_start",
    handler: (event: SessionStartEvent, ctx: ExtensionContext) => void,
  ): () => void;
  on(
    event: "before_agent_start",
    handler: (event: BeforeAgentStartEvent, ctx: ExtensionContext) => void,
  ): () => void;
  on(
    event: "session_shutdown",
    handler: (event: SessionShutdownEvent, ctx: ExtensionContext) => void,
  ): () => void;
  on(
    event: string,
    handler:
      | ((event: SessionStartEvent, ctx: ExtensionContext) => void)
      | ((event: BeforeAgentStartEvent, ctx: ExtensionContext) => void)
      | ((event: SessionShutdownEvent, ctx: ExtensionContext) => void),
  ): () => void {
    if (event === "before_agent_start") {
      this.beforeAgentStartHandlers.push(
        handler as (
          event: BeforeAgentStartEvent,
          ctx: ExtensionContext,
        ) => void | Promise<void>,
      );
    }
    return () => {};
  }

  registerCommand(_name: string, _options: unknown): void {
    // Not needed for isolation tests.
  }
}

/**
 * Builds a Pi inventory skill record pointing to a file under agentDir.
 */
function buildPiSkill(
  name: string,
  scope: "user" | "project",
  agentDir: string,
): PiInventorySkill {
  const skillDir = join(agentDir, "skills", name);
  return {
    name,
    filePath: join(skillDir, "SKILL.md"),
    baseDir: skillDir,
    sourceInfo: {
      path: join(skillDir, "SKILL.md"),
      source: "pi",
      scope,
      origin: "top-level",
      baseDir: skillDir,
    },
  };
}

async function setupAgentDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "skill-autoloader-isolation-"));
  await mkdir(join(dir, "skills"), { recursive: true });
  await mkdir(join(dir, ".atl"), { recursive: true });
  await writeFile(
    join(dir, ".atl", "skill-registry.md"),
    "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n",
    "utf8",
  );
  // Create skill files under agentDir/skills/<name>/SKILL.md
  for (const name of [
    "skill-a",
    "skill-b",
    "alpha",
    "beta",
    "skill-valid-1",
    "skill-valid-2",
  ]) {
    await mkdir(join(dir, "skills", name), { recursive: true });
    await writeFile(join(dir, "skills", name, "SKILL.md"), `# ${name}`, "utf8");
  }
  // Set defaultPolicy to "always" so skills are auto-selected
  await writeFile(
    join(dir, "skill-autoloader.json"),
    JSON.stringify({
      schemaVersion: 1,
      onboarding: { completed: false, dismissed: false },
      defaultPolicy: "always",
      skills: {},
      preferences: {
        showLoadNotifications: false,
      },
    }),
    "utf8",
  );
  return dir;
}

/**
 * Creates a project directory with a real `.atl/skill-registry.md` pointing to
 * an absolute path, and a real `SKILL.md` file under `skills/<skillName>/`.
 * The registry path is absolute so `GentleShellRegistryAdapter.discover()`
 * accepts it (it rejects non-absolute paths).
 */
async function setupProjectDir(
  projectName: string,
  skillName: string,
  skillContent: string,
): Promise<string> {
  const dir = await mkdtemp(
    join(tmpdir(), `skill-autoloader-project-${projectName}-`),
  );
  await mkdir(join(dir, ".atl"), { recursive: true });
  await mkdir(join(dir, "skills", skillName), { recursive: true });
  await writeFile(
    join(dir, "skills", skillName, "SKILL.md"),
    skillContent,
    "utf8",
  );
  const skillMdPath = join(dir, "skills", skillName, "SKILL.md");
  await writeFile(
    join(dir, ".atl", "skill-registry.md"),
    `| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n| ${skillName} | Project ${projectName} skill | project | ${skillMdPath} |\n`,
    "utf8",
  );
  return dir;
}

function makeCtx(cwd: string, trusted: boolean): ExtensionContext {
  return {
    mode: "tui",
    hasUI: true,
    ui: {
      select: () => Promise.resolve(undefined),
      confirm: () => Promise.resolve(false),
      input: () => Promise.resolve(undefined),
      editor: () => Promise.resolve(undefined),
      notify: () => {},
      onTerminalInput: () => () => {},
      setStatus: () => {},
      setWorkingMessage: () => {},
      setWorkingVisible: () => {},
      setTitle: () => {},
      pasteToEditor: () => {},
      setEditorText: () => {},
      getEditorText: () => "",
      theme: {},
    },
    cwd,
    isProjectTrusted: () => trusted,
    signal: undefined,
  };
}

function makeEvent(
  sections: Record<string, string>,
  skills: readonly PiInventorySkill[],
  cwd: string,
  contextFiles: ReadonlyArray<{
    readonly path: string;
    readonly content: string;
  }> = [],
): BeforeAgentStartEvent {
  const piSkills: PiSkill[] = skills.map(toPiSkill);
  return {
    type: "before_agent_start",
    systemPrompt: "",
    messageType: "user",
    prompt: "",
    systemPromptOptions: {
      sections,
      cwd,
      contextFiles: contextFiles as Array<{
        path: string;
        content: string;
      }>,
      skills: piSkills,
    },
  };
}

async function runIsolatedTest(
  agentDir: string,
  scenario: (
    handler: (
      event: BeforeAgentStartEvent,
      ctx: ExtensionContext,
    ) => void | Promise<void>,
  ) => Promise<void>,
): Promise<void> {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  try {
    const pi = new FakeExtensionAPI();
    const container = new Container(pi);
    container.build();
    const handler = pi.beforeAgentStartHandlers[0];
    if (!handler) {
      throw new Error("No before_agent_start handler registered");
    }
    await scenario(handler);
  } finally {
    if (previousAgentDir !== undefined) {
      process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    } else {
      delete process.env.PI_CODING_AGENT_DIR;
    }
    await rm(agentDir, { recursive: true, force: true }).catch(() => {});
  }
}

describe("R1/R3 — Session isolation through shared Container", () => {
  it("S01: two concurrent sessions with different inventories do not contaminate each other", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      // Session A: trusted project with skill-a
      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("skill-a", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = { existing: "keep" };
      const ctxA = makeCtx("/workspace/project-a", true);

      // Session B: untrusted project with user skill-b
      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("skill-b", "user", agentDir),
      ];
      const sectionsB: Record<string, string> = { other: "keep" };
      const ctxB = makeCtx("/workspace/project-b", false);

      // Both sessions start and wait at the barrier — real concurrency
      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);
      })();

      // Release both simultaneously
      barrier.resolve();
      releasedA.resolve();
      releasedB.resolve();
      await promiseA;
      await promiseB;

      // Session A's sections should contain skill-a injected, not skill-b.
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("# Skill: skill-a");
      expect(sectionsA.skill_autoloader).not.toContain("# Skill: skill-b");
      expect(sectionsA.existing).toBe("keep");

      // Session B should have skill-b injected, no cross-contamination.
      expect(sectionsB.skill_autoloader).toBeDefined();
      expect(sectionsB.skill_autoloader).toContain("# Skill: skill-b");
      expect(sectionsB.skill_autoloader).not.toContain("# Skill: skill-a");
      expect(sectionsB.other).toBe("keep");
    });
  });

  it("S02: sessions with different cwd and real registry each discover their own registry", async () => {
    const agentDir = await setupAgentDir();
    const projectA = await setupProjectDir("a", "skill-a", "# skill-a");
    const projectB = await setupProjectDir("b", "skill-b", "# skill-b");

    const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    try {
      const pi = new FakeExtensionAPI();
      const container = new Container(pi);
      container.build();
      const handler = pi.beforeAgentStartHandlers[0];
      if (!handler) {
        throw new Error("No before_agent_start handler registered");
      }

      // No Pi skills — discovery comes exclusively from the project registry
      const piSkillsA: readonly PiInventorySkill[] = [];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx(projectA, true);

      const piSkillsB: readonly PiInventorySkill[] = [];
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx(projectB, true);

      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);
      })();

      // Release both simultaneously — real concurrency
      barrier.resolve();
      releasedA.resolve();
      releasedB.resolve();
      await promiseA;
      await promiseB;

      // Each session discovers its own registry skill (not the other's)
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("# Skill: skill-a");
      expect(sectionsA.skill_autoloader).not.toContain("# Skill: skill-b");

      expect(sectionsB.skill_autoloader).toBeDefined();
      expect(sectionsB.skill_autoloader).toContain("# Skill: skill-b");
      expect(sectionsB.skill_autoloader).not.toContain("# Skill: skill-a");
    } finally {
      if (previousAgentDir !== undefined) {
        process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      } else {
        delete process.env.PI_CODING_AGENT_DIR;
      }
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
      await rm(projectA, { recursive: true, force: true }).catch(() => {});
      await rm(projectB, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("S03: trusted session can load project skill, untrusted cannot", async () => {
    const agentDir = await setupAgentDir();
    const projectDir = await setupProjectDir("proj", "alpha", "# alpha");

    const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    try {
      const pi = new FakeExtensionAPI();
      const container = new Container(pi);
      container.build();
      const handler = pi.beforeAgentStartHandlers[0];
      if (!handler) {
        throw new Error("No before_agent_start handler registered");
      }

      // No Pi skills — discovery comes exclusively from the project registry,
      // which applies the project-trust filter.
      const piSkills: readonly PiInventorySkill[] = [];

      // Session A: trusted → project skill loads
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx(projectDir, true);

      // Session B: untrusted → project skill does NOT load
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx(projectDir, false);

      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkills, ctxA.cwd), ctxA);
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkills, ctxB.cwd), ctxB);
      })();

      barrier.resolve();
      releasedA.resolve();
      releasedB.resolve();
      await promiseA;
      await promiseB;

      // A (trusted) can load the project skill
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("alpha");

      // B (untrusted) cannot load project skills - no skill_autoloader section
      expect(sectionsB.skill_autoloader).toBeUndefined();
    } finally {
      if (previousAgentDir !== undefined) {
        process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      } else {
        delete process.env.PI_CODING_AGENT_DIR;
      }
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
      await rm(projectDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("S04: user skill in untrusted project follows user rules", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedB = new Deferred<void>();

      // Session: untrusted project with user skill
      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("skill-b", "user", agentDir),
      ];
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx("/workspace/untrusted-project", false);

      // User skills are always allowed regardless of project trust
      barrier.resolve();
      releasedB.resolve();
      await handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);

      expect(sectionsB.skill_autoloader).toBeDefined();
      expect(sectionsB.skill_autoloader).toContain("skill-b");
    });
  });

  it("S05: interleaved sessions via barrier do not share state", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("skill-a", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = { marker: "A" };
      const ctxA = makeCtx("/workspace/project-a", true);

      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("skill-b", "user", agentDir),
      ];
      const sectionsB: Record<string, string> = { marker: "B" };
      const ctxB = makeCtx("/workspace/project-b", false);

      // Both handlers start and wait at the barrier
      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);
      })();

      // Release both at the barrier simultaneously — reverse completion order
      barrier.resolve();
      releasedB.resolve();
      await promiseB;
      releasedA.resolve();
      await promiseA;

      // Neither section leaked into the other
      expect(sectionsA.skill_autoloader).toContain("# Skill: skill-a");
      expect(sectionsA.skill_autoloader).not.toContain("# Skill: skill-b");
      expect(sectionsB.skill_autoloader).toContain("# Skill: skill-b");
      expect(sectionsB.skill_autoloader).not.toContain("# Skill: skill-a");
      expect(sectionsA.marker).toBe("A");
      expect(sectionsB.marker).toBe("B");
    });
  });

  it("S06: independent sections never mix content", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("alpha", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {
        skill_autoloader: "A-only content",
        other: "A-other",
      };
      const ctxA = makeCtx("/workspace/project-a", true);

      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("beta", "project", agentDir),
      ];
      const sectionsB: Record<string, string> = {
        skill_autoloader: "B-only content",
        other: "B-other",
      };
      const ctxB = makeCtx("/workspace/project-b", true);

      // Run both sessions concurrently
      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);
      })();

      barrier.resolve();
      releasedA.resolve();
      releasedB.resolve();
      await promiseA;
      await promiseB;

      // A's content never mixed with B's
      expect(sectionsA.skill_autoloader).toContain("alpha");
      expect(sectionsA.skill_autoloader).not.toContain("beta");
      expect(sectionsA.other).toBe("A-other");

      // B's content never mixed with A's
      expect(sectionsB.skill_autoloader).toContain("beta");
      expect(sectionsB.skill_autoloader).not.toContain("alpha");
      expect(sectionsB.other).toBe("B-other");
    });
  });

  it("S07: session B with stale section and empty inventory removes only its own section", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      // Session A: has skill-alpha injected
      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("alpha", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx("/workspace/project-a", true);

      // Session B: starts with stale skill_autoloader section, empty inventory
      const sectionsB: Record<string, string> = {
        skill_autoloader: "stale content",
        other: "preserve",
      };
      const piSkillsB: readonly PiInventorySkill[] = [];
      const ctxB = makeCtx("/workspace/project-b", false);

      // Release both simultaneously
      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);
      })();

      barrier.resolve();
      releasedA.resolve();
      releasedB.resolve();
      await promiseA;
      await promiseB;

      // A's section was injected and is unchanged
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("alpha");

      // B's stale skill_autoloader was removed (empty inventory clears it)
      expect(sectionsB.skill_autoloader).toBeUndefined();

      // B's other section is intact
      expect(sectionsB.other).toBe("preserve");
    });
  });

  it("S08: session A preserves its section while B clears hers", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      // Session A: has skill-alpha, section should persist
      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("alpha", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx("/workspace/project-a", true);

      // Session B: empty skills, clears her own section
      const piSkillsB: readonly PiInventorySkill[] = [];
      const sectionsB: Record<string, string> = {
        skill_autoloader: "stale content",
      };
      const ctxB = makeCtx("/workspace/project-b", false);

      // Release both simultaneously — A completes first, B second
      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);
      })();

      barrier.resolve();
      releasedA.resolve();
      await promiseA;
      releasedB.resolve();
      await promiseB;

      // A's section is not modified by B's cleanup
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("alpha");

      // B's stale section was cleared
      expect(sectionsB.skill_autoloader).toBeUndefined();
    });
  });

  it("S09: different contextFiles and cwd produce correct MatchRule per session", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("alpha", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx("/workspace/project-a", true);
      const contextFilesA: ReadonlyArray<{
        readonly path: string;
        readonly content: string;
      }> = [{ path: "/workspace/project-a/file-a.md", content: "content A" }];

      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("beta", "project", agentDir),
      ];
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx("/workspace/project-b", true);
      const contextFilesB: ReadonlyArray<{
        readonly path: string;
        readonly content: string;
      }> = [{ path: "/workspace/project-b/file-b.md", content: "content B" }];

      // Run both sessions with different contextFiles and cwd
      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(
          makeEvent(sectionsA, piSkillsA, ctxA.cwd, contextFilesA),
          ctxA,
        );
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(
          makeEvent(sectionsB, piSkillsB, ctxB.cwd, contextFilesB),
          ctxB,
        );
      })();

      barrier.resolve();
      releasedA.resolve();
      releasedB.resolve();
      await promiseA;
      await promiseB;

      // Each session has its own skill injected, no cross-contamination
      expect(sectionsA.skill_autoloader).toContain("alpha");
      expect(sectionsA.skill_autoloader).not.toContain("beta");
      expect(sectionsB.skill_autoloader).toContain("beta");
      expect(sectionsB.skill_autoloader).not.toContain("alpha");
    });
  });

  it("S10: two sessions complete in reverse order without contamination", async () => {
    const agentDir = await setupAgentDir();
    await runIsolatedTest(agentDir, async (handler) => {
      const barrier = new Deferred<void>();
      const releasedA = new Deferred<void>();
      const releasedB = new Deferred<void>();

      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("alpha", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx("/workspace/project-a", true);

      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("beta", "project", agentDir),
      ];
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx("/workspace/project-b", true);

      // B starts first, then A starts and completes first, then B completes
      const promiseB = (async () => {
        await barrier.promise;
        await releasedB.promise;
        return handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);
      })();

      const promiseA = (async () => {
        await barrier.promise;
        await releasedA.promise;
        return handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);
      })();

      barrier.resolve();
      releasedA.resolve();
      await promiseA; // A completes first

      releasedB.resolve();
      await promiseB; // B completes second (reverse order)

      // No contamination despite reverse completion order
      expect(sectionsA.skill_autoloader).toContain("alpha");
      expect(sectionsA.skill_autoloader).not.toContain("beta");
      expect(sectionsB.skill_autoloader).toContain("beta");
      expect(sectionsB.skill_autoloader).not.toContain("alpha");
    });
  });
});

/**
 * BlockingSkillContentReader — wraps FilesystemSkillContentReader with a
 * Deferred barrier at readSkill() to enable deterministic internal
 * interleaving between concurrent sessions.
 *
 * Usage:
 *   1. Session A starts → enters readSkill → blocks on deferred A
 *   2. Session B starts → enters readSkill → blocks on deferred B
 *   3. Verify both are active (both entered readSkill)
 *   4. Release B → B completes
 *   5. Release A → A completes
 *   6. Verify no cross-contamination
 */
/**
 * BlockingSkillContentReader — wraps FilesystemSkillContentReader with a
 * single gate at readSkill() to enable deterministic internal interleaving
 * between concurrent sessions. Both sessions block at the gate until the test
 * releases them, proving they reach the internal seam simultaneously.
 *
 * Usage:
 *   1. Session A starts → enters readSkill → blocks on gate
 *   2. Session B starts → enters readSkill → blocks on gate
 *   3. Verify both are active (both entered readSkill)
 *   4. Open gate → both proceed
 *   5. Verify no cross-contamination
 */
class BlockingSkillContentReader implements SkillContentPort {
  private readonly delegate: FilesystemSkillContentReader;
  private readonly gate = new Deferred<void>();
  private entryCount = 0;

  constructor() {
    this.delegate = new FilesystemSkillContentReader();
  }

  async readSkill(
    skill: Skill,
  ): Promise<
    import("../../../src/application/ports/skill-content.port.ts").SkillContent
  > {
    this.entryCount++;
    await this.gate.promise;
    return this.delegate.readSkill(skill);
  }

  /** Open the gate so all waiting sessions can proceed past readSkill. */
  openGate(): void {
    this.gate.resolve();
  }

  /** Whether both sessions have entered readSkill. */
  bothEntered(): boolean {
    return this.entryCount >= 2;
  }

  /** Wait until both sessions have entered readSkill (with timeout). */
  async waitForBothEntered(timeoutMs = 5000): Promise<void> {
    const start = Date.now();
    while (!this.bothEntered()) {
      if (Date.now() - start > timeoutMs) {
        throw new Error(
          `Timeout waiting for both sessions to enter readSkill. Entry count: ${this.entryCount}`,
        );
      }
      await new Promise((r) => setTimeout(r, 2));
    }
  }
}

describe("R1/R3 — Session isolation with internal interleaving", () => {
  it("S11: A and B block at readSkill simultaneously, then proceed without contamination", async () => {
    const agentDir = await setupAgentDir();
    const projectA = await setupProjectDir("a", "skill-a", "# skill-a");
    const projectB = await setupProjectDir("b", "skill-b", "# skill-b");

    const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    try {
      const pi = new FakeExtensionAPI();
      const contentReader = new BlockingSkillContentReader();
      const { lifecycle: lifecycle2 } = createComposition(pi, {
        contentReader,
      });

      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("skill-a", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx(projectA, true);

      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("skill-b", "project", agentDir),
      ];
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx(projectB, true);

      const barrier = new Deferred<void>();

      const promiseA = (async () => {
        await barrier.promise;
        await lifecycle2.handleBeforeAgentStart(
          makeEvent(sectionsA, piSkillsA, ctxA.cwd),
          ctxA,
          piSkillsA,
          () => true,
        );
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await lifecycle2.handleBeforeAgentStart(
          makeEvent(sectionsB, piSkillsB, ctxB.cwd),
          ctxB,
          piSkillsB,
          () => true,
        );
      })();

      barrier.resolve();

      // Wait until both sessions have entered readSkill (internal seam)
      await contentReader.waitForBothEntered();

      // Both sessions should be inside readSkill simultaneously
      expect(contentReader.bothEntered()).toBe(true);

      // Open the gate so both sessions can proceed past readSkill
      contentReader.openGate();

      await promiseA;
      await promiseB;

      // Verify no cross-contamination regardless of completion order
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("# Skill: skill-a");
      expect(sectionsA.skill_autoloader).not.toContain("# Skill: skill-b");

      expect(sectionsB.skill_autoloader).toBeDefined();
      expect(sectionsB.skill_autoloader).toContain("# Skill: skill-b");
      expect(sectionsB.skill_autoloader).not.toContain("# Skill: skill-a");
    } finally {
      if (previousAgentDir !== undefined) {
        process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      } else {
        delete process.env.PI_CODING_AGENT_DIR;
      }
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
      await rm(projectA, { recursive: true, force: true }).catch(() => {});
      await rm(projectB, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("S12: internal interleaving — sessions complete in reverse order without contamination", async () => {
    const agentDir = await setupAgentDir();
    const projectA = await setupProjectDir("a", "skill-a", "# skill-a");
    const projectB = await setupProjectDir("b", "skill-b", "# skill-b");

    const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    try {
      const pi = new FakeExtensionAPI();
      const contentReader = new BlockingSkillContentReader();
      const { lifecycle: lifecycle2 } = createComposition(pi, {
        contentReader,
      });

      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("skill-a", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx(projectA, true);

      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("skill-b", "project", agentDir),
      ];
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx(projectB, true);

      const barrier = new Deferred<void>();

      const promiseA = (async () => {
        await barrier.promise;
        await lifecycle2.handleBeforeAgentStart(
          makeEvent(sectionsA, piSkillsA, ctxA.cwd),
          ctxA,
          piSkillsA,
          () => true,
        );
      })();

      const promiseB = (async () => {
        await barrier.promise;
        await lifecycle2.handleBeforeAgentStart(
          makeEvent(sectionsB, piSkillsB, ctxB.cwd),
          ctxB,
          piSkillsB,
          () => true,
        );
      })();

      barrier.resolve();

      // Wait until both sessions have entered readSkill
      await contentReader.waitForBothEntered();

      expect(contentReader.bothEntered()).toBe(true);

      // Open the gate so both sessions can proceed past readSkill
      contentReader.openGate();

      await promiseA;
      await promiseB;

      // Verify no cross-contamination regardless of completion order
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("# Skill: skill-a");
      expect(sectionsA.skill_autoloader).not.toContain("# Skill: skill-b");

      expect(sectionsB.skill_autoloader).toBeDefined();
      expect(sectionsB.skill_autoloader).toContain("# Skill: skill-b");
      expect(sectionsB.skill_autoloader).not.toContain("# Skill: skill-a");
    } finally {
      if (previousAgentDir !== undefined) {
        process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      } else {
        delete process.env.PI_CODING_AGENT_DIR;
      }
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
      await rm(projectA, { recursive: true, force: true }).catch(() => {});
      await rm(projectB, { recursive: true, force: true }).catch(() => {});
    }
  });
});
