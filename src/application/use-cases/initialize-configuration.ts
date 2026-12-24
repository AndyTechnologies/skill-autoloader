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
 *
 * Uses `config.initializeIfMissing()` — an atomic check-then-write that never
 * infers existence from content (avoiding false positives when a real config
 * happens to contain all default values).
 */
export class InitializeConfiguration {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(): Promise<void> {
    let result: { readonly created: boolean };
    try {
      result = await this.config.initializeIfMissing(initialAutoLoaderConfig());
    } catch (err) {
      // Un archivo corrupto o con versión futura no debe detener el ciclo de
      // vida: no se crea nada, no se lanza, solo se loggedura y se continúa.
      this.logger.error(
        "configuration initialization skipped: unable to read configuration",
        err,
      );
      return;
    }
    if (result.created) {
      this.logger.info("default configuration initialized");
    } else {
      this.logger.debug("configuration already initialized");
    }
  }
}
