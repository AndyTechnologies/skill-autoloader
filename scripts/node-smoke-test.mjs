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

// 4. Entry point loadability (specification 7.1).
// Verify the Pi extension entry point declared in package.json exists under
// plain Node.js and exposes a default function
// (ExtensionFactory = (pi: ExtensionAPI) => void | Promise<void>).
// Node.js cannot import TypeScript directly, so we read and inspect the
// source instead of evaluating it.
try {
  const entryPath = new URL(
    "../src/adapters/inbound/pi/extension.ts",
    import.meta.url,
  );
  const entrySource = await readFile(entryPath, "utf8");
  if (!/export\s+default\s+function\b/.test(entrySource)) {
    failures.push(
      "pi extension entry point does not export a default function",
    );
  } else {
    const defaultFnMatch = entrySource.match(
      /export\s+default\s+function\s+(\w+)\s*\(([^)]*)\)/,
    );
    if (!defaultFnMatch) {
      failures.push(
        "pi extension entry point default export is not a named function",
      );
    } else {
      const params = defaultFnMatch[2].replace(/\s/g, "").replace(/,$/, "");
      if (params.split(",").length !== 1) {
        failures.push(
          `pi extension entry point expects 1 parameter (ExtensionAPI), got ${params.split(",").length}`,
        );
      }
    }
  }
} catch (error) {
  failures.push(
    `cannot read pi extension entry point: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}

// 5. No accidental Bun globals in the source artifact.
// The production source (src/) must not import Bun-specific modules.
try {
  const entrySource = await readFile(
    new URL("../src/adapters/inbound/pi/extension.ts", import.meta.url),
    "utf8",
  );
  for (const bunGlobal of [
    "import.meta.bun",
    "Bun.",
    "from 'bun:'",
    'from "bun:"',
  ]) {
    if (entrySource.includes(bunGlobal)) {
      failures.push(`entry point uses Bun global: ${bunGlobal}`);
    }
  }
} catch (error) {
  failures.push(
    `cannot read entry point source: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`node-smoke-test: FAIL ${failure}`);
  }
  process.exit(1);
}

console.log("node-smoke-test: ok");
process.exit(0);
