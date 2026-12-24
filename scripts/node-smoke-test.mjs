import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

/**
 * Strips comments and string literals from source code while preserving line
 * breaks (so reported line/column numbers stay meaningful). This avoids false
 * positives from Bun names appearing inside comments or strings, without
 * depending on a full TypeScript AST (the project's typescript package is a
 * stub without the compiler API).
 */
function stripCommentsAndStrings(code) {
  // Primero: comentarios y strings literales (no template literals).
  let result = code.replace(
    /\/\/[^\n\r]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g,
    (match) => {
      let replacement = "";
      for (const c of match) {
        replacement += c === "\n" ? "\n" : " ";
      }
      return replacement;
    },
  );

  // Segundo: template literals — borrar texto estático fuera de ${...}
  // pero mantener las interpolaciones intactas (así `Bun` dentro de ${...}
  // sigue siendo detectable).
  result = result.replace(/`([\s\S]*?)`/g, (_match, templateContent) => {
    let processed = "";
    let lastIndex = 0;
    const interpolRe = /\$\{[^}]*\}/g;
    let m;
    while ((m = interpolRe.exec(templateContent)) !== null) {
      processed += " ".repeat(m.index - lastIndex);
      processed += m[0]; // mantener interpolación intacta
      lastIndex = m.index + m[0].length;
    }
    processed += " ".repeat(templateContent.length - lastIndex);
    return "`" + processed + "`";
  });

  return result;
}

const BUN_DETECTORS = [
  {
    kind: "bun-module-import",
    re: /from\s+["']bun\b/g,
  },
  {
    kind: "bun-dynamic-import",
    re: /import\s*\(\s*["']bun\b/g,
  },
  {
    kind: "bun-global-property",
    re: /\bBun\.[A-Za-z_]/g,
  },
  {
    kind: "bun-global-this",
    re: /globalThis\.Bun/g,
  },
  {
    kind: "import.meta.bun",
    re: /import\.meta\.bun/g,
  },
  {
    kind: "process.versions.bun",
    re: /process\.versions\.bun/g,
  },
  {
    kind: "process.bun",
    re: /process\.bun\b/g,
  },
  {
    kind: "bun-identifier",
    re: /\bBun\b(?!\s*\.)/g,
  },
];

/**
 * Production source must remain independent of the Bun runtime. Every file
 * under src/ is scanned for forbidden Bun dependencies. Comments and string
 * literals are stripped first so matches inside them are not reported.
 */
async function collectTsFiles(dir) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectTsFiles(full)));
    } else if (entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

function lineColFromOffset(code, offset) {
  const lines = code.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines[lines.length - 1].length };
}

try {
  const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
  const srcFiles = await collectTsFiles(SRC_DIR);
  for (const file of srcFiles) {
    const source = await readFile(file, "utf8");
    let clean;
    try {
      clean = stripCommentsAndStrings(source);
    } catch (err) {
      failures.push(
        `cannot strip comments/strings in ${file}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      continue;
    }
    for (const detector of BUN_DETECTORS) {
      detector.re.lastIndex = 0;
      for (const match of clean.matchAll(detector.re)) {
        const { line, character } = lineColFromOffset(clean, match.index);
        failures.push(
          `Bun dependency in ${file}:${line + 1}:${character + 1} (${detector.kind}: ${match[0]})`,
        );
      }
    }
  }
} catch (error) {
  failures.push(
    `cannot scan src/ for Bun dependencies: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}

// 5. No accidental Bun globals in the entry point artifact (kept for
//    backwards compatibility with the previous smoke test).
try {
  const entrySource = await readFile(
    new URL("../src/adapters/inbound/pi/extension.ts", import.meta.url),
    "utf8",
  );
  const cleanEntry = stripCommentsAndStrings(entrySource);
  for (const bunGlobal of [
    "import.meta.bun",
    "Bun.",
    "from 'bun:'",
    'from "bun:"',
  ]) {
    if (cleanEntry.includes(bunGlobal)) {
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
