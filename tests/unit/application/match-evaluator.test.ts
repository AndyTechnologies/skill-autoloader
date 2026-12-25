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
  projectRoot?: string;
}): MatchContext {
  return {
    prompt: "",
    referencedFiles: [],
    contextFilePaths: [],
    projectRoot: undefined,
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
  // P1.2 — pathGlobs relativization against projectRoot
  it("matches .github/workflows/** against absolute path with projectRoot", () => {
    // cwd=/workspace, path=/workspace/.github/workflows/ci.yml, glob=.github/workflows/**
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: [".github/workflows/**"] }),
        makeContext({
          contextFilePaths: ["/workspace/.github/workflows/ci.yml"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(true);
  });
  it("does not match .github/workflows/** for files outside project root", () => {
    // path outside project root should not match project-rooted globs
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: [".github/workflows/**"] }),
        makeContext({
          contextFilePaths: ["/other/path/.github/workflows/ci.yml"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(false);
  });
  it("glob * matches specific file pattern", () => {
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
  it("glob ** matches any depth", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({ referencedFiles: ["any/path/x.txt"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({ referencedFiles: ["src/deep/nested/file.ts"] }),
      ),
    ).toBe(true);
  });
  it("glob with extension matches files", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**/*.ts"] }),
        makeContext({ referencedFiles: ["src/deep/dir/file.ts"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**/*.ts"] }),
        makeContext({ referencedFiles: ["src/deep/dir/file.js"] }),
      ),
    ).toBe(false);
  });
  it("out-of-project path does not match project-rooted glob", () => {
    // Path with .. prefix indicates it's outside the project root
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: [".github/workflows/**"] }),
        makeContext({
          contextFilePaths: ["/workspace/.github/workflows/ci.yml"],
          projectRoot: "/other",
        }),
      ),
    ).toBe(false);
  });
  it("relative + absolute same file both match when projectRoot matches", () => {
    // Same file, both relative and absolute forms match when cwd is project root
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: [".github/workflows/**"] }),
        makeContext({
          contextFilePaths: ["/workspace/.github/workflows/ci.yml"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: [".github/workflows/**"] }),
        makeContext({
          contextFilePaths: [".github/workflows/ci.yml"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(true);
  });
});

// ODD-01 — path normalization must be platform-consistent.
// path.posix operations must not be applied to native Windows paths.
describe("path globs — Windows paths (ODD-01)", () => {
  it("matches Windows absolute path inside projectRoot", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**"] }),
        makeContext({
          contextFilePaths: ["C:\\workspace\\src\\main.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(true);
  });

  it("does not match Windows path outside projectRoot (shared prefix)", () => {
    // C:\workspace-other\file.ts must NOT be considered inside C:\workspace
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**"] }),
        makeContext({
          contextFilePaths: ["C:\\workspace-other\\src\\main.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(false);
  });

  it("matches Windows relative path resolved against projectRoot", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**"] }),
        makeContext({
          contextFilePaths: ["src\\main.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(true);
  });

  it("Windows absolute path with different drive is outside projectRoot", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**"] }),
        makeContext({
          contextFilePaths: ["D:\\workspace\\src\\main.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(false);
  });

  it("Windows UNC path outside projectRoot", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**"] }),
        makeContext({
          contextFilePaths: ["\\\\server\\share\\project\\src\\main.ts"],
          projectRoot: "\\\\server\\share\\other\\project",
        }),
      ),
    ).toBe(false);
  });

  // ODD-02 / P12: glob ** must NOT match cross-volume or cross-UNC paths.
  it("P12-03: different drive C: vs D: with glob ** does not match", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["D:\\workspace\\src\\a.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(false);
  });

  it("P12-04: different drive C: vs D: with glob src/** does not match", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["src/**"] }),
        makeContext({
          contextFilePaths: ["D:\\workspace\\src\\a.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(false);
  });

  it("P12-08: UNC different server \\other with glob ** does not match", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["\\\\other\\share\\repo\\src\\a.ts"],
          projectRoot: "\\\\srv\\share\\repo",
        }),
      ),
    ).toBe(false);
  });

  it("P12-09: UNC different share \\other with glob ** does not match", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["\\\\srv\\other\\repo\\src\\a.ts"],
          projectRoot: "\\\\srv\\share\\repo",
        }),
      ),
    ).toBe(false);
  });

  it("P12-10: UNC same server different share \\repo2 with glob ** does not match", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["\\\\srv\\share\\repo2\\src\\a.ts"],
          projectRoot: "\\\\srv\\share\\repo",
        }),
      ),
    ).toBe(false);
  });

  it("P12-11: same drive different case still matches (**)", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["c:\\workspace\\src\\a.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(true);
  });

  it("P12-12: POSIX absolute path inside root matches (**)", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["/workspace/src/a.ts"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(true);
  });

  it("P12-13: POSIX path outside root does not match (**)", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["/other/src/a.ts"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(false);
  });

  it("P12-14: POSIX sibling path does not match (**)", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["/workspace-other/src/a.ts"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(false);
  });

  it("P12-16: path with .. segment outside root does not match (**)", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["C:\\workspace\\..\\outside\\a.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(false);
  });

  it("P12-18: Windows root + POSIX absolute path does not match (**)", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["/workspace/src/a.ts"],
          projectRoot: "C:\\workspace",
        }),
      ),
    ).toBe(false);
  });

  it("P12-19: POSIX root + Windows absolute path does not match (**)", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["**"] }),
        makeContext({
          contextFilePaths: ["C:\\workspace\\src\\a.ts"],
          projectRoot: "/workspace",
        }),
      ),
    ).toBe(false);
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

