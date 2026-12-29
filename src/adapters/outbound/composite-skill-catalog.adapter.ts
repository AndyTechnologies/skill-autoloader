import type { Skill } from "../../domain/entities/skill.ts";
import { skillIdToString } from "../../domain/value-objects/skill-id.ts";
import type { LoggerPort } from "../../application/ports/logger.port.ts";
import type {
  PiInventorySkill,
  SkillCatalogPort,
} from "../../application/ports/skill-catalog.port.ts";
import type { GentleShellRegistryAdapter } from "./gentle-shell/registry.adapter.ts";
import type { PiSkillInventoryAdapter } from "./pi/skill-inventory.adapter.ts";

/**
 * `CompositeSkillCatalog` merges the Pi inventory (authoritative) with the
 * Gentle Shell registry (complementary): Pi entries win on identity
 * collisions; registry entries sharing a canonical path with an
 * already-known skill are dropped (deduplicate by identity + path, S5).
 *
 * Lives in the outbound adapters layer, implementing `SkillCatalogPort`.
 * Both the production `Container` and the test suite use exactly the same
 * composition logic — no replica.
 *
 * `resolveCanonicalPath` is mandatory. When it fails (e.g. path does not
 * exist), the raw path is used as a fail-safe so that skills with
 * unresolvable paths are still discovered rather than silently dropped.
 * This keeps the adapter free of `node:fs` imports by accepting the
 * resolver as a parameter.
 */
export class CompositeSkillCatalog implements SkillCatalogPort {
  constructor(
    private readonly pi: PiSkillInventoryAdapter,
    private readonly registry: GentleShellRegistryAdapter,
    private readonly logger: LoggerPort,
    private readonly resolveCanonicalPath: (path: string) => string | null,
  ) {}

  async discover(
    cwd?: string,
    piSkills?: readonly PiInventorySkill[],
    isProjectTrusted?: () => boolean,
  ): Promise<readonly Skill[]> {
    const piSkillsList = await this.pi.discover(cwd, piSkills);
    const registrySkills = await this.registry.discover(
      cwd,
      undefined,
      isProjectTrusted,
    );

    const byIdentity = new Map<string, Skill>();
    const seenPaths = new Set<string>();

    const add = (skill: Skill): void => {
      const identityKey = skillIdToString(skill.identity);
      if (byIdentity.has(identityKey)) {
        return; // Pi inventory has priority on identity collisions.
      }

      let canonical: string | null;
      try {
        canonical = this.resolveCanonicalPath(skill.skillMdPath);
      } catch {
        // Resolver failed (e.g. path does not exist): fall back to raw path
        canonical = skill.skillMdPath;
      }

      if (canonical !== null && seenPaths.has(canonical)) {
        return; // Duplicate canonical path.
      }
      byIdentity.set(identityKey, skill);
      if (canonical !== null) {
        seenPaths.add(canonical);
      }
    };

    for (const skill of piSkillsList) add(skill);
    for (const skill of registrySkills) add(skill);

    const result = [...byIdentity.values()];
    this.logger.debug(
      `composite catalog: ${result.length} skill(s) (${piSkillsList.length} pi, ${registrySkills.length} registry)`,
    );
    return result;
  }
}
