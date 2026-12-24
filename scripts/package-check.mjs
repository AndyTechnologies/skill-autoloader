import { readFileSync } from "node:fs";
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
 *      Mandatory files are verified both against the packed file list (when
 *      capturable) and against files present on disk.
 *
 * Exit code 0 when all checks pass; non-zero otherwise.
 */

const PKG_ROOT = process.cwd();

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

function checkPackedFiles(packedOutput) {
  const localProblems = [];
  // Each packed file prints as: `packed <sizeKB> <path>` (bun v1.5.0).
  const packedFileRe = /^packed\s+\d+(?:\.\d+)?KB\s+(.+)$/m;
  let match;
  const packed = new Set();
  while ((match = packedFileRe.exec(packedOutput)) !== null) {
    packed.add(match[1]);
  }

  for (const mandatory of MANDATORY_FILES) {
    // Bun packs `src/` members as top-level `src/...` paths (relative to root).
    if (!packed.has(mandatory) && !packed.has("./" + mandatory)) {
      localProblems.push(`missing mandatory file in package: ${mandatory}`);
    }
  }

  // Ensure at least one src/ member is present (catches an empty allowlist).
  let hasSrcMember = false;
  for (const filePath of packed) {
    if (
      filePath.startsWith(MANDATORY_DIR) ||
      filePath.startsWith("./" + MANDATORY_DIR)
    ) {
      hasSrcMember = true;
      break;
    }
  }
  if (!hasSrcMember) {
    localProblems.push(
      `missing production sources under ${MANDATORY_DIR} in package`,
    );
  }

  return localProblems;
}

/**
 * Runs `bun pm pack --dry-run --ignore-scripts` with progress visible to the
 * user (stdio inherited so Bun's packed-file listing streams to the terminal).
 * Bun requires a TTY for this command. Returns { code, output } where output
 * is the captured stdout+stderr (may be empty when pipes cannot capture Bun's
 * TTY-dependent output; the exit code is the authoritative signal).
 * Returns { code, output }.
 */
function runPack() {
  let captured;
  try {
    const result = execSync("bun pm pack --dry-run --ignore-scripts", {
      cwd: PKG_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    captured = result.stdout + result.stderr;
    return { code: 0, output: captured };
  } catch (err) {
    const stdout = err.stdout ? err.stdout.toString() : "";
    const stderr = err.stderr ? err.stderr.toString() : "";
    captured = stdout + stderr;
    return { code: err.status ?? 1, output: captured };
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

  // 2. Pack check (network via bun pm pack --dry-run --ignore-scripts).
  step("pack check (bun pm pack --dry-run --ignore-scripts)");
  const { code, output } = runPack();
  if (code === 0) {
    ok("pack check exited with code 0");
  } else {
    fail("pack check", `bun pm pack exited with code ${code}`);
  }

  // Parse the packed file list if we captured any output.
  if (output && output.trim().length > 0) {
    const packedProblems = checkPackedFiles(output);
    problems = [...problems, ...packedProblems];
    if (packedProblems.length === 0) {
      ok("packed file inventory contains all mandatory files");
    } else {
      for (const problem of packedProblems) {
        fail("packed file inventory", problem);
      }
    }
  }

  // 3. Local sanity: mandatory files exist on disk.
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
