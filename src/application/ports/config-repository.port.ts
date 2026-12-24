import type { SkillId } from "../../domain/value-objects/skill-id.ts";
import type { ActivationPolicy } from "../../domain/value-objects/activation-policy.ts";
import type { MatchRule } from "../../domain/value-objects/match-rule.ts";

/**
 * SkillConfig — persisted activation policy for a single skill.
 */
export interface SkillConfig {
  readonly identity: string; // canonical `name:scope:source`
  readonly policy: ActivationPolicy;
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
    readonly softContextWarningCharacters: number;
  };
}

/**
 * ConfigRepositoryPort — abstraction over persistent configuration.
 */
export interface ConfigRepositoryPort {
  read(): Promise<AutoLoaderConfig>;
  write(config: AutoLoaderConfig): Promise<void>;
  reset(): Promise<void>;
  /**
   * Atomically read-modify-write the configuration within a per-path lock.
   *
   * The mutator receives the current valid config (never a stale snapshot
   * obtained before entering the critical section) and returns the next
   * config. The whole operation is serialized per config path across all
   * instances of the repository, so two concurrent `update()` calls cannot
   * lose each other's changes.
   *
   * If the mutator throws, the lock is still released and no partial write
   * is persisted.
   */
  update<T>(
    mutator: (config: AutoLoaderConfig) => Promise<T> | T,
  ): Promise<{ readonly result: T; readonly config: AutoLoaderConfig }>;
  /**
   * Atomically persist `defaultConfig` only when no config file exists yet.
   * Returns `{ created: true }` if written, `{ created: false }` if a config
   * already existed (and was left untouched).
   */
  initializeIfMissing(defaultConfig: AutoLoaderConfig): Promise<{
    readonly created: boolean;
  }>;
}
