/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { PolicyResolver } from "../../../src/domain/services/policy-resolver.ts";

const IDENTITY = { name: "rust-development", scope: "user", source: "pi" };

describe("PolicyResolver", () => {
  const resolver = new PolicyResolver();

  it("lets the configured policy win over the default", () => {
    const resolution = resolver.resolvePolicy(IDENTITY, {
      configured: "always",
      defaultPolicy: "optional",
    });
    expect(resolution.policy).toBe("always");
    expect(resolution.source).toBe("configured");
    expect(resolution.reason).toContain("configured");
    expect(resolution.reason).toContain("always");
  });

  it("falls back to default optional when nothing is configured", () => {
    const resolution = resolver.resolvePolicy(IDENTITY, {});
    expect(resolution.policy).toBe("optional");
    expect(resolution.source).toBe("default");
    expect(resolution.reason).toContain("optional");
  });

  it("uses a caller default when the config has none", () => {
    const resolution = resolver.resolvePolicy(IDENTITY, {
      configured: undefined,
      defaultPolicy: "match",
    });
    expect(resolution.policy).toBe("match");
    expect(resolution.source).toBe("default");
  });

  it("keeps a configured automatic policy under disable-model-invocation and flags it", () => {
    const resolution = resolver.resolvePolicy(IDENTITY, {
      configured: "match",
      defaultPolicy: "optional",
      disableModelInvocation: true,
    });
    expect(resolution.policy).toBe("match");
    expect(resolution.source).toBe("configured");
    expect(resolution.flagged).toBe(true);
  });

  it("suppresses an automatic default under disable-model-invocation and resolves to disabled", () => {
    const resolution = resolver.resolvePolicy(IDENTITY, {
      configured: undefined,
      defaultPolicy: "always",
      disableModelInvocation: true,
    });
    expect(resolution.policy).toBe("disabled");
    expect(resolution.source).toBe("default");
    expect(resolution.flagged).toBe(true);
    expect(resolution.reason).toContain("disabled");
  });

  it("leaves optional and disabled configured policies untouched and unflagged", () => {
    for (const policy of ["optional", "disabled"] as const) {
      const resolution = resolver.resolvePolicy(IDENTITY, {
        configured: policy,
        defaultPolicy: "always",
        disableModelInvocation: true,
      });
      expect(resolution.policy).toBe(policy);
      expect(resolution.source).toBe("configured");
      expect(resolution.flagged).toBeUndefined();
    }
  });

  it("passes the match rule through", () => {
    const resolution = resolver.resolvePolicy(IDENTITY, {
      configured: "match",
      matchRule: {
        mode: "any",
        promptTerms: ["rust"],
        extensions: [],
        pathGlobs: [],
      },
    });
    expect(resolution.policy).toBe("match");
    expect(resolution.matchRule?.mode).toBe("any");
    expect(resolution.matchRule?.promptTerms).toEqual(["rust"]);
  });

  it("includes the identity string in the reason", () => {
    const resolution = resolver.resolvePolicy(IDENTITY, {
      configured: "disabled",
    });
    expect(resolution.reason).toContain("rust-development:user:pi");
  });
});

/* eslint-enable */
