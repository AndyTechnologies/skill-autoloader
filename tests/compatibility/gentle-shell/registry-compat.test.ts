/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import { join, sep } from "node:path";
import {
  writeFile,
  readFile,
  mkdir,
  mkdtemp,
  rm,
  copyFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { GentleShellRegistryAdapter } from "../../../src/adapters/outbound/gentle-shell/registry.adapter.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";

const FIXTURES = fileURLToPath(
  new URL("../../../tests/fixtures/", import.meta.url),
);
const REGISTRY_FIXTURE = join(FIXTURES, "registries", "skill-registry.md");

const SKILLS = [
  "rust-development",
  "architecture-review",
  "github-actions",
  "database-migrations",
  "manual-only",
];

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

describe("gentle-shell registry compatibility", () => {
  let iso = "";

  beforeAll(async () => {
    iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-compat-"));
    await mkdir(join(iso, ".atl"), { recursive: true });
    await mkdir(join(iso, "skills"), { recursive: true });

    const fixtureTable = await readFile(REGISTRY_FIXTURE, "utf8");
    const skillsRoot = join(iso, "skills");
    for (const name of SKILLS) {
      await mkdir(join(skillsRoot, name), { recursive: true });
      await copyFile(
        join(FIXTURES, "skills", name, "SKILL.md"),
        join(skillsRoot, name, "SKILL.md"),
      );
    }
    // The fixture table points at the repo fixture root; rewrite it into the
    // isolated profile so nothing outside it is touched.
    const registry = fixtureTable.replaceAll(
      "/home/andy/Proyectos/skill-autoloader/tests/fixtures/skills",
      join(iso, "skills"),
    );
    await writeFile(join(iso, ".atl", "skill-registry.md"), registry, "utf8");
  });

  afterAll(async () => {
    await rm(iso, { recursive: true, force: true }).catch(() => {});
  });

  it("reads the registry and maps its entries to gentle-shell skills", async () => {
    // P1.4: with a trusted project, scope:user skills under project roots are
    // effectively project-scoped and allowed. Use () => true so skills are
    // discovered regardless of declared scope.
    const adapter = new GentleShellRegistryAdapter(logger, iso);
    const skills = await adapter.discover();

    expect(skills.map((s) => s.name).sort()).toEqual([...SKILLS].sort());
    for (const skill of skills) {
      expect(skill.origin).toBe("gentle-shell");
      expect(skill.identity.source).toBe("gentle-shell");
      // P1.4: identity.scope reflects declared entry scope; effective scope
      // (used for trust checks) is location-derived.
      expect(skill.identity.scope).toBe("user");
      expect(skill.baseDir).toBe(join(iso, "skills", skill.name));
      expect(skill.skillMdPath).toBe(
        join(iso, "skills", skill.name, "SKILL.md"),
      );
    }
  });

  it("surfaces skills that are not in the native inventory", async () => {
    // With no Pi inventory feeding the catalog, every registry skill is an
    // additional skill discovered only through the gentle-shell registry.
    // P1.4: use trusted project so that scope:user skills under project roots
    // are allowed (the test focuses on registry integration, not trust).
    const adapter = new GentleShellRegistryAdapter(logger, iso);
    const skills = await adapter.discover();
    expect(skills.length).toBeGreaterThanOrEqual(SKILLS.length);
    expect(skills.every((s) => s.origin === "gentle-shell")).toBe(true);
  });

  it("works inside an isolated profile without touching user roots", async () => {
    // P1.4: use trusted project so that scope:user skills under project roots
    // are allowed (the test focuses on isolated profile behavior, not trust).
    const adapter = new GentleShellRegistryAdapter(logger, iso);
    const skills = await adapter.discover();
    expect(skills.length).toBe(SKILLS.length);
    const skillsPrefix = join(iso, "skills") + sep;
    for (const skill of skills) {
      expect(skill.baseDir.startsWith(skillsPrefix)).toBe(true);
    }
  });

  it("never modifies the registry file", async () => {
    const registryPath = join(iso, ".atl", "skill-registry.md");
    const before = await readFile(registryPath, "utf8");
    const adapter = new GentleShellRegistryAdapter(logger, iso);
    await adapter.discover();
    const after = await readFile(registryPath, "utf8");
    expect(after).toBe(before);
  });
});

/* eslint-enable */
