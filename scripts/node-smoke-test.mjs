import { readFile } from "node:fs/promises";

// Plain Node.js smoke test for the pi-skill-autoloader package.
// No Bun globals or Bun APIs may be used here; this file must run under Node.
const failures = [];

// 1. Runtime check: this is Node, not Bun.
if (typeof process.versions.bun !== "undefined") {
  failures.push("process.versions.bun is defined (not plain Node)");
}
if (typeof globalThis.Bun !== "undefined") {
  failures.push("globalThis.Bun is defined");
}
if (typeof process.bun !== "undefined") {
  failures.push("process.bun is defined");
}

// 2. Package metadata readable as plain JSON.
let packageJson;
try {
  packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
} catch (error) {
  failures.push(`cannot read package.json: ${error.message}`);
  packageJson = {};
}

for (const field of [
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
]) {
  if (!(field in packageJson)) {
    failures.push(`package.json missing field: ${field}`);
  }
}
if (packageJson.name !== "pi-skill-autoloader") {
  failures.push(`unexpected package name: ${packageJson.name}`);
}
if (
  !Array.isArray(packageJson.keywords) ||
  !packageJson.keywords.includes("pi-package")
) {
  failures.push("package.json missing pi-package keyword");
}
if (
  !Array.isArray(packageJson.pi?.extensions) ||
  !packageJson.pi.extensions.includes("./src/adapters/inbound/pi/extension.ts")
) {
  failures.push("pi manifest extensions missing");
}

// 3. Node engine requirement (engines.node >= 22.19.0).
const required = String(packageJson.engines?.node ?? "").match(
  />=(\d+)\.(\d+)\.(\d+)/,
);
if (required) {
  const [major] = process.versions.node.split(".").map(Number);
  if (!(Number(major) >= Number(required[1]))) {
    failures.push(
      `node ${process.versions.node} does not satisfy engines.node ${packageJson.engines.node}`,
    );
  }
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`node-smoke-test: FAIL ${failure}`);
  }
  process.exit(1);
}

console.log("node-smoke-test: ok");
process.exit(0);
