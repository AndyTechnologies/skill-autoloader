/* eslint-disable */
import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import {
  GentleShellRegistryAdapter,
  userSkillDirs,
} from "../../../src/adapters/outbound/gentle-shell/registry.adapter.ts";
import { MatchEvaluator } from "../../../src/application/services/match-evaluator.ts";
import type { MatchRule } from "../../../src/domain/value-objects/match-rule.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";

const posixResolve = path.posix.resolve.bind(path.posix);
const posixIsAbsolute = path.posix.isAbsolute.bind(path.posix);
const posixRelative = path.posix.relative.bind(path.posix);
const win32Resolve = path.win32.resolve.bind(path.win32);
const win32IsAbsolute = path.win32.isAbsolute.bind(path.win32);
const win32Relative = path.win32.relative.bind(path.win32);

function normalizeForGlob(p: string, projectRoot?: string): string | null {
  if (!projectRoot) {
    return p;
  }
  const isWin =
    /^[a-zA-Z]:[\\/]/.test(p) ||
    /^[a-zA-Z]:[\\/]/.test(projectRoot) ||
    p.startsWith("\\\\") ||
    projectRoot.startsWith("\\\\");
  const resolve = isWin ? win32Resolve : posixResolve;
  const isAbsolute = isWin ? win32IsAbsolute : posixIsAbsolute;
  const relative = isWin ? win32Relative : posixRelative;
  const fullPath = isAbsolute(p) ? p : resolve(projectRoot, p);
  const rel = relative(projectRoot, fullPath);
  // Detecta cuando la ruta está en una unidad de disco distinta o en un
  // servidor UNC distinto: no empieza por ".." pero tampoco pertenece al proyecto.
  if (isWin) {
    const rootDrive = projectRoot.match(/^[a-zA-Z]:/)?.[0]?.toLowerCase();
    const fileDrive = p.match(/^[a-zA-Z]:/)?.[0]?.toLowerCase();
    if (rootDrive && fileDrive && rootDrive !== fileDrive) {
      return null;
    }
    // UNC: diferente servidor/compartido = fuera del proyecto.
    if (
      p.startsWith("\\\\") &&
      projectRoot.startsWith("\\\\") &&
      p !== projectRoot &&
      !p.startsWith(
        projectRoot.endsWith("\\") ? projectRoot : projectRoot + "\\",
      )
    ) {
      return null;
    }
  }
  return rel.startsWith("..") ? null : rel;
}

describe("P1.2 — pathGlobs relativization against project root", () => {
  const cases: Array<{
    projectRoot: string;
    file: string;
    expectedInside: boolean;
  }> = [
    {
      projectRoot: "/workspace",
      file: "/workspace/src/a.ts",
      expectedInside: true,
    },
    {
      projectRoot: "/workspace",
      file: "/other/src/a.ts",
      expectedInside: false,
    },
    {
      projectRoot: "C:\\workspace",
      file: "C:\\workspace\\src\\a.ts",
      expectedInside: true,
    },
    {
      projectRoot: "C:\\workspace",
      file: "C:\\other\\a.ts",
      expectedInside: false,
    },
    {
      projectRoot: "C:\\workspace",
      file: "D:\\workspace\\a.ts",
      expectedInside: false,
    },
  ];

  for (const c of cases) {
    it(`normalizes ${c.file} against ${c.projectRoot}`, () => {
      const rel = normalizeForGlob(c.file, c.projectRoot);
      if (c.expectedInside) {
        expect(rel).not.toBeNull();
        expect(rel).not.toMatch(/\.\./);
      } else {
        expect(rel).toBeNull();
      }
    });
  }

  it("handles Windows backslash separators", () => {
    const rel = win32Relative(
      win32Resolve("C:", "workspace"),
      win32Resolve("C:", "workspace", "src", "a.ts"),
    );
    expect(rel).toBe("src\\a.ts");
  });
});

