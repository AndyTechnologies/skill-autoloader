import type { AutoLoaderConfig } from "../../../application/ports/config-repository.port.ts";

/**
 * FilesystemConfigRepository — persists config at
 * `<agent-dir>/skill-autoloader.json` with atomic writes (temp + rename).
 */
export class FilesystemConfigRepository {
  async read(): Promise<AutoLoaderConfig> {
    return {
      schemaVersion: 1,
      onboarding: { completed: false, dismissed: false },
      defaultPolicy: "optional",
      skills: {},
      preferences: { showLoadNotifications: true, softContextWarningCharacters: 50000 },
    };
  }

  async write(_config: AutoLoaderConfig): Promise<void> {
    // stub: atomic write implemented in T4
  }

  async reset(): Promise<void> {
    // stub
  }
}
