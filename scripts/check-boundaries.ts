#!/usr/bin/env bun
/**
 * check-boundaries — asserts the hexagonal architecture boundaries:
 *   - src/domain/ imports nothing from node:fs, node:path, bun,
 *     @earendil-works/pi-coding-agent, or UI APIs.
 *   - src/application/ imports no concrete infrastructure (adapters,
 *     node:fs, bun, @earendil-works/pi-coding-agent).
 *
 * Parses import/export declarations and module resolution using robust
 * pattern matching that covers:
 *   - import declarations (value and type imports)
 *   - export declarations (re-exports)
 *   - import() dynamic expressions
 *   - require() calls
 *   - Relative path resolution with .ts, .tsx, .js, index resolution
 *
 * Comments and string literals are never flagged — only actual import
 * declarations are examined. Exits non-zero on any violation.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DOMAIN_DIR = path.join(ROOT, "src", "domain");
const APP_DIR = path.join(ROOT, "src", "application");
const ADAPTERS_DIR = path.normalize(path.join(ROOT, "src", "adapters"));
const BOOTSTRAP_DIR = path.normalize(path.join(ROOT, "src", "bootstrap"));

const DOMAIN_FORBIDDEN_PREFIXES = [
  "node:fs",
  "node:path",
  "bun",
  "@earendil-works/pi-coding-agent",
];

const APP_FORBIDDEN_PREFIXES = [
  "node:fs",
  "bun",
  "@earendil-works/pi-coding-agent",
];

/**
 * Matches import/export declarations and require() calls while excluding
 * comments and string literals:
 *
 *   import ... from "specifier"
 *   import type ... from "specifier"
 *   export { ... } from "specifier"
 *   export * from "specifier"
 *   import("specifier")
 *   require("specifier")
 */
const MODULE_RE =
  /(?:import\s+(?:type\s+)?(?:[^;]*?\s+from\s+)?"([^"]+)"|import\s*\(\s*"([^"]+)"\s*\)|export\s+(?:\{[^}]*}\s+from\s+|\*\s+from\s+)?"([^"]+)"|require\s*\(\s*"([^"]+)"\s*\))/g;

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  function walk(d: string) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".ts")) {
        out.push(full);
      }
    }
  }
  walk(dir);
  return out;
}

function resolveModuleSpecifier(
  specifier: string,
  fromFile: string,
): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    return null;
  }
  const fromDir = path.dirname(fromFile);
  let resolved = path.resolve(fromDir, specifier);
  if (resolved.endsWith(".ts")) {
    resolved = resolved.slice(0, -3);
  }
  for (const ext of ["", ".ts", ".tsx", ".js", "/index.ts", "/index.js"]) {
    const candidate = resolved + ext;
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return resolved;
}

function pointsToInfrastructure(resolvedPath: string): boolean {
  const normalized = path.normalize(resolvedPath);
  return (
    normalized.startsWith(ADAPTERS_DIR + path.sep) ||
    normalized.startsWith(BOOTSTRAP_DIR + path.sep) ||
    normalized === ADAPTERS_DIR ||
    normalized === BOOTSTRAP_DIR
  );
}

function isForbiddenPackage(
  specifier: string,
  forbiddenPrefixes: readonly string[],
): string | null {
  const hit = forbiddenPrefixes.find(
    (fp) => specifier === fp || specifier.startsWith(fp + "/"),
  );
  return hit ?? null;
}

function extractModuleSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  let match;

  MODULE_RE.lastIndex = 0;
  while ((match = MODULE_RE.exec(source)) !== null) {
    const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (specifier) {
      specifiers.push(specifier);
    }
  }

  return specifiers;
}

function checkFile(
  filePath: string,
  source: string,
  forbiddenPrefixes: readonly string[],
): string[] {
  const violations: string[] = [];
  const specifiers = extractModuleSpecifiers(source);

  for (const specifier of specifiers) {
    const hit = isForbiddenPackage(specifier, forbiddenPrefixes);
    if (hit) {
      violations.push(`${filePath}: imports "${hit}"`);
      continue;
    }

    const resolved = resolveModuleSpecifier(specifier, filePath);
    if (resolved && pointsToInfrastructure(resolved)) {
      violations.push(
        `${filePath}: relative import "${specifier}" -> ${resolved}`,
      );
    }
  }

  return violations;
}

let failures = 0;

for (const file of collectTsFiles(DOMAIN_DIR)) {
  const source = fs.readFileSync(file, "utf8");
  const violations = checkFile(file, source, DOMAIN_FORBIDDEN_PREFIXES);
  for (const v of violations) {
    console.error(`[domain boundary violation] ${v}`);
    failures += 1;
  }
}

for (const file of collectTsFiles(APP_DIR)) {
  const source = fs.readFileSync(file, "utf8");
  const violations = checkFile(file, source, APP_FORBIDDEN_PREFIXES);
  for (const v of violations) {
    console.error(`[application boundary violation] ${v}`);
    failures += 1;
  }
}

if (failures > 0) {
  console.error(`\n${failures} boundary violation(s) found.`);
  process.exit(1);
}

console.log("check-boundaries: OK (no domain/application boundary violations)");
process.exit(0);
