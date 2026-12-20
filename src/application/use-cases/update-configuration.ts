import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * UpdateConfiguration — use case: persist a whole configuration document.
 */
export class UpdateConfiguration {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(config: unknown): Promise<void> {
    await this.config.write(config as never);
    this.logger.info("configuration updated");
  }
}
