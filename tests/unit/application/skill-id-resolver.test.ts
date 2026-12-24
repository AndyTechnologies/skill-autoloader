/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { SkillIdResolver } from "../../../src/application/services/skill-id-resolver.ts";
import {
  parseSkillId,
  skillIdToString,
} from "../../../src/domain/value-objects/skill-id.ts";

describe("SkillIdResolver", () => {
  const resolver = new SkillIdResolver();

  it("roundtrips build -> toString -> parse", () => {
    const id = resolver.build("rust-development", "user", "pi");
    expect(resolver.toString(id)).toBe("rust-development:user:pi");
    expect(resolver.parse("rust-development:user:pi")).toEqual(id);
  });

  it("delegates to the canonical parsers", () => {
    expect(resolver.toString({ name: "a", scope: "b", source: "c" })).toBe(
      skillIdToString({ name: "a", scope: "b", source: "c" }),
    );
    expect(resolver.parse("a:b:c")).toEqual(parseSkillId("a:b:c"));
    expect(resolver.parse("not-an-id")).toBeNull();
    expect(resolver.parse("a:b")).toBeNull();
  });
});

/* eslint-enable */
