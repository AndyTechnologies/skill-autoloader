import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import type { MatchRule } from "../../domain/value-objects/match-rule.ts";

/**
 * SkillConfig — persisted activation policy for a single skill.
 */
export interface SkillConfig {
  readonly identity: string; // canonical `name:scope:source`
  /**
   * Individual activation policy for this skill. When absent (undefined),
   * ResolveSkills applies the config's `defaultPolicy` dynamically. This is
   * distinct from explicitly configuring `defaultPolicy` as an individual
   * override — the absence means "use whatever defaultPolicy is currently set".
   */
  readonly policy?: ActivationPolicy;
  readonly matchRule?: MatchRule;
  readonly disableModelInvocation?: boolean;
}

/**
 * AutoLoaderConfig — the persisted skill-autoloader.json document.
 */
export interface AutoLoaderConfig {
  readonly schemaVersion: number;
  readonly onboarding: {
    readonly completed: boolean;
    readonly dismissed: boolean;
  };
  readonly defaultPolicy: ActivationPolicy;
  readonly skills: Record<string, SkillConfig>;
  readonly preferences: {
    readonly showLoadNotifications: boolean;
  };
}

/**
 * ConfigRepositoryPort — abstraction over persistent configuration.
 */
export interface ConfigRepositoryPort {
  read(): Promise<AutoLoaderConfig>;
  /**
   * Persist a complete configuration document.
   *
   * `expectedRaw` is mandatory: it must be the current file contents obtained
   * immediately before this call. If the file has changed since then, the
   * write is rejected with `ConcurrentConfigurationError`. This prevents
   * silent stale-snapshot overwrites. Pass `null` when the file does not
   * exist yet (first write).
   */
  write(config: AutoLoaderConfig, expectedRaw: string | null): Promise<void>;
  reset(): Promise<void>;
  /**
   * Atomically read-modify-write the configuration within a per-path lock.
   *
   * The mutator receives the current valid config (never a stale snapshot
   * obtained before entering the critical section) as read-only input and
   * returns the next configuration together with an optional result. The
   * configuration object returned by the mutator is the one that gets
   * validated and persisted — the object passed in must not be mutated.
   *
   * The whole operation is serialized per config path across all instances
   * of the repository, so two concurrent `update()` calls cannot lose each
   * other's changes.
   *
   * If the mutator throws, the lock is still released and no partial write
   * is persisted.
   */
  update<T>(
    mutator: (config: Readonly<AutoLoaderConfig>) =>
      | Promise<{
          readonly config: AutoLoaderConfig;
          readonly result: T;
        }>
      | {
          readonly config: AutoLoaderConfig;
          readonly result: T;
        },
  ): Promise<{ readonly config: AutoLoaderConfig; readonly result: T }>;
  /**
   * Atomically persist `defaultConfig` only when no config file exists yet.
   * Returns `{ created: true }` if written, `{ created: false }` if a config
   * already existed (and was left untouched).
   */
  initializeIfMissing(defaultConfig: AutoLoaderConfig): Promise<{
    readonly created: boolean;
  }>;
}
