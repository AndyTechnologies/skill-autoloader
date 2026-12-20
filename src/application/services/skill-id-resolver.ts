import type { SkillId } from "../../domain/value-objects/skill-id.ts";
import {
  skillIdToString,
  parseSkillId,
} from "../../domain/value-objects/skill-id.ts";

/**
 * SkillIdResolver — application helper for building and parsing skill identities.
 */
export class SkillIdResolver {
  build(name: string, scope: string, source: string): SkillId {
    return { name, scope, source };
  }

  toString(id: SkillId): string {
    return skillIdToString(id);
  }

  parse(value: string): SkillId | null {
    return parseSkillId(value);
  }
}