describe("P1.3 — character classes in glob patterns", () => {
  const evaluator = new MatchEvaluator();

  const classCases: Array<{
    pattern: string;
    path: string;
    expected: boolean;
  }> = [
    { pattern: "[ab]", path: "a", expected: true },
    { pattern: "[ab]", path: "b", expected: true },
    { pattern: "[ab]", path: "c", expected: false },
    { pattern: "[a-z]", path: "c", expected: true },
    { pattern: "[a-z]", path: "x", expected: true },
    { pattern: "[a-z]", path: "A", expected: false },
    { pattern: "[a-z]", path: "0", expected: false },
    { pattern: "[0-9]", path: "5", expected: true },
    { pattern: "[0-9]", path: "a", expected: false },
    { pattern: "[^a]", path: "b", expected: true },
    { pattern: "[^a]", path: "c", expected: true },
    { pattern: "[^a]", path: "a", expected: false },
    { pattern: "[^a-z]", path: "0", expected: true },
    { pattern: "[^a-z]", path: "A", expected: true },
    { pattern: "[^a-z]", path: "c", expected: false },
  ];

  for (const c of classCases) {
    it(`${c.pattern} matches ${c.path} => ${c.expected}`, () => {
      expect(
        evaluator.evaluate(
          {
            mode: "any",
            promptTerms: [],
            extensions: [],
            pathGlobs: [c.pattern],
          },
          {
            prompt: "",
            referencedFiles: [c.path],
            contextFilePaths: [],
            projectRoot: undefined,
          },
        ),
      ).toBe(c.expected);
    });
  }

  it("unclosed character class does not throw", () => {
    expect(
      evaluator.evaluate(
        { mode: "any", promptTerms: [], extensions: [], pathGlobs: ["[ab"] },
        {
          prompt: "",
          referencedFiles: ["a"],
          contextFilePaths: [],
          projectRoot: undefined,
        },
      ),
    ).toBe(false);
  });

  it("invalid range [z-a] does not throw", () => {
    expect(
      evaluator.evaluate(
        { mode: "any", promptTerms: [], extensions: [], pathGlobs: ["[z-a]"] },
        {
          prompt: "",
          referencedFiles: ["a"],
          contextFilePaths: [],
          projectRoot: undefined,
        },
      ),
    ).toBe(false);
  });

  it("combination of class and extension", () => {
    // Class [ab] matches 'a' or 'b'; extension .ts matches '.ts' files.
    // Mode 'any' matches if EITHER condition holds.
    expect(
      evaluator.evaluate(
        {
          mode: "any",
          promptTerms: [],
          extensions: [".ts"],
          pathGlobs: ["[ab]"],
        },
        {
          prompt: "",
          referencedFiles: ["a.ts"],
          contextFilePaths: [],
          projectRoot: undefined,
        },
      ),
    ).toBe(true); // extension .ts matches
    expect(
      evaluator.evaluate(
        {
          mode: "any",
          promptTerms: [],
          extensions: [".ts"],
          pathGlobs: ["[ab]"],
        },
        {
          prompt: "",
          referencedFiles: ["c.ts"],
          contextFilePaths: [],
          projectRoot: undefined,
        },
      ),
    ).toBe(true); // extension .ts still matches (mode any)
    // But class [ab] alone does NOT match 'c' (no extension configured):
    expect(
      evaluator.evaluate(
        {
          mode: "any",
          promptTerms: [],
          extensions: [],
          pathGlobs: ["[ab]"],
        },
        {
          prompt: "",
          referencedFiles: ["c.ts"],
          contextFilePaths: [],
          projectRoot: undefined,
        },
      ),
    ).toBe(false); // 'c' doesn't match class [ab], no extension
  });

  it("class with hyphen literal at start", () => {
    expect(
      evaluator.evaluate(
        { mode: "any", promptTerms: [], extensions: [], pathGlobs: ["[-a]"] },
        {
          prompt: "",
          referencedFiles: ["-"],
          contextFilePaths: [],
          projectRoot: undefined,
        },
      ),
    ).toBe(true);
    expect(
      evaluator.evaluate(
        { mode: "any", promptTerms: [], extensions: [], pathGlobs: ["[-a]"] },
        {
          prompt: "",
          referencedFiles: ["a"],
          contextFilePaths: [],
          projectRoot: undefined,
        },
      ),
    ).toBe(true);
  });
});
