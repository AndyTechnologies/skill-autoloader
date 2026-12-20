/**
 * check-boundaries — asserts the hexagonal architecture boundaries:
 *   - src/domain/ imports nothing from node:fs, node:path, bun,
 *     @earendil-works/pi-coding-agent, or UI APIs (ctx.ui.*).
 *   - src/application/ imports no concrete infrastructure (adapters,
 *     node:fs, bun).
 *
 * Exits non-zero on any violation.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DOMAIN_DIR = path.join(ROOT, "src", "domain");
const APP_DIR = path.join(ROOT, "src", "application");

const DOMAIN_FORBIDDEN = [
  "node:fs",
  "node:path",
  "bun",
  "@earendil-works/pi-coding-agent",
  "ctx.ui",
];
const APP_FORBIDDEN = ["node:fs", "bun", "src/adapters"];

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

function hasForbiddenImport(
  source: string,
  forbidden: readonly string[],
): boolean {
  return forbidden.some((f) => {
    const patterns = [
      `import "${f}"`,
      `import "${f}/`,
      `from "${f}"`,
      `from "${f}/`,
    ];
    return patterns.some((p) => source.includes(p));
  });
}

let failures = 0;

for (const file of collectTsFiles(DOMAIN_DIR)) {
  const source = fs.readFileSync(file, "utf8");
  const hit = DOMAIN_FORBIDDEN.find((f) => hasForbiddenImport(source, [f]));
  if (hit) {
    console.error(`[domain boundary violation] ${file}: imports ${hit}`);
    failures += 1;
  }
}

for (const file of collectTsFiles(APP_DIR)) {
  const source = fs.readFileSync(file, "utf8");
  const hit = APP_FORBIDDEN.find((f) => hasForbiddenImport(source, [f]));
  if (hit) {
    console.error(`[application boundary violation] ${file}: imports ${hit}`);
    failures += 1;
  }
}

if (failures > 0) {
  console.error(`\n${failures} boundary violation(s) found.`);
  process.exit(1);
}

console.log("check-boundaries: OK (no domain/application boundary violations)");
process.exit(0);
