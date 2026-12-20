import type { ActivationPolicy } from "./activation-policy.ts";
import { DEFAULT_ACTIVATION_POLICY } from "./activation-policy.ts";
import type { MatchRule } from "./match-rule.ts";

/**
 * AutoLoaderConfig — domain value object for the skill-autoloader
 * configuration document (S7).
 *
 * Pure domain shape: no infrastructure, no I/O, no persistence concerns.
 * The persisted document lives at `<agent-dir>/skill-autoloader.json` and is
 * versioned (`schemaVersion: 1`).
 *
 * - `schemaVersion`: configuration schema version (future-version detection).
 * - `onboarding`: onboarding state.
 * - `defaultPolicy`: default activation policy (`optional` by default).
 * - `skills`: per-skill configuration keyed by canonical identity
 *   (`name:scope:source`).
 * - `preferences`: UI/behavior preferences.
 */
export const AUTOLOADER_SCHEMA_VERSION = 1;

export interface OnboardingState {
  readonly completed: boolean;
  readonly dismissed: boolean;
}

export interface Preferences {
  readonly showLoadNotifications: boolean;
  readonly softContextWarningCharacters: number;
}

export interface SkillConfig {
  readonly identity: string; // canonical `name:scope:source`
  readonly policy: ActivationPolicy;
  readonly matchRule?: MatchRule;
  /**
   * Skill-level constraint: when true, automatic `always`/`match` policies
   * must not be silently applied to this skill (see S6,
   * domain/services/policy-resolver).
   */
  readonly disableModelInvocation?: boolean;
}

export interface AutoLoaderConfig {
  readonly schemaVersion: number;
  readonly onboarding: OnboardingState;
  readonly defaultPolicy: ActivationPolicy;
  readonly skills: Record<string, SkillConfig>;
  readonly preferences: Preferences;
}

/**
 * Default configuration shape (pure, no I/O). `defaultPolicy` defaults to
 * `optional` (S6 rule 2).
 */
export function initialAutoLoaderConfig(): AutoLoaderConfig {
  return {
    schemaVersion: AUTOLOADER_SCHEMA_VERSION,
    onboarding: { completed: false, dismissed: false },
    defaultPolicy: DEFAULT_ACTIVATION_POLICY,
    skills: {},
    preferences: {
      showLoadNotifications: true,
      softContextWarningCharacters: 50000,
    },
  };
}
