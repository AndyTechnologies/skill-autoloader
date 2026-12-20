/**
 * SkillId — composite identity of a skill: `name:scope:source`.
 *
 * The identity uniquely identifies a skill across discovery sources (Pi Skill
 * Inventory, Gentle Shell Registry). It is immutable and value-based: two skill
 * ids with the same name, scope and source refer to the same skill.
 *
 * Implemented in this block (T2): pure value object, no infra dependencies.
 * Consumed by: domain entities, application services, use cases.
 */
export interface SkillId {
  readonly name: string;
  readonly scope: string;
  readonly source: string;
}

const ID_SEPARATOR = ":";

/**
 * Render a SkillId as its canonical `name:scope:source` string.
 */
export function skillIdToString(id: SkillId): string {
  return `${id.name}${ID_SEPARATOR}${id.scope}${ID_SEPARATOR}${id.source}`;
}

/**
 * Parse a `name:scope:source` string into a SkillId.
 * Returns null when the string does not have exactly three non-empty segments.
 */
export function parseSkillId(value: string): SkillId | null {
  const parts = value.split(ID_SEPARATOR);
  if (parts.length !== 3) {
    return null;
  }
  const [name, scope, source] = parts;
  if (name === undefined || scope === undefined || source === undefined) {
    return null;
  }
  if (name === "" || scope === "" || source === "") {
    return null;
  }
  return { name, scope, source };
}

/**
 * Test whether a string looks like a canonical skill identity.
 */
export function isSkillIdString(value: string): boolean {
  return parseSkillId(value) !== null;
}
