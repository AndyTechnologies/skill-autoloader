/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import {
  ACTIVATION_POLICIES,
  AUTOMATIC_POLICIES,
  DEFAULT_ACTIVATION_POLICY,
  isActivationPolicy,
} from "../../../src/domain/value-objects/activation-policy.ts";
import type { ActivationPolicy } from "../../../src/domain/value-objects/activation-policy.ts";

describe("ACTIVATION_POLICIES", () => {
  it("is exactly the four policies", () => {
    expect(ACTIVATION_POLICIES).toEqual([
      "always",
      "match",
      "optional",
      "disabled",
    ]);
  });
});

describe("DEFAULT_ACTIVATION_POLICY", () => {
  it("defaults to optional", () => {
    expect(DEFAULT_ACTIVATION_POLICY).toBe("optional");
  });
});

describe("AUTOMATIC_POLICIES", () => {
  it("contains always and match", () => {
    expect(AUTOMATIC_POLICIES).toEqual(["always", "match"]);
  });
});

describe("isActivationPolicy", () => {
  it("accepts each of the four policies", () => {
    for (const policy of ACTIVATION_POLICIES) {
      expect(isActivationPolicy(policy)).toBe(true);
    }
  });
  it("rejects unknown strings and non-strings", () => {
    expect(isActivationPolicy("maybe")).toBe(false);
    expect(isActivationPolicy("ALWAYS")).toBe(false);
    expect(isActivationPolicy(undefined)).toBe(false);
    expect(isActivationPolicy(null)).toBe(false);
    expect(isActivationPolicy(0)).toBe(false);
  });

  it("narrows the type to ActivationPolicy", () => {
    const value: unknown = "match";
    if (isActivationPolicy(value)) {
      const checked: ActivationPolicy = value;
      expect(checked).toBe("match");
    }
  });
});

/* eslint-enable */
