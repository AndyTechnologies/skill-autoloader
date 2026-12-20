import type { SkillId } from "../value-objects/skill-id.ts";

/**
 * DomainError — base class for typed domain errors (S14: typed application
 * errors, zero `any`). Every domain error carries a stable `code` used for
 * diagnostics, logging and tests without inspecting error messages.
 */
export abstract class DomainError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
    this.name = this.constructor.name;
  }
}

/**
 * SkillNotFoundError — a requested skill identity exists in neither inventory.
 */
export class SkillNotFoundError extends DomainError {
  constructor(identity: SkillId) {
    super(
      `skill not found: ${identity.name}:${identity.scope}:${identity.source}`,
      "skill_not_found",
    );
  }
}

/**
 * InvalidSkillIdentityError — a skill identity is malformed or incomplete.
 */
export class InvalidSkillIdentityError extends DomainError {
  constructor(value: string) {
    super(`invalid skill identity: ${value}`, "invalid_skill_identity");
  }
}

/**
 * InvalidActivationPolicyError — a configured policy is not one of the four
 * valid activation policies.
 */
export class InvalidActivationPolicyError extends DomainError {
  constructor(value: unknown) {
    super(
      `invalid activation policy: ${JSON.stringify(value)}`,
      "invalid_activation_policy",
    );
  }
}

/**
 * ConfigurationError — base class for skill-autoloader configuration errors.
 */
export abstract class ConfigurationError extends DomainError {
  constructor(message: string, code: string) {
    super(message, code);
  }
}

/**
 * CorruptConfigurationError — the config file exists but is not valid JSON.
 * Recovered without destroying the original (S7).
 */
export class CorruptConfigurationError extends ConfigurationError {
  constructor(cause: unknown) {
    super(
      `corrupt skill-autoloader configuration: ${cause instanceof Error ? cause.message : String(cause)}`,
      "corrupt_configuration",
    );
  }
}

/**
 * ConfigurationVersionError — the config schemaVersion is not supported
 * (future-version detection, S7).
 */
export class ConfigurationVersionError extends ConfigurationError {
  constructor(schemaVersion: unknown) {
    super(
      `unsupported skill-autoloader schema version: ${JSON.stringify(schemaVersion)}`,
      "configuration_version",
    );
  }
}

/**
 * SkillPathTraversalError — a resolved skill path escapes an allowed skill
 * root (traversal / symlink manipulation, S5/S14).
 */
export class SkillPathTraversalError extends DomainError {
  constructor(path: string) {
    super(`skill path escapes allowed roots: ${path}`, "skill_path_traversal");
  }
}

/**
 * UntrustedSkillRootError — a skill root is not on the allowlist and the
 * project is not trusted (ctx.isProjectTrusted()).
 */
export class UntrustedSkillRootError extends DomainError {
  constructor(root: string) {
    super(`untrusted skill root: ${root}`, "untrusted_skill_root");
  }
}

/**
 * SkillContentReadError — a skill's SKILL.md could not be read; the skill is
 * never declared loaded when reading fails (S9).
 */
export class SkillContentReadError extends DomainError {
  constructor(path: string, cause: unknown) {
    super(
      `failed to read skill content: ${path} — ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      "skill_content_read_error",
    );
  }
}
