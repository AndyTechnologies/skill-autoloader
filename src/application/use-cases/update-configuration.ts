import type { AutoLoaderConfig } from "../ports/config-repository.port.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * UpdateConfiguration — use case: persist a whole configuration document.
 *
 * Uses the atomic `config.update()` so the replacement is serialized per
 * config path and cannot be lost to a concurrent stale-snapshot write.
 */
export class UpdateConfiguration {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(config: AutoLoaderConfig): Promise<void> {
    await this.config.update(() => ({
      config,
      result: undefined,
    }));
    this.logger.info("configuration updated");
  }
}
