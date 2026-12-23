import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  SessionStartEvent,
  BeforeAgentStartEvent,
} from "@earendil-works/pi-coding-agent";
import { realpathSync } from "node:fs";

import type { InteractionPort } from "../application/ports/interaction.port.ts";
import type { LoggerPort } from "../application/ports/logger.port.ts";
import type { Skill } from "../domain/entities/skill.ts";
import { skillIdToString } from "../domain/value-objects/skill-id.ts";
import type { PiInventorySkill } from "../adapters/outbound/pi/skill-inventory.adapter.ts";
import { PiSkillInventoryAdapter } from "../adapters/outbound/pi/skill-inventory.adapter.ts";
import { GentleShellRegistryAdapter } from "../adapters/outbound/gentle-shell/registry.adapter.ts";
import { FilesystemConfigRepository } from "../adapters/outbound/filesystem/config-repository.adapter.ts";
import { FilesystemSkillContentReader } from "../adapters/outbound/filesystem/skill-content.adapter.ts";
import { PiSystemPromptAdapter } from "../adapters/inbound/pi/system-prompt.adapter.ts";
import { PiUiAdapter } from "../adapters/inbound/pi/ui-adapter.ts";
import { CommandHandler } from "../adapters/inbound/pi/command-handler.ts";
import { LifecycleHandler } from "../adapters/inbound/pi/lifecycle-handler.ts";
import { DiscoverSkills } from "../application/use-cases/discover-skills.ts";
import { ResolveSkills } from "../application/use-cases/resolve-skills.ts";
import { LoadSkills } from "../application/use-cases/load-skills.ts";
import { ManageSkillPolicy } from "../application/use-cases/manage-skill-policy.ts";
import { InitializeConfiguration } from "../application/use-cases/initialize-configuration.ts";
import { GetDiagnostics } from "../application/use-cases/get-diagnostics.ts";
import { MatchEvaluator } from "../application/services/match-evaluator.ts";

/**
 * ConsoleLogger — minimal `LoggerPort` backed by console (no Pi dependency).
 */
class ConsoleLogger implements LoggerPort {
  debug(message: string, ...args: unknown[]): void {
    console.debug(`[skill-autoloader] ${message}`, ...args);
  }

  info(message: string, ...args: unknown[]): void {
    console.info(`[skill-autoloader] ${message}`, ...args);
  }

  warn(message: string, ...args: unknown[]): void {
    console.warn(`[skill-autoloader] ${message}`, ...args);
  }

  error(message: string, ...args: unknown[]): void {
    console.error(`[skill-autoloader] ${message}`, ...args);
  }
}

/**
 * `CompositeSkillCatalog` lives here (composition concern) so the application
 * layer stays free of concrete infrastructure (S3). Merges the Pi inventory
 * (authoritative) with the Gentle Shell registry (complementary): Pi entries
 * win on identity collisions; registry entries sharing a canonical path with
 * an already-known skill are dropped (deduplicate by identity + path, S5).
 */
class CompositeSkillCatalog {
  constructor(
    private readonly pi: PiSkillInventoryAdapter,
    private readonly registry: GentleShellRegistryAdapter,
    private readonly logger: LoggerPort,
  ) {}

  async discover(cwd?: string): Promise<readonly Skill[]> {
    const piSkills = await this.pi.discover(cwd);
    const registrySkills = await this.registry.discover(cwd);

    const byIdentity = new Map<string, Skill>();
    const seenPaths = new Set<string>();

    const add = (skill: Skill): void => {
      const identityKey = skillIdToString(skill.identity);
      if (byIdentity.has(identityKey)) {
        return; // Pi inventory has priority on identity collisions.
      }
      const canonical = canonicalPath(skill.skillMdPath);
      if (canonical !== null && seenPaths.has(canonical)) {
        return; // Duplicate canonical path.
      }
      byIdentity.set(identityKey, skill);
      if (canonical !== null) {
        seenPaths.add(canonical);
      }
    };

    for (const skill of piSkills) add(skill);
    for (const skill of registrySkills) add(skill);

    const result = [...byIdentity.values()];
    this.logger.debug(
      `composite catalog: ${result.length} skill(s) (${piSkills.length} pi, ${registrySkills.length} registry)`,
    );
    return result;
  }
}

function canonicalPath(skillMdPath: string): string | null {
  try {
    return realpathSync(skillMdPath);
  } catch {
    return null;
  }
}

/**
 * Container — explicit composition root (S11/S14).
 *
 * Builds: Pi Extension Adapter -> Application Use Cases -> Domain Services ->
 * Ports -> Adapters. Constructor injection only; no DI container.
 *
 * Registers `session_start`, `before_agent_start` and `/skill-autoloader`.
 * `session_shutdown` is intentionally not registered: this composition holds
 * no watchers, servers, processes or timers, so there are no resources to
 * close. Loadable in plain Pi without gentle-shell.
 */
export class Container {
  constructor(private readonly pi: ExtensionAPI) {}

