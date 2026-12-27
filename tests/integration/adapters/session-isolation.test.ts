// R1/R3 — Session isolation between concurrent invocations sharing ONE Container.
// Tests that two `before_agent_start` events through the same Container do not
// contaminate each other's sections, inventory, trust, or cwd.

import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Container } from "../../../src/bootstrap/container.ts";
import type {
  ExtensionContext,
  BeforeAgentStartEvent,
  PiSkill,
} from "@earendil-works/pi-coding-agent";
import type { PiInventorySkill } from "../../../src/application/ports/skill-catalog.port.ts";

/**
 * Fake ExtensionAPI that records `before_agent_start` handlers and replays
 * them against the same Container instance.
 */
class FakeExtensionAPI {
  readonly beforeAgentStartHandlers = new Array<
    (
      event: BeforeAgentStartEvent,
      ctx: ExtensionContext,
    ) => void | Promise<void>
  >();

  on(
    event: "before_agent_start",
    handler: (
      event: BeforeAgentStartEvent,
      ctx: ExtensionContext,
    ) => void | Promise<void>,
  ): void;
  on(
    event: "session_start",
    handler: (event: unknown, ctx: ExtensionContext) => void | Promise<void>,
  ): void;
  on(
    event: string,
    handler: (event: unknown, ctx: ExtensionContext) => void | Promise<void>,
  ): void {
    if (event === "before_agent_start") {
      this.beforeAgentStartHandlers.push(handler);
    }
  }

