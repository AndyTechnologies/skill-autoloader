/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import {
  isSkillIdString,
  parseSkillId,
  skillIdToString,
} from "../../../src/domain/value-objects/skill-id.ts";

const IDENTITY = { name: "rust-development", scope: "user", source: "pi" };

describe("skillIdToString", () => {
  it("renders the canonical name:scope:source form", () => {
    expect(skillIdToString(IDENTITY)).toBe("rust-development:user:pi");
  });
});

describe("parseSkillId", () => {
  it("parses a valid composite identity", () => {
    expect(parseSkillId("rust-development:user:pi")).toEqual(IDENTITY);
  });
  it("rejects strings with too few segments", () => {
    expect(parseSkillId("rust-development:user")).toBeNull();
    expect(parseSkillId("rust-development")).toBeNull();
    expect(parseSkillId("")).toBeNull();
  });
  it("rejects empty segments", () => {
    expect(parseSkillId(":user:pi")).toBeNull();
    expect(parseSkillId("rust-development::pi")).toBeNull();
    expect(parseSkillId("rust-development:user:")).toBeNull();
  });
  it("rejects strings with too many segments", () => {
    expect(parseSkillId("a:b:c:d")).toBeNull();
  });
  it("parses duplicates to equal values", () => {
    expect(JSON.stringify(parseSkillId("rust-development:user:pi"))).toBe(
      JSON.stringify(parseSkillId("rust-development:user:pi")),
    );
  });
});

describe("isSkillIdString", () => {
  it("accepts canonical identities", () => {
    expect(isSkillIdString("rust-development:user:pi")).toBe(true);
  });
  it("rejects anything else", () => {
    expect(isSkillIdString("rust-development:user")).toBe(false);
    expect(isSkillIdString(":user:pi")).toBe(false);
    expect(isSkillIdString("rust-development:user:pi:extra")).toBe(false);
    expect(isSkillIdString("")).toBe(false);
  });
});

/* eslint-enable */
