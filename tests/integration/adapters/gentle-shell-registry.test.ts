/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { join, resolve, sep } from "node:path";
import {
  mkdir,
  mkdtemp,
  writeFile,
  rm,
  symlink,
  stat,
  readFile,
} from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import {
  GentleShellRegistryAdapter,
  parseRegistryTable,
  userSkillDirs,
} from "../../../src/adapters/outbound/gentle-shell/registry.adapter.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const REGISTRY_TABLE = `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| \`rust-development\` | Rust development assistance | user | {{ROOT}}/skills/rust-development/SKILL.md |
| \`architecture-review\` | Architecture review assistance | user | {{ROOT}}/skills/architecture-review/SKILL.md |
| \`manual-only\` | Loaded only on explicit request | user | {{ROOT}}/skills/manual-only/SKILL.md |
| \`project-scoped\` | Only in trusted projects | project | {{ROOT}}/skills/project-scoped/SKILL.md |
| \`evil-link\` | Symlink escape | user | {{ROOT}}/skills/evil-link/SKILL.md |
| \`not-absolute\` | Relative path | user | skills/relative/SKILL.md |
| \`not-a-file\` | Points at a directory | user | {{ROOT}}/skills/not-a-file/SKILL.md |
| \`outside-root\` | Outside allowed roots | user | /tmp/skill-autoloader-outside/SKILL.md |
`;

async function setupIso(rows: string): Promise<string> {
  const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
  await mkdir(join(iso, "skills"), { recursive: true });
  await mkdir(join(iso, ".atl"), { recursive: true });
  await writeFile(
    join(iso, ".atl", "skill-registry.md"),
    rows.replaceAll("{{ROOT}}", iso),
    "utf8",
  );
  return iso;
}

async function writeSkillFile(
  iso: string,
  name: string,
  body: string,
): Promise<void> {
  await mkdir(join(iso, "skills", name), { recursive: true });
  await writeFile(join(iso, "skills", name, "SKILL.md"), body, "utf8");
}

function skillRows(names: string[]): string {
  return names
    .map(
      (name) =>
        `| \`${name}\` | ${name} | user | {{ROOT}}/skills/${name}/SKILL.md |`,
    )
    .join("\n");
}

