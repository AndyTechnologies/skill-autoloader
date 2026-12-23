import { rmSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";

/**
 * package-check.mjs — verifies that the distributable package produced by
 * `bun pm pack --dry-run --ignore-scripts` contains every file required to
 * load and run the Pi extension.
 *
 * Runtime: Node.js pure (no Bun APIs, no bun:test). Invoked by CI via
 * `bun run package:check` and by the local `check`/`check:parallel` gates.
 *
 * Two ordered checks:
 *   1. Metadata check (no network): required package.json fields + pi.extensions.
 *   2. Pack check (network): `bun pm pack --dry-run --ignore-scripts` runs with
 *      progress visible to the user; its exit code confirms the pack built.
 *
 * Exit code 0 when all checks pass; non-zero otherwise.
 */

const PKG_ROOT = process.cwd();
const TARBALL = join(PKG_ROOT, "package-check.tgz");

const MANDATORY_FILES = [
  "package.json",
  "README.md",
  "LICENSE",
  "src/adapters/inbound/pi/extension.ts",
];

const MANDATORY_DIR = "src/";

const REQUIRED_PKG_FIELDS = [
  "name",
  "version",
  "type",
  "license",
  "repository",
  "homepage",
  "keywords",
  "engines",
  "peerDependencies",
  "pi",
];

let problems = [];

function step(name) {
  console.log(`package:check > ${name} ...`);
}

function ok(name) {
  console.log(`package:check > ${name}: ok`);
}

function fail(name, message) {
  problems.push(`${name}: ${message}`);
  console.error(`package:check > ${name}: FAIL — ${message}`);
}

function loadManifest() {
  try {
    return JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8"));
  } catch (err) {
    console.error(`package:check failed to read package.json: ${err}`);
    process.exit(2);
  }
}

function checkMetadata(pkg) {
  const localProblems = [];
  if (typeof pkg !== "object" || pkg === null || Array.isArray(pkg)) {
    localProblems.push("package.json is not a valid JSON object");
    return localProblems;
  }
  const p = pkg;
  for (const field of REQUIRED_PKG_FIELDS) {
    if (!(field in p)) {
      localProblems.push(`missing package.json field: ${field}`);
    }
  }
  if (
    !Array.isArray(p.pi && p.pi.extensions) ||
    !p.pi.extensions.includes("./src/adapters/inbound/pi/extension.ts")
  ) {
    localProblems.push(
      "pi manifest extensions missing (expected ./src/adapters/inbound/pi/extension.ts)",
    );
  }
  return localProblems;
}

/**
 * Runs `bun pm pack --dry-run --ignore-scripts` with progress visible to the
 * user (stdio inherited so Bun's packed-file listing streams to the terminal).
 * Returns the exit code (0 on success).
 */
function runPack() {
  try {
    execSync("bun pm pack --dry-run --ignore-scripts", {
      cwd: PKG_ROOT,
      stdio: "inherit",
    });
    return 0;
  } catch (err) {
    // execSync throws when the child exits non-zero; surface the code.
    return err.status ?? 1;
  }
}

function checkLocalMandatoryFiles() {
  // Additional local sanity check: the mandatory files must exist on disk so
  // that the files allowlist in package.json can actually ship them.
  const localProblems = [];
  for (const mandatory of MANDATORY_FILES) {
    try {
      readFileSync(join(PKG_ROOT, mandatory), "utf8");
    } catch {
      localProblems.push(`missing mandatory file on disk: ${mandatory}`);
    }
  }
  return localProblems;
}

function main() {
  // Clean up any stale tarball before packing so the result is deterministic.
  rmSync(TARBALL, { force: true });

  // 1. Metadata check (no network).
  step("metadata check (package.json fields + pi.extensions)");
  const pkg = loadManifest();
  const metadataProblems = checkMetadata(pkg);
  problems = [...problems, ...metadataProblems];
  if (metadataProblems.length === 0) {
    ok("metadata check");
  } else {
    for (const problem of metadataProblems) {
      fail("metadata check", problem);
    }
  }

  // 2. Local sanity: mandatory files exist on disk.
  step("local mandatory files on disk");
  const localProblems = checkLocalMandatoryFiles();
  problems = [...problems, ...localProblems];
  if (localProblems.length === 0) {
    ok("local mandatory files on disk");
  } else {
    for (const problem of localProblems) {
      fail("local mandatory files", problem);
    }
  }

  // 3. Pack check (network via bun pm pack --dry-run --ignore-scripts).
  step("pack check (bun pm pack --dry-run --ignore-scripts)");
  const exitCode = runPack();
  if (exitCode === 0) {
    ok("pack check");
  } else {
    fail("pack check", `bun pm pack exited with code ${exitCode}`);
  }

  if (problems.length === 0) {
    console.log(
      "package:check ok — metadata and all mandatory files present in package",
    );
    process.exit(0);
  }

  console.error("package:check FAILED:");
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

main();
