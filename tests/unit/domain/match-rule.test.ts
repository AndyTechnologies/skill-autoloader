/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import {
  EMPTY_MATCH_RULE,
  isEmptyMatchRule,
  normalizeMatchRule,
} from "../../../src/domain/value-objects/match-rule.ts";
import type { MatchRule } from "../../../src/domain/value-objects/match-rule.ts";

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

/* eslint-enable */
