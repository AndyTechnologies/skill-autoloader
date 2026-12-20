import type { AutoLoaderConfig } from "../ports/config-repository.port.ts";
import type { ConfigRepositoryPort } from "../ports/config-repository.port.ts";
import type { LoggerPort } from "../ports/logger.port.ts";

/**
 * Diagnostics — read-only diagnostic summary (no full skill content leaked).
 */
export interface Diagnostics {
  readonly schemaVersion: number;
  readonly defaultPolicy: string;
  readonly configuredSkills: number;
  readonly onboardingCompleted: boolean;
}

/**
 * GetDiagnostics — use case: produce a safe diagnostic summary.
 */
export class GetDiagnostics {
  constructor(
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(): Promise<Diagnostics> {
    const cfg = await this.config.read();
    return {
      schemaVersion: cfg.schemaVersion,
      defaultPolicy: cfg.defaultPolicy,
      configuredSkills: Object.keys(cfg.skills).length,
      onboardingCompleted: cfg.onboarding.completed,
    };
  }
}