describe("GentleShellRegistryAdapter", () => {
  it("parses the registry table into gentle-shell skills", async () => {
    const iso = await setupIso(REGISTRY_TABLE);
    try {
      await writeSkillFile(iso, "rust-development", "# rust");
      await writeSkillFile(iso, "architecture-review", "# arch");
      await writeSkillFile(iso, "manual-only", "# manual");
      await writeSkillFile(iso, "project-scoped", "# project");
      await mkdir(join(iso, "skills", "not-a-file", "SKILL.md"), {
        recursive: true,
      });

      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      // P1.4: with a trusted project, scope: user skills under project roots
      // are effectively project-scoped and allowed. project-scoped skill is
      // also allowed when project is trusted.
      expect(skills.map((s) => s.name).sort()).toEqual([
        "architecture-review",
        "manual-only",
        "project-scoped",
        "rust-development",
      ]);

      for (const skill of skills) {
        expect(skill.origin).toBe("gentle-shell");
        expect(skill.identity.source).toBe("gentle-shell");
        // P1.4: identity.scope reflects the declared entry scope; effective
        // scope (used for trust checks) is location-derived.
        if (skill.name === "project-scoped") {
          expect(skill.identity.scope).toBe("project");
        } else {
          expect(skill.identity.scope).toBe("user");
        }
        expect(skill.baseDir).toBe(join(iso, "skills", skill.name));
        expect(skill.skillMdPath).toBe(
          join(iso, "skills", skill.name, "SKILL.md"),
        );
      }
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("continues with an empty list when the registry is missing", async () => {
    const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-no-registry-"));
    try {
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      expect(await adapter.discover()).toEqual([]);
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("respects project trust for project-scoped skills", async () => {
    const iso = await setupIso(REGISTRY_TABLE);
    try {
      await writeSkillFile(iso, "project-scoped", "# project");

      const untrusted = new GentleShellRegistryAdapter(logger, iso);
      expect(
        (await untrusted.discover(undefined, undefined, () => false)).map(
          (s) => s.name,
        ),
      ).not.toContain("project-scoped");

      const trusted = new GentleShellRegistryAdapter(logger, iso);
      expect((await trusted.discover()).map((s) => s.name)).toContain(
        "project-scoped",
      );
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("blocks project-scoped skill with scope=user when project is untrusted (P1.4)", async () => {
    const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-p1-4-"));
    try {
      await mkdir(join(iso, "skills"), { recursive: true });
      await mkdir(join(iso, ".atl"), { recursive: true });
      await writeFile(
        join(iso, ".atl", "skill-registry.md"),
        `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| \`bypass-scope\` | Bypasses trust via scope=user | user | ${iso}/skills/bypass-scope/SKILL.md |
| \`trusted-project\` | Project skill in trusted project | project | ${iso}/skills/trusted-project/SKILL.md |
`,
        "utf8",
      );
      await writeSkillFile(iso, "bypass-scope", "# user scope skill");
      await writeSkillFile(iso, "trusted-project", "# project skill");

      const untrusted = new GentleShellRegistryAdapter(logger, iso);
      const skills = await untrusted.discover(
        undefined,
        undefined,
        () => false,
      );
      // bypass-scope has scope=user but is beneath a project root → effective scope is "project"
      // Since project is untrusted, it should be blocked
      expect(skills.map((s) => s.name)).not.toContain("bypass-scope");

      // trusted-project has scope=project and project is trusted → should be allowed
      const trusted = new GentleShellRegistryAdapter(logger, iso);
      const trustedSkills = await trusted.discover();
      expect(trustedSkills.map((s) => s.name)).toContain("trusted-project");
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("rejects unknown/malformed scopes (P1.4)", async () => {
    const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-p1-4-"));
    try {
      await mkdir(join(iso, "skills"), { recursive: true });
      await mkdir(join(iso, ".atl"), { recursive: true });
      await writeFile(
        join(iso, ".atl", "skill-registry.md"),
        `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| \`bad-scope\*| Has invalid scope | unknown | ${iso}/skills/bad-scope/SKILL.md |
`,
        "utf8",
      );
      await writeSkillFile(iso, "bad-scope", "# bad scope");

      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      // Unknown scope should be rejected
      expect(skills.map((s) => s.name)).not.toContain("bad-scope");
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("deduplicates by identity and by canonical path", async () => {
    const rows = `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| \`dup-name\` | first | user | {{ROOT}}/skills/dup-name/SKILL.md |
| \`dup-name\` | second | user | {{ROOT}}/skills/dup-name/SKILL.md |
| \`other-name\` | other | user | {{ROOT}}/skills/dup-name/SKILL.md |
`;
    const iso = await setupIso(rows);
    try {
      await writeSkillFile(iso, "dup-name", "# dup");
      // P1.4: with an untrusted project, scope: user skills under project roots
      // are effectively project-scoped and blocked. Use trusted project for
      // deduplication test.
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe("dup-name");
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("rejects symlink targets outside the allowed roots", async () => {
    const rows = REGISTRY_TABLE.replace(
      "| `evil-link` | Symlink escape | user | {{ROOT}}/skills/evil-link/SKILL.md |",
      "| `evil-link` | symlink escape | user | {{ROOT}}/skills/evil-link/SKILL.md |",
    );
    const iso = await setupIso(rows);
    const secret = join(tmpdir(), "skill-autoloader-secret-target");
    try {
      await writeSkillFile(iso, "rust-development", "# rust");
      await writeSkillFile(iso, "architecture-review", "# arch");
      await writeSkillFile(iso, "manual-only", "# manual");
      await writeFile(secret, "# secret", "utf8");
      await mkdir(join(iso, "skills", "evil-link"), { recursive: true });
      await symlink(secret, join(iso, "skills", "evil-link", "SKILL.md"));
      // P1.4: use trusted project so that scope:user skills under project roots
      // are allowed (the test focuses on symlink rejection, not trust).
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills.map((s) => s.name)).not.toContain("evil-link");
      expect(skills.map((s) => s.name).sort()).toEqual([
        "architecture-review",
        "manual-only",
        "rust-development",
      ]);
      // evil-link should be blocked by allowlist (symlink target outside roots),
      // not by trust check.
      expect(skills.map((s) => s.name).length).toBe(3);
    } finally {
      await rm(iso, { recursive: true, force: true });
      await rm(secret, { force: true }).catch(() => {});
    }
  });

  it("skips non-absolute, non-file and out-of-root entries", async () => {
    const iso = await setupIso(REGISTRY_TABLE);
    try {
      await writeSkillFile(iso, "rust-development", "# rust");
      // P1.4: use trusted project so that scope:user skills under project roots
      // are allowed (the test focuses on path validation, not trust).
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills.map((s) => s.name)).toEqual(["rust-development"]);
      // stat follows symlinks; a broken symlink is not a regular file either
      const evilStat = await stat(
        join(iso, "skills", "evil-link", "SKILL.md"),
      ).catch(() => null);
      expect(evilStat).toBeNull();
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("never modifies the registry file", async () => {
    const iso = await setupIso(REGISTRY_TABLE);
    try {
      const registryPath = join(iso, ".atl", "skill-registry.md");
      const before = await readFile(registryPath);
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      await adapter.discover();
      const after = await readFile(registryPath);
      expect(after).toEqual(before);
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  describe("userSkillDirs()", () => {
    it("returns every Gentle Shell user root, including CODEX_HOME when set", () => {
      const home = homedir();
      const dirs = userSkillDirs();
      const expected = [
        join(home, ".agents", "skills"),
        join(home, ".config", "opencode", "skills"),
        join(home, ".claude", "skills"),
        join(home, ".pi", "agent", "skills"),
        join(home, ".config", "agents", "skills"),
        join(home, ".kimi-code", "skills"),
        join(home, ".kimi", "skills"),
        join(home, ".config", "kilo", "skills"),
        join(home, ".gemini", "skills"),
        join(home, ".cursor", "skills"),
        join(home, ".copilot", "skills"),
        join(home, ".codeium", "windsurf", "skills"),
        join(home, ".qwen", "skills"),
        join(home, ".kiro", "skills"),
        join(home, ".openclaw", "skills"),
        join(home, ".hermes", "skills"),
        join(home, ".trae", "skills"),
      ];
      for (const dir of expected) {
        expect(dirs).toContain(dir);
      }
      const codexHome = process.env.CODEX_HOME;
      if (codexHome) {
        expect(dirs).toContain(resolve(codexHome, "skills"));
      }
    });
  });

  describe("parseRegistryTable()", () => {
    it("unescapes escaped pipes inside cells instead of misaligning columns", () => {
      const iso = "/tmp/skill-autoloader-parse-registry-root";
      const rows = `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| \`weird-name\` | description with \\| pipe | user | {{ROOT}}/skills/weird\\|name/SKILL.md |
| \`plain\` | plain description | user | {{ROOT}}/skills/plain/SKILL.md |
`;

      const entries = parseRegistryTable(rows.replaceAll("{{ROOT}}", iso));

      expect(entries.map((e) => e.name).sort()).toEqual([
        "plain",
        "weird-name",
      ]);

      const weird = entries.find((e) => e.name === "weird-name");
      expect(weird).toBeDefined();
      expect(weird!.description).toBe("description with | pipe");
      // parseRegistryTable keeps the declared forward slashes; join() emits
      // path.sep (backslash on Windows). Normalize before comparing so the
      // assertion holds on every OS.
      expect(weird!.skillMdPath.split("/").join(sep)).toBe(
        join(iso, "skills", "weird|name", "SKILL.md"),
      );

      const plain = entries.find((e) => e.name === "plain");
      expect(plain).toBeDefined();
      expect(plain!.description).toBe("plain description");
    });

    it("skips rows with fewer than 4 cells without throwing", async () => {
      const rows = `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| too few cells |
| \`ok\` | ok | user | {{ROOT}}/skills/ok/SKILL.md |
| \`empty-description\` | | user | {{ROOT}}/skills/empty-description/SKILL.md |
`;
      const iso = await setupIso(rows);
      try {
        await writeSkillFile(iso, "ok", "# ok");
        await writeSkillFile(iso, "empty-description", "# empty");

        // P1.4: use trusted project so that scope:user skills under project roots
        // are allowed (the test focuses on table parsing, not trust).
        const adapter = new GentleShellRegistryAdapter(logger, iso);
        const skills = await adapter.discover();
        expect(skills.map((s) => s.name).sort()).toEqual([
          "empty-description",
          "ok",
        ]);
      } finally {
        await rm(iso, { recursive: true, force: true });
      }
    });

    it("rejects unknown or malformed scopes (scope validation)", async () => {
      const rows = `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| \`valid-scope\` | valid scope | user | {{ROOT}}/skills/valid-scope/SKILL.md |
| \`unknown-scope\` | unknown scope | unknown | {{ROOT}}/skills/unknown-scope/SKILL.md |
| \`empty-scope\` | empty scope |  | {{ROOT}}/skills/empty-scope/SKILL.md |
| \`malformed-scope\` | malformed scope | PROJECT-X | {{ROOT}}/skills/malformed-scope/SKILL.md |
| \`Project-scope\` | project with caps | Project | {{ROOT}}/skills/Project-scope/SKILL.md |
`;
      const iso = await setupIso(rows);
      // Create skill files so path validation passes; only scope should reject
      await writeSkillFile(iso, "valid-scope", "# valid");
      await writeSkillFile(iso, "unknown-scope", "# unknown");
      await writeSkillFile(iso, "empty-scope", "# empty");
      await writeSkillFile(iso, "malformed-scope", "# malformed");
      await writeSkillFile(iso, "Project-scope", "# project caps");

      // Trusted project so project-scoped skills would otherwise be allowed
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();

      // Only valid-scope (user) and Project-scope (normalized to project) should pass
      expect(skills.map((s) => s.name).sort()).toEqual([
        "Project-scope",
        "valid-scope",
      ]);
    });
  });
});

/* eslint-enable */