  registerCommand(): void {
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

function makeCtx(cwd: string, trusted: boolean): ExtensionContext {
  return {
    mode: "tui",
    hasUI: true,
    ui: {
      select: () => undefined,
      confirm: () => false,
      input: () => undefined,
      editor: () => undefined,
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
): BeforeAgentStartEvent {
  return {
    type: "before_agent_start",
    systemPrompt: "",
    messageType: "user",
    prompt: "",
    systemPromptOptions: {
      sections,
      cwd,
      contextFiles: [],
      // El Container re-casta internamente a `readonly unknown[]` (container.ts:194),
      // así que aquí basta con un cast explícito en la frontera de prueba entre
      // PiInventorySkill (proyecto) y PiSkill (tipo de Pi). Sin este cast no compila.
      skills: skills as unknown as PiSkill[],
    },
  };
}

describe("R1/R3 — Session isolation through shared Container", () => {
  it("S01: two concurrent sessions with different inventories, trust, cwd and sections do not contaminate each other", async () => {
    const agentDir = await setupAgentDir();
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

      // Session A: trusted project with skill-a
      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("skill-a", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = { existing: "keep" };
      const ctxA = makeCtx("/workspace/project-a", true);

      // Session B: untrusted project with skill-b
      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("skill-b", "user", agentDir),
      ];
      const sectionsB: Record<string, string> = { other: "keep" };
      const ctxB = makeCtx("/workspace/project-b", false);

      // Interleave: A starts, B starts and completes, then A completes.
      const promiseA = handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);

      // B runs fully while A is suspended
      await handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);

      // A completes
      await promiseA;

      // Session A's sections should contain skill-a injected, not skill-b.
      expect(sectionsA.skill_autoloader).toBeDefined();
      expect(sectionsA.skill_autoloader).toContain("skill-a");
      expect(sectionsA.skill_autoloader).not.toContain("skill-b");

      // Session B (user scope - always allowed even when untrusted) should
      // have skill-b injected. But sections must not cross-contaminate.
      expect(sectionsB.skill_autoloader).toBeDefined();
      expect(sectionsB.skill_autoloader).toContain("skill-b");
      expect(sectionsB.other).toBe("keep");
    } finally {
      process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("S02: concurrent sessions with reversed completion order do not contaminate", async () => {
    const agentDir = await setupAgentDir();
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

      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("alpha", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx("/workspace/alpha", true);

      const piSkillsB: readonly PiInventorySkill[] = [
        buildPiSkill("beta", "user", agentDir),
      ];
      const sectionsB: Record<string, string> = {};
      const ctxB = makeCtx("/workspace/beta", false);

      // B starts first, then A starts and completes first, then B completes.
      const promiseB = handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);

      await handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);

      await promiseB;

      expect(sectionsA.skill_autoloader).toContain("alpha");
      expect(sectionsA.skill_autoloader).not.toContain("beta");

      // Session B (user scope - always allowed even when untrusted) should
      // have skill-beta injected. But sections must not cross-contaminate.
      expect(sectionsB.skill_autoloader).toBeDefined();
      expect(sectionsB.skill_autoloader).toContain("beta");
      expect(sectionsB.skill_autoloader).not.toContain("alpha");
    } finally {
      process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("S03: session with empty skills list clears only its own section", async () => {
    const agentDir = await setupAgentDir();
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

      // Session A injects skill
      const piSkillsA: readonly PiInventorySkill[] = [
        buildPiSkill("alpha", "project", agentDir),
      ];
      const sectionsA: Record<string, string> = {};
      const ctxA = makeCtx("/workspace/alpha", true);

      // Session B has empty skills - should clear only its own section
      const piSkillsB: readonly PiInventorySkill[] = [];
      const sectionsB: Record<string, string> = { "keep-me": "value" };
      const ctxB = makeCtx("/workspace/beta", false);

      // A runs first
      await handler(makeEvent(sectionsA, piSkillsA, ctxA.cwd), ctxA);

      // B runs with empty skills - clears skill_autoloader
      await handler(makeEvent(sectionsB, piSkillsB, ctxB.cwd), ctxB);

      // A's section was injected
      expect(sectionsA.skill_autoloader).toContain("alpha");

      // B cleared only its own skill_autoloader (never had one)
      expect(sectionsB.skill_autoloader).toBeUndefined();
      expect(sectionsB["keep-me"]).toBe("value");
    } finally {
      process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  describe("C1 — Validación de inventario Pi desde Container real", () => {
    it("C1-23: inventario mixto — Container procesa solo habilidades válidas, no falla", async () => {
      const agentDir = await setupAgentDir();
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

        // Inventario mixto: válido, inválido (null), inválido (nombre vacío), válido
        const piSkills: readonly PiInventorySkill[] = [
          buildPiSkill("skill-valid-1", "project", agentDir),
          null as unknown as PiInventorySkill,
          {
            name: "   ",
            filePath: "/tmp/x/SKILL.md",
          },
          buildPiSkill("skill-valid-2", "user", agentDir),
        ];
        const sections: Record<string, string> = {};
        const ctx = makeCtx("/workspace/project", true);

        // No debe lanzar excepción aunque el inventario tenga registros inválidos
        await handler(makeEvent(sections, piSkills, ctx.cwd), ctx);

        // Solo las habilidades válidas se inyectan
        expect(sections.skill_autoloader).toBeDefined();
        expect(sections.skill_autoloader).toContain("skill-valid-1");
        expect(sections.skill_autoloader).toContain("skill-valid-2");
      } finally {
        process.env.PI_CODING_AGENT_DIR = previousAgentDir;
        await rm(agentDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("C1-24: inventario totalmente inválido — Container no falla, no inyecta skills", async () => {
      const agentDir = await setupAgentDir();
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

        // Todo el inventario es inválido
        const piSkills: readonly PiInventorySkill[] = [
          null as unknown as PiInventorySkill,
          {
            name: "",
            filePath: "/tmp/x/SKILL.md",
          },
          { name: "ok", filePath: "" },
        ];
        const sections: Record<string, string> = { existing: "keep" };
        const ctx = makeCtx("/workspace/project", true);

        await handler(makeEvent(sections, piSkills, ctx.cwd), ctx);

        // No se inyecta skill_autoloader; las secciones existentes se preservan
        expect(sections.skill_autoloader).toBeUndefined();
        expect(sections.existing).toBe("keep");
      } finally {
        process.env.PI_CODING_AGENT_DIR = previousAgentDir;
        await rm(agentDir, { recursive: true, force: true }).catch(() => {});
      }
    });
  });
});
