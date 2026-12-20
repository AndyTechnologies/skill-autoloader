import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { InteractionPort } from "../../../application/ports/interaction.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";

/**
 * PiExtensionAdapter — registers the Pi lifecycle hooks and the
 * `/skill-autoloader` command. It translates runtime events into use-case
 * calls; it contains no business logic.
 */
export class PiExtensionAdapter {
  constructor(
    private readonly pi: ExtensionAPI,
    private readonly interaction: InteractionPort,
    private readonly logger: LoggerPort,
  ) {}

  register(): void {
    this.pi.on(
      "session_start",
      this.handleSessionStart.bind(this) as (...args: unknown[]) => unknown,
    );
    this.pi.on(
      "before_agent_start",
      this.handleBeforeAgentStart.bind(this) as (...args: unknown[]) => unknown,
    );
    this.pi.registerCommand(
      "skill-autoloader",
      this.handleCommand.bind(this) as (...args: unknown[]) => unknown,
    );
    this.logger.debug("pi extension adapter registered");
  }

  private async handleSessionStart(_ctx: ExtensionContext): Promise<void> {
    this.logger.debug("session_start");
  }

  private async handleBeforeAgentStart(_ctx: ExtensionContext): Promise<void> {
    this.logger.debug("before_agent_start");
  }

  private async handleCommand(
    _ctx: ExtensionContext,
    _args: string[],
  ): Promise<void> {
    this.logger.debug("skill-autoloader command invoked");
  }
}
