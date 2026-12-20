import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import type { AutoLoaderConfig } from "../ports/config-repository.port.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * InitializeConfiguration — use case: create the default config on first run.
 */
export class InitializeConfiguration {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(): Promise<void> {
    const existing = await this.config.read();
    // If a config already exists, do not overwrite it.
    if (existing.schemaVersion) {
      this.logger.debug("configuration already initialized");
      return;
    }
    const initial: AutoLoaderConfig = {
      schemaVersion: 1,
      onboarding: { completed: false, dismissed: false },
      defaultPolicy: "optional" as ActivationPolicy,
      skills: {},
      preferences: {
        showLoadNotifications: true,
        softContextWarningCharacters: 50000,
      },
    };
    await this.config.write(initial);
    this.logger.info("default configuration initialized");
  }
}
