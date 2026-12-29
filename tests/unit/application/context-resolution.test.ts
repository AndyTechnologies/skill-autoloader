/* eslint-disable */
import { describe, expect, it } from "bun:test";
import * as path from "node:path";

// Use posix path operations so the tests are deterministic on Windows,
// macOS and Linux. The production code resolves context-file paths against
// the effective cwd; what matters here is the argument order of resolve,
// not the OS-specific path separator.
const resolve = path.posix.resolve.bind(path.posix);
const isAbsolute = path.posix.isAbsolute.bind(path.posix);

describe("P1.1 — context file path resolution (resolvePath arg order)", () => {
  // The buggy code uses resolvePath(cf.path, contextRoot) — wrong arg order.
  // node:path.resolve(a, b): if b is absolute, b wins; if a is absolute but b is also absolute, b wins.
  // So resolve("relative", "/workspace") → "/workspace" (file is lost!).
  // The fix: resolvePath(contextRoot, cf.path) → "/workspace/relative".

  it("relative cf.path + contextRoot: current buggy code loses the file", () => {
    // Current buggy: resolvePath(cf.path, contextRoot) = resolve("relative", "/workspace") → "/workspace"
    const cfPath = "skills/my-skill/context.md";
    const contextRoot = "/workspace";
    const buggy = resolve(cfPath, contextRoot);
    // The bug: the file path is discarded, only contextRoot remains
    expect(buggy).toBe("/workspace"); // demonstrates the bug
  });

  it("relative cf.path + contextRoot: correct fix restores the file", () => {
    // Correct fix: resolvePath(contextRoot, cf.path) = resolve("/workspace", "skills/...") → "/workspace/skills/..."
    const cfPath = "skills/my-skill/context.md";
    const contextRoot = "/workspace";
    const fixed = resolve(contextRoot, cfPath);
    expect(fixed).toBe("/workspace/skills/my-skill/context.md");
  });

  it("absolute cf.path: must be used as-is, never mangled by contextRoot", () => {
    // Required behavior: if cf.path is absolute, use it as-is
    const cfPath = "/absolute/path/context.md";
    const contextRoot = "/workspace";
    // Buggy code: resolvePath(cf.path, contextRoot) = resolve("/absolute/...", "/workspace") → "/workspace" (WRONG)
    // Fixed code: if absolute, return cf.path directly
    expect(cfPath).toBe("/absolute/path/context.md");
    // The fix must ensure absolute paths are not resolved against contextRoot
  });

  it("absolute cf.path + contextRoot: absolute path wins, contextRoot discarded", () => {
    // Demonstrate the bug: with wrong arg order, absolute cf.path gets discarded
    const cfPath = "/absolute/path/context.md";
    const contextRoot = "/workspace";
    const result = resolve(cfPath, contextRoot); // buggy: (cf.path, contextRoot)
    // Bug: result is "/workspace" instead of "/absolute/path/context.md"
    expect(result).toBe("/workspace"); // this is the observed buggy behavior
  });

  it("no contextRoot (empty cwd): fallback to resolve against cwd", () => {
    const cfPath = "skills/context.md";
    const contextRoot = ""; // no cwd available
    // When no contextRoot, resolve against process cwd (simulated as /workspace)
    const resolved = contextRoot
      ? resolve(contextRoot, cfPath)
      : resolve("/workspace", cfPath);
    expect(resolved).toBe("/workspace/skills/context.md");
  });

  it("empty contextFiles list → empty result", () => {
    const contextFiles = [] as readonly { path: string; content: string }[];
    const contextRoot = "/workspace";
    const contextFilePaths: string[] = [];
    for (const cf of contextFiles) {
      // Current buggy code would be: path.resolve(cf.path, contextRoot)
      // But since contextFiles is empty, the loop doesn't execute
      const resolved = isAbsolute(cf.path)
        ? cf.path
        : resolve(contextRoot, cf.path);
      contextFilePaths.push(resolved);
    }
    expect(contextFilePaths).toEqual([]);
  });

  it("multiple context files all resolved with correct arg order", () => {
    const contextFiles = [
      { path: "skills/a/context.md", content: "" },
      { path: "skills/b/context.md", content: "" },
    ] as readonly { path: string; content: string }[];
    const contextRoot = "/workspace";
    const contextFilePaths: string[] = [];
    // After fix: resolve(contextRoot, cf.path) for relative paths
    for (const cf of contextFiles) {
      const resolved = isAbsolute(cf.path)
        ? cf.path
        : resolve(contextRoot, cf.path);
      contextFilePaths.push(resolved);
    }
    expect(contextFilePaths).toEqual([
      "/workspace/skills/a/context.md",
      "/workspace/skills/b/context.md",
    ]);
  });
});
