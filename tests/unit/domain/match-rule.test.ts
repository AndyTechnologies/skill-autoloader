import { describe, expect, it } from "bun:test";
import {
  EMPTY_MATCH_RULE,
  isEmptyMatchRule,
  normalizeMatchRule,
  shouldBlockAutoInvocation,
} from "../../../src/domain/value-objects/match-rule.ts";
import type {
  DisableModelInvocation,
  MatchRule,
} from "../../../src/domain/value-objects/match-rule.ts";

describe("EMPTY_MATCH_RULE", () => {
  it("has no conditions in any category and mode any", () => {
    expect(EMPTY_MATCH_RULE.mode).toBe("any");
    expect(EMPTY_MATCH_RULE.promptTerms).toEqual([]);
    expect(EMPTY_MATCH_RULE.extensions).toEqual([]);
    expect(EMPTY_MATCH_RULE.pathGlobs).toEqual([]);
    expect(isEmptyMatchRule(EMPTY_MATCH_RULE)).toBe(true);
  });
});

describe("isEmptyMatchRule", () => {
  it("detects rules that carry conditions", () => {
    expect(
      isEmptyMatchRule({
        mode: "all",
        promptTerms: ["rust"],
        extensions: [],
        pathGlobs: [],
      }),
    ).toBe(false);
    expect(
      isEmptyMatchRule({
        mode: "any",
        promptTerms: [],
        extensions: [".rs"],
        pathGlobs: [],
      }),
    ).toBe(false);
    expect(
      isEmptyMatchRule({
        mode: "any",
        promptTerms: [],
        extensions: [],
        pathGlobs: ["src/**"],
      }),
    ).toBe(false);
  });
});

describe("normalizeMatchRule", () => {
  it("lower-cases prompt terms and extensions and preserves path globs", () => {
    const rule: MatchRule = {
      mode: "any",
      promptTerms: ["Rust", "Wasm"],
      extensions: [".RS", ".Wasm"],
      pathGlobs: ["src/**/*.ts"],
    };
    const normalized = normalizeMatchRule(rule);
    expect(normalized).toEqual({
      mode: "any",
      promptTerms: ["rust", "wasm"],
      extensions: [".rs", ".wasm"],
      pathGlobs: ["src/**/*.ts"],
    });
  });
  it("does not mutate the source rule", () => {
    const rule: MatchRule = {
      mode: "all",
      promptTerms: ["Rust"],
      extensions: [],
      pathGlobs: [],
    };
    normalizeMatchRule(rule);
    expect(rule.promptTerms).toEqual(["Rust"]);
    expect(rule.extensions).toEqual([]);
    expect(rule.pathGlobs).toEqual([]);
  });
});

describe("shouldBlockAutoInvocation (P1.5 fail-closed)", () => {
  const enabled: DisableModelInvocation = { kind: "enabled" };
  const disabled: DisableModelInvocation = { kind: "disabled" };
  const absent: DisableModelInvocation = { kind: "absent" };
  const invalid: DisableModelInvocation = {
    kind: "invalid",
    reason: "duplicate key",
  };

  it("DMI-01: enabled → bloquea auto-invocación", () => {
    expect(shouldBlockAutoInvocation(enabled)).toBe(true);
  });

  it("DMI-02: disabled → no bloquea", () => {
    expect(shouldBlockAutoInvocation(disabled)).toBe(false);
  });

  it("DMI-03: absent → no bloquea (aplica política default)", () => {
    expect(shouldBlockAutoInvocation(absent)).toBe(false);
  });

  it("DMI-04: invalid (duplicado true/false) → bloquea (fail-closed)", () => {
    expect(shouldBlockAutoInvocation(invalid)).toBe(true);
  });

  it("DMI-05: invalid (duplicado false/true) → bloquea (fail-closed)", () => {
    const inv: DisableModelInvocation = { kind: "invalid", reason: "dup" };
    expect(shouldBlockAutoInvocation(inv)).toBe(true);
  });

  it("DMI-06: invalid con política default always → suprime activación automática", () => {
    expect(shouldBlockAutoInvocation(invalid)).toBe(true);
  });

  it("DMI-07: invalid con política default match → no habilita activación silenciosa", () => {
    expect(shouldBlockAutoInvocation(invalid)).toBe(true);
  });
});