  build(): void {
    const logger = new ConsoleLogger();
    const configRepository = new FilesystemConfigRepository();
    const createInteraction = (ctx: ExtensionContext): InteractionPort =>
      new PiUiAdapter(ctx.ui);
    const matchEvaluator = new MatchEvaluator();

    // Shared project-trust box: captured at `session_start` and read by the
    // Gentle Shell registry adapter when discovering project-scoped skills.
    const projectTrust = { trusted: false };

    const piInventory = new PiSkillInventoryAdapter(logger);
    const registry = new GentleShellRegistryAdapter(
      logger,
      () => projectTrust.trusted,
      "",
    );
    const catalog = new CompositeSkillCatalog(piInventory, registry, logger);
    const contentReader = new FilesystemSkillContentReader();
    const injector = new PiSystemPromptAdapter(logger);

    const discoverSkills = new DiscoverSkills(catalog, logger);
    const resolveSkills = new ResolveSkills(catalog, configRepository, logger);
    const loadSkills = new LoadSkills(catalog, contentReader, injector, logger);
    const manageSkillPolicy = new ManageSkillPolicy(configRepository, logger);
    const initializeConfiguration = new InitializeConfiguration(
      configRepository,
      logger,
    );
    const getDiagnostics = new GetDiagnostics(configRepository, logger);
    const commandHandler = new CommandHandler();

    const lifecycle = new LifecycleHandler(
      projectTrust,
      initializeConfiguration,
      discoverSkills,
      resolveSkills,
      loadSkills,
      manageSkillPolicy,
      injector,
      createInteraction,
      matchEvaluator,
      configRepository,
      logger,
    );

    this.pi.on(
      "session_start",
      // Fire-and-forget Pi event handler; handleSessionStart manages its own
      // errors and reports them through the logger port.
      // eslint-disable-next-line @typescript-eslint/no-misused-promises
      async (
        _event: SessionStartEvent,
        ctx: ExtensionContext,
      ): Promise<void> => {
        await lifecycle.handleSessionStart(ctx);
      },
    );

    this.pi.on(
      "before_agent_start",
      // Fire-and-forget Pi event handler; errors are surfaced through the
      // logger port inside the handler body.
      // eslint-disable-next-line @typescript-eslint/no-misused-promises
      async (event: BeforeAgentStartEvent, ctx: ExtensionContext) => {
        // Feed the current event's Pi inventory into the discovery adapter
        // before the catalog is consulted (S4/S5: Pi inventory is authoritative).
        const rawOptions = event.systemPromptOptions as unknown as {
          readonly skills?: readonly unknown[];
        } | null;
        const piSkills = Array.isArray(rawOptions?.skills)
          ? (rawOptions.skills as readonly PiInventorySkill[])
          : [];
        piInventory.setPiSkills(piSkills);

        // Hand the real Pi context (contextFiles, skills, cwd) to the lifecycle
        // handler so match-rule evaluation can use the actual request context
        // instead of only the working directory (P1.1).
        await lifecycle.handleBeforeAgentStart(event, ctx);
        return {};
      },
    );

    // session_shutdown: no closable resources in this composition
    // (no watchers, servers, processes, timers) — not registered (S11).

    this.pi.registerCommand("skill-autoloader", {
      description:
        "Manage the skill autoloader: setup, list, status, reset and diagnostics",
      // Fire-and-forget Pi command handler; errors are surfaced through the
      // logger port inside the handler body.
      handler: async (
        args: unknown,
        ctx: ExtensionCommandContext,
        // eslint-disable-next-line @typescript-eslint/no-misused-promises
      ): Promise<void> => {
        // `args` is `unknown`; String() is the safe coercion and `?? ""`
        // avoids rendering "null"/"undefined" for absent arguments.
        /* eslint-disable-next-line @typescript-eslint/no-base-to-string */
        const argList = String(args ?? "")
          .split(/\s+/)
          .filter((arg) => arg.length > 0);
        const parsed = commandHandler.parse(argList);
        if (parsed === null) {
          notify(ctx, {
            message:
              "Unknown /skill-autoloader subcommand. Available: setup, list, status, reset, diagnostics",
            kind: "error",
          });
          return;
        }

        switch (parsed.command) {
          case "setup": {
            await lifecycle.handleSetup(ctx);
            break;
          }
          case "list": {
            const skills = await discoverSkills.execute(ctx.cwd);
            logger.info(
              `skill-autoloader: ${skills.length} skill(s) discovered`,
            );
            notify(ctx, {
              message: `skill-autoloader: ${skills.length} skill(s) discovered`,
              kind: "info",
            });
            break;
          }
          case "status": {
            const resolved = await resolveSkills.execute(undefined, ctx.cwd);
            const counts: Record<string, number> = {};
            for (const resolution of resolved) {
              counts[resolution.policy] = (counts[resolution.policy] ?? 0) + 1;
            }
            logger.info(`skill-autoloader status: ${JSON.stringify(counts)}`);
            notify(ctx, {
              message: `skill-autoloader: ${resolved.length} skill(s) resolved (${Object.entries(
                counts,
              )
                .map(([policy, count]) => `${policy}:${count}`)
                .join(", ")})`,
              kind: "info",
            });
            break;
          }
          case "reset": {
            await configRepository.reset();
            notify(ctx, {
              message: "skill-autoloader configuration reset",
              kind: "info",
            });
            break;
          }
          case "diagnostics": {
            const diagnostics = await getDiagnostics.execute();
            logger.info(
              `skill-autoloader diagnostics: ${JSON.stringify(diagnostics)}`,
            );
            notify(ctx, {
              message: `skill-autoloader: schema ${diagnostics.schemaVersion}, default policy ${diagnostics.defaultPolicy}, ${diagnostics.configuredSkills} configured skill(s)`,
              kind: "info",
            });
            break;
          }
        }
      },
    });

    logger.debug("skill-autoloader container wired");
  }
}

/**
 * Notify the user through the command's `ctx.ui`, best-effort.
 * `kind` is translated to Pi's `notify` `type` ("warn" -> "warning").
 */
function notify(
  ctx: ExtensionContext,
  options: {
    readonly message: string;
    readonly kind?: "info" | "warn" | "error";
  },
): void {
  const type = options.kind === "warn" ? "warning" : (options.kind ?? "info");
  ctx.ui.notify(options.message, type);
}
