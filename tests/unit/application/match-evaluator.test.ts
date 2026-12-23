/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { MatchEvaluator } from "../../../src/application/services/match-evaluator.ts";
import type { MatchRule } from "../../../src/domain/value-objects/match-rule.ts";
import type { MatchContext } from "../../../src/application/services/match-evaluator.ts";

function makeRule(partial: {
  mode?: MatchRule["mode"];
  promptTerms?: string[];
  extensions?: string[];
  pathGlobs?: string[];
}): MatchRule {
  return {
    mode: "any",
    promptTerms: [],
    extensions: [],
    pathGlobs: [],
    ...partial,
  };
}

function makeContext(partial: {
  prompt?: string;
  referencedFiles?: string[];
  contextFilePaths?: string[];
}): MatchContext {
  return {
    prompt: "",
    referencedFiles: [],
    contextFilePaths: [],
    ...partial,
  };
}

const evaluator = new MatchEvaluator();

describe("mode: any", () => {
  it("matches when one prompt term matches", () => {
    expect(
      evaluator.evaluate(
        makeRule({ promptTerms: ["rust"] }),
        makeContext({ prompt: "I love Rust" }),
      ),
    ).toBe(true);
  });
  it("matches case-insensitively", () => {
    expect(
      evaluator.evaluate(
        makeRule({ promptTerms: ["rust"] }),
        makeContext({ prompt: "RUST and wasm" }),
      ),
    ).toBe(true);
  });
  it("does not match when no term matches", () => {
    expect(
      evaluator.evaluate(
        makeRule({ promptTerms: ["rust"] }),
        makeContext({ prompt: "I love python" }),
      ),
    ).toBe(false);
  });
});

describe("mode: all", () => {
  it("matches when every configured category holds", () => {
    expect(
      evaluator.evaluate(
        makeRule({
          mode: "all",
          promptTerms: ["rust"],
          extensions: [".rs"],
          pathGlobs: ["src/**"],
        }),
        makeContext({
          prompt: "rust",
          referencedFiles: ["src/main.rs"],
        }),
      ),
    ).toBe(true);
  });
  it("does not match when one category fails", () => {
    expect(
      evaluator.evaluate(
        makeRule({
          mode: "all",
          promptTerms: ["rust"],
          extensions: [".rs"],
          pathGlobs: ["src/**"],
        }),
        makeContext({ prompt: "rust", referencedFiles: ["main.py"] }),
      ),
    ).toBe(false);
  });
});

describe("extensions", () => {
  it("matches referenced files by extension", () => {
    expect(
      evaluator.evaluate(
        makeRule({ extensions: [".ts"] }),
        makeContext({ referencedFiles: ["src/main.ts"] }),
      ),
    ).toBe(true);
  });
  it("matches context file paths too", () => {
    expect(
      evaluator.evaluate(
        makeRule({ extensions: [".rs"] }),
        makeContext({ contextFilePaths: ["lib/main.rs"] }),
      ),
    ).toBe(true);
  });
  it("matches case-insensitively", () => {
    expect(
      evaluator.evaluate(
        makeRule({ extensions: [".RS"] }),
        makeContext({ referencedFiles: ["main.rs"] }),
      ),
    ).toBe(true);
  });
  it("does not match non-matching extensions", () => {
    expect(
      evaluator.evaluate(
        makeRule({ extensions: [".rs"] }),
        makeContext({ referencedFiles: ["main.ts"] }),
      ),
    ).toBe(false);
  });
});

describe("path globs", () => {
  it("supports deep recursive globs", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**/*.ts"] }),
        makeContext({ referencedFiles: ["src/deep/dir/file.ts"] }),
      ),
    ).toBe(true);
  });
  it("supports single-level globs", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/*.ts"] }),
        makeContext({ referencedFiles: ["src/file.ts"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/*.ts"] }),
        makeContext({ referencedFiles: ["src/deep/file.ts"] }),
      ),
    ).toBe(false);
  });
  it("matches any path with **", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({ referencedFiles: ["any/path/x.txt"] }),
      ),
    ).toBe(true);
  });
});

describe("empty rule", () => {
  it("never matches, in any mode", () => {
    expect(
      evaluator.evaluate(makeRule(), makeContext({ prompt: "anything" })),
    ).toBe(false);
    expect(
      evaluator.evaluate(
        makeRule({ mode: "all" }),
        makeContext({ prompt: "anything" }),
      ),
    ).toBe(false);
  });
});

/* eslint-enable */
