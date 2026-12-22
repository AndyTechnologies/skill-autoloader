import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import { initialAutoLoaderConfig } from "../../domain/value-objects/autoloader-config.ts";
import type { AutoLoaderConfig } from "../ports/config-repository.port.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * InitializeConfiguration — use case: create the default config on first run.
 *
 * Contract (Option A, per product): create and persist the default config
 * immediately on first run. Do NOT overwrite an existing config. Handle
 * corrupt/future-version config fail-safe (log, don't write, don't crash).
 */
export class InitializeConfiguration {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(): Promise<void> {
    let existing: AutoLoaderConfig;
    try {
      existing = await this.config.read();
    } catch (err) {
      // Un archivo corrupto o con versión futura no debe detener el ciclo de
      // vida: no se crea nada, no se lanza, solo se loggedura y se continúa.
      this.logger.error(
        "configuration initialization skipped: unable to read configuration",
        err,
      );
      return;
    }
    // Detect if the config returned is the in-memory initial config (meaning
    // no file existed on disk — ENOENT case). If so, we must persist it.
    // If it differs from the initial shape, a real config already exists on
    // disk and we must not overwrite it.
    const isInitialConfig =
      existing.schemaVersion === 1 &&
      existing.onboarding.completed === false &&
      existing.onboarding.dismissed === false &&
      existing.defaultPolicy === "optional" &&
      Object.keys(existing.skills).length === 0 &&
      existing.preferences.showLoadNotifications === true &&
      existing.preferences.softContextWarningCharacters === 50000;

    if (isInitialConfig) {
      // No config file existed — persist the default config now.
      await this.config.write(initialAutoLoaderConfig());
      this.logger.info("default configuration initialized");
      return;
    }

    if (existing.schemaVersion) {
      // A real config already exists on disk — do not overwrite.
      this.logger.debug("configuration already initialized");
      return;
    }

    // Fallback: treat as uninitialized and write default.
    await this.config.write(initialAutoLoaderConfig());
    this.logger.info("default configuration initialized");
  }
}
