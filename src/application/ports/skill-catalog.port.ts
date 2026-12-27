import type { Skill } from "../../domain/entities/skill.ts";

/**
 * PiInventorySkill — the shape of one record exposed by Pi in
 * `event.systemPromptOptions.skills` (Pi Skill Inventory, authoritative).
 *
 * Defined here (not in an adapter) so the application-layer port can declare
 * per-invocation data without importing infrastructure.
 */
export interface PiInventorySkill {
  readonly name: string;
  readonly description?: string;
  readonly filePath: string;
  readonly baseDir?: string;
  readonly disableModelInvocation?: boolean;
  readonly sourceInfo?: {
    readonly path?: string;
    readonly source?: string;
    readonly scope?: "user" | "project" | "temporary";
    readonly origin?: "package" | "top-level";
    readonly baseDir?: string;
  };
}

/**
 * Type guard: validates a raw Pi inventory record before it enters the
 * application layer. Rejects malformed records so they cannot contaminate
 * discovery (R1/C1).
 */
export function isPiInventorySkill(value: unknown): value is PiInventorySkill {
  if (!isPlainObject(value)) {
    return false;
  }
  if (typeof value.name !== "string" || value.name.trim().length === 0) {
    return false;
  }
  if (
    typeof value.filePath !== "string" ||
    value.filePath.trim().length === 0
  ) {
    return false;
  }
  if (value.baseDir !== undefined && typeof value.baseDir !== "string") {
    return false;
  }
  if (
    value.description !== undefined &&
    typeof value.description !== "string"
  ) {
    return false;
  }
  if (
    value.disableModelInvocation !== undefined &&
    typeof value.disableModelInvocation !== "boolean"
  ) {
    return false;
  }
  if (value.sourceInfo !== undefined) {
    if (!isPlainObject(value.sourceInfo)) {
      return false;
    }
    const si = value.sourceInfo;
    if (
      si.scope === null ||
      (si.scope !== undefined &&
        !["user", "project", "temporary"].includes(si.scope as string))
    ) {
      return false;
    }
    if (
      si.origin === null ||
      (si.origin !== undefined &&
        !["package", "top-level"].includes(si.origin as string))
    ) {
      return false;
    }
    if (si.baseDir !== undefined && typeof si.baseDir !== "string") {
      return false;
    }
    if (si.path !== undefined && typeof si.path !== "string") {
      return false;
    }
    if (si.source !== undefined && typeof si.source !== "string") {
      return false;
    }
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * SkillCatalogPort — abstraction over skill discovery sources.
 *
 * The application layer orchestrates discovery through this port; concrete
 * implementations live in the outbound adapters (Pi Skill Inventory, Gentle
 * Shell Registry). No infrastructure imports here.
 */
export interface SkillCatalogPort {
  /**
   * Discover all skills available in the current runtime context.
   *
   * `cwd` anchors project-relative skill roots; when omitted, the adapter's
   * configured cwd is used (P1.10: per-session cwd, not frozen process.cwd()).
   *
   * `piSkills` carries the current event's Pi Skill Inventory records (R1:
   * per-invocation data, not shared mutable state). When omitted, the adapter
   * uses no inventory records (e.g. non-Pi hosts).
   */
  discover(
    cwd?: string,
    piSkills?: readonly PiInventorySkill[],
    isProjectTrusted?: () => boolean,
  ): Promise<readonly Skill[]>;
}