describe("P1.3 — character classes in glob patterns", () => {
  // Helper: create a MatchEvaluator and test globToRegex indirectly
  // by evaluating path globs that use character classes.
  it("[ab] matches literally 'a' or 'b' as a single path segment", () => {
    // The glob [ab] should match the path "a" or "b" exactly
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[ab]"] }),
        makeContext({ referencedFiles: ["a"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[ab]"] }),
        makeContext({ referencedFiles: ["b"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[ab]"] }),
        makeContext({ referencedFiles: ["c"] }),
      ),
    ).toBe(false);
  });

  it("[a-z] matches a range of letters", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[a-z]"] }),
        makeContext({ referencedFiles: ["c"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[a-z]"] }),
        makeContext({ referencedFiles: ["x"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[a-z]"] }),
        makeContext({ referencedFiles: ["A"] }),
      ),
    ).toBe(false); // case-sensitive
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[a-z]"] }),
        makeContext({ referencedFiles: ["0"] }),
      ),
    ).toBe(false);
  });

  it("[^a] matches any character except 'a'", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[^a]"] }),
        makeContext({ referencedFiles: ["b"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[^a]"] }),
        makeContext({ referencedFiles: ["c"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[^a]"] }),
        makeContext({ referencedFiles: ["a"] }),
      ),
    ).toBe(false);
  });

  it("[^a-z] matches any character except a-z", () => {
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[^a-z]"] }),
        makeContext({ referencedFiles: ["0"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[^a-z]"] }),
        makeContext({ referencedFiles: ["A"] }),
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[^a-z]"] }),
        makeContext({ referencedFiles: ["c"] }),
      ),
    ).toBe(false);
  });

  it("unclosed character class does not throw (returns false)", () => {
    // Malformed glob should not crash; globMatches catch returns false
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[ab"] }), // unclosed bracket
        makeContext({ referencedFiles: ["a"] }),
      ),
    ).toBe(false);
  });

  it("invalid range [z-a] does not throw (returns false)", () => {
    // Inverted range is malformed; the existing try/catch should result in false
    expect(
      evaluator.evaluate(
        makeRule({ pathGlobs: ["[z-a]"] }),
        makeContext({ referencedFiles: ["a"] }),
      ),
    ).toBe(false);
  });
});
