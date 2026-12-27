/* eslint-disable */
// Unit tests for isPiInventorySkill (C1).
// Validates the Pi inventory runtime contract: every field must match its
// declared type; malformed records are rejected.

import { describe, expect, it } from "bun:test";
import { isPiInventorySkill } from "../../../src/application/ports/skill-catalog.port.ts";

describe("isPiInventorySkill (C1)", () => {
  it("C1-01: valid Pi inventory record → true", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/home/user/.gemini/skills/my-skill/SKILL.md",
        description: "A helpful skill",
        baseDir: "/home/user/.gemini/skills/my-skill",
        disableModelInvocation: false,
        sourceInfo: {
          scope: "user",
          origin: "top-level",
          path: "/home/user/.gemini/skills/my-skill/SKILL.md",
          source: "gemini",
          baseDir: "/home/user/.gemini/skills/my-skill",
        },
      }),
    ).toBe(true);
  });

  it("C1-02: null → false", () => {
    expect(isPiInventorySkill(null)).toBe(false);
  });

  it("C1-03: array as record → false", () => {
    expect(isPiInventorySkill(["name", "filePath"])).toBe(false);
  });

  it("C1-04: name absent → false", () => {
    expect(isPiInventorySkill({ filePath: "/tmp/skill/SKILL.md" })).toBe(false);
  });

  it("C1-05: name empty string → false", () => {
    expect(
      isPiInventorySkill({
        name: "",
        filePath: "/tmp/skill/SKILL.md",
      }),
    ).toBe(false);
  });

  it("C1-06: name whitespace-only → false", () => {
    expect(
      isPiInventorySkill({
        name: "   ",
        filePath: "/tmp/skill/SKILL.md",
      }),
    ).toBe(false);
  });

  it("C1-07: filePath absent → false", () => {
    expect(isPiInventorySkill({ name: "my-skill" })).toBe(false);
  });

  it("C1-08: filePath empty string → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "",
      }),
    ).toBe(false);
  });

  it("C1-09: filePath whitespace-only → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "   ",
      }),
    ).toBe(false);
  });

  it("C1-10: description is number → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        description: 123,
      }),
    ).toBe(false);
  });

  it("C1-11: baseDir is number → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        baseDir: 456,
      }),
    ).toBe(false);
  });

  it("C1-12: disableModelInvocation is string → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        disableModelInvocation: "true",
      }),
    ).toBe(false);
  });

  it("C1-13: sourceInfo is null → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: null,
      }),
    ).toBe(false);
  });

  it("C1-14: sourceInfo is array → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: ["scope", "origin"],
      }),
    ).toBe(false);
  });

  it("C1-15: sourceInfo.scope is null → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: { scope: null },
      }),
    ).toBe(false);
  });

  it("C1-16: unknown scope → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: { scope: "global" },
      }),
    ).toBe(false);
  });

  it("C1-17: sourceInfo.origin is null → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: { origin: null },
      }),
    ).toBe(false);
  });

  it("C1-18: unknown origin → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: { origin: "unknown" },
      }),
    ).toBe(false);
  });

  it("C1-19: sourceInfo.path is number → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: { path: 123 },
      }),
    ).toBe(false);
  });

  it("C1-20: sourceInfo.source is number → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: { source: 123 },
      }),
    ).toBe(false);
  });

  it("C1-21: sourceInfo.baseDir is number → false", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
        sourceInfo: { baseDir: 123 },
      }),
    ).toBe(false);
  });

  it("C1-22: mixed array — filter keeps only valid records", () => {
    const records = [
      { name: "valid", filePath: "/tmp/valid/SKILL.md" },
      null,
      { name: "", filePath: "/tmp/invalid/SKILL.md" },
      { name: "valid2", filePath: "/tmp/valid2/SKILL.md" },
      { name: "bad", filePath: 123 },
    ];
    const valid = records.filter(isPiInventorySkill);
    expect(valid).toHaveLength(2);
    expect(valid.map((r) => r.name)).toEqual(["valid", "valid2"]);
  });

  it("C1-23: completely invalid inventory in Container continues safely", () => {
    // Simulates the Container's filter: invalid records are dropped, not
    // allowed to contaminate discovery.
    const invalidInventory = [
      null,
      { name: "   ", filePath: "/tmp/x/SKILL.md" },
      { name: "ok", filePath: "/tmp/ok/SKILL.md" },
    ];
    const valid = invalidInventory.filter(isPiInventorySkill);
    expect(valid).toHaveLength(1);
    expect(valid[0]?.name).toBe("ok");
  });

  it("C1-24: description absent is valid", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
      }),
    ).toBe(true);
  });

  it("C1-24b: sourceInfo absent is valid", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
      }),
    ).toBe(true);
  });

  it("C1-24c: disableModelInvocation absent is valid", () => {
    expect(
      isPiInventorySkill({
        name: "my-skill",
        filePath: "/tmp/skill/SKILL.md",
      }),
    ).toBe(true);
  });
});
