// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it } from "bun:test";
import { dirname, join, resolve, sep } from "node:path";
import {
  mkdir,
  mkdtemp,
  writeFile,
  rm,
  symlink,
  stat,
  readFile,
  chmod,
} from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import {
  GentleShellRegistryAdapter,
  parseRegistryTable,
  userSkillDirs,
} from "../../../src/adapters/outbound/gentle-shell/registry.adapter.ts";
import { PiSkillInventoryAdapter } from "../../../src/adapters/outbound/pi/skill-inventory.adapter.ts";
import { CompositeSkillCatalog } from "../../../src/adapters/outbound/composite-skill-catalog.adapter.ts";
import { FilesystemConfigRepository } from "../../../src/adapters/outbound/filesystem/config-repository.adapter.ts";
import { ResolveSkills } from "../../../src/application/use-cases/resolve-skills.ts";
import type { ResolvedSkill } from "../../../src/application/use-cases/resolve-skills.ts";
import type { Skill } from "../../../src/domain/entities/skill.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";
import type { ActivationPolicy } from "../../../src/domain/value-objects/activation-policy.ts";
import { DEFAULT_ACTIVATION_POLICY } from "../../../src/domain/value-objects/activation-policy.ts";
import { initialAutoLoaderConfig } from "../../../src/domain/value-objects/autoloader-config.ts";
import type { SkillConfig } from "../../../src/application/ports/config-repository.port.ts";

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

      const adapter = GentleShellRegistryAdapter.create(logger, iso);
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
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      expect(await adapter.discover()).toEqual([]);
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("respects project trust for project-scoped skills", async () => {
    const iso = await setupIso(REGISTRY_TABLE);
    try {
      await writeSkillFile(iso, "project-scoped", "# project");

      const untrusted = GentleShellRegistryAdapter.create(logger, iso);
      expect(
        (await untrusted.discover(undefined, undefined, () => false)).map(
          (s) => s.name,
        ),
      ).not.toContain("project-scoped");

      const trusted = GentleShellRegistryAdapter.create(logger, iso);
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

      const untrusted = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await untrusted.discover(
        undefined,
        undefined,
        () => false,
      );
      // bypass-scope has scope=user but is beneath a project root → effective scope is "project"
      // Since project is untrusted, it should be blocked
      expect(skills.map((s) => s.name)).not.toContain("bypass-scope");

      // trusted-project has scope=project and project is trusted → should be allowed
      const trusted = GentleShellRegistryAdapter.create(logger, iso);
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
| \`bad-scope*| Has invalid scope | unknown | ${iso}/skills/bad-scope/SKILL.md |
`,
        "utf8",
      );
      await writeSkillFile(iso, "bad-scope", "# bad scope");

      const adapter = GentleShellRegistryAdapter.create(logger, iso);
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
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0]!.name).toBe("dup-name");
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
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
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
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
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
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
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
      const dirs = userSkillDirs({});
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
        const adapter = GentleShellRegistryAdapter.create(logger, iso);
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
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();

      // Only valid-scope (user) and Project-scope (normalized to project) should pass
      expect(skills.map((s) => s.name).sort()).toEqual([
        "Project-scope",
        "valid-scope",
      ]);
    });
  });

  describe("P1.5 — disable-model-invocation frontmatter fail-closed", () => {
    async function setupWithSkill(
      iso: string,
      name: string,
      frontmatter: string,
      body: string = "# skill",
    ): Promise<void> {
      await writeSkillFile(iso, name, frontmatter + body);
    }

    function registryRow(name: string, scope: string = "user"): string {
      return `| \`${name}\` | ${name} | ${scope} | {{ROOT}}/skills/${name}/SKILL.md |`;
    }

    const baseTable = `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |`;

    function makeTable(rows: string[]): string {
      return baseTable + "\n" + rows.join("\n") + "\n";
    }

    it("F01: true -> enabled (blocks auto-invocation)", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-true")]));
      await setupWithSkill(
        iso,
        "skill-true",
        "---\ndisable-model-invocation: true\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F02: false -> disabled (does NOT block auto-invocation)", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-false")]));
      await setupWithSkill(
        iso,
        "skill-false",
        "---\ndisable-model-invocation: false\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0]!.disableModelInvocation).toBe(false);
    });

    it("F03: property absent -> absent (default policy applies)", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-absent")]));
      await setupWithSkill(iso, "skill-absent", "---\nname: test\n---\n");
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0]!.disableModelInvocation).toBe(false);
    });

    it("F04: file without frontmatter -> absent", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-nofm")]));
      await setupWithSkill(iso, "skill-nofm", "", "# just content");
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0]!.disableModelInvocation).toBe(false);
    });

    it("F05: LF delimiters parsed correctly", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-lf")]));
      await setupWithSkill(
        iso,
        "skill-lf",
        "---\ndisable-model-invocation: true\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F06: CRLF delimiters -> same result as LF", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-crlf")]));
      await setupWithSkill(
        iso,
        "skill-crlf",
        "---\r\ndisable-model-invocation: true\r\n---\r\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F07: BOM + valid frontmatter -> correct result", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-bom")]));
      const skillContent =
        "\ufeff---\ndisable-model-invocation: false\n---\n# skill";
      await setupWithSkill(iso, "skill-bom", skillContent);
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(false);
    });

    it("F09: no closing delimiter -> invalid (blocks auto-invocation)", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-unclosed")]));
      await setupWithSkill(
        iso,
        "skill-unclosed",
        "---\ndisable-model-invocation: true\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F10: empty value -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-empty")]));
      await setupWithSkill(
        iso,
        "skill-empty",
        "---\ndisable-model-invocation:\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F11: value 1 -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-val1")]));
      await setupWithSkill(
        iso,
        "skill-val1",
        "---\ndisable-model-invocation: 1\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F12: value 0 -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-val0")]));
      await setupWithSkill(
        iso,
        "skill-val0",
        "---\ndisable-model-invocation: 0\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F13: value null -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-null")]));
      await setupWithSkill(
        iso,
        "skill-null",
        "---\ndisable-model-invocation: null\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F14: value 42 -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-val42")]));
      await setupWithSkill(
        iso,
        "skill-val42",
        "---\ndisable-model-invocation: 42\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it('F15: quoted "true" -> invalid', async () => {
      const iso = await setupIso(makeTable([registryRow("skill-quoted")]));
      await setupWithSkill(
        iso,
        "skill-quoted",
        '---\ndisable-model-invocation: "true"\n---\n',
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F17: duplicate key -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-dup")]));
      await setupWithSkill(
        iso,
        "skill-dup",
        "---\ndisable-model-invocation: true\ndisable-model-invocation: false\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F19: full-line comment -> parsed correctly", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-comment")]));
      await setupWithSkill(
        iso,
        "skill-comment",
        "---\n# this is a comment\ndisable-model-invocation: true\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F20: inline comment after boolean -> parsed correctly", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-inline")]));
      await setupWithSkill(
        iso,
        "skill-inline",
        "---\ndisable-model-invocation: true # this is enabled\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F21: # inside quoted value -> not treated as comment", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-hash")]));
      await setupWithSkill(
        iso,
        "skill-hash",
        '---\ndisable-model-invocation: "true # not a comment"\n---\n',
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });

    it("F22: other key with true -> does not affect disable-model-invocation", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-other")]));
      await setupWithSkill(
        iso,
        "skill-other",
        "---\nother-key: true\ndisable-model-invocation: false\n---\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(false);
    });

    it("F23: key outside frontmatter -> not interpreted", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-outside")]));
      await setupWithSkill(
        iso,
        "skill-outside",
        "---\nname: test\n---\ndisable-model-invocation: true\n",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(false);
    });

    it("F28: general parsing error -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-err")]));
      await setupWithSkill(
        iso,
        "skill-err",
        "---\ndisable-model-invocation: true",
      );
      const adapter = GentleShellRegistryAdapter.create(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0]!.disableModelInvocation).toBe(true);
    });
  });

  const ROOT_MATRIX: readonly {
    readonly id: string;
    readonly label: string;
    readonly homeSegments?: readonly string[];
    readonly codexHomeSegments?: readonly string[];
    readonly codexFallback?: boolean;
  }[] = [
    {
      id: "P26-13",
      label: ".agents/skills",
      homeSegments: [".agents", "skills"],
    },
    {
      id: "P26-14",
      label: ".config/opencode/skills",
      homeSegments: [".config", "opencode", "skills"],
    },
    {
      id: "P26-15",
      label: ".claude/skills",
      homeSegments: [".claude", "skills"],
    },
    {
      id: "P26-16",
      label: ".pi/agent/skills",
      homeSegments: [".pi", "agent", "skills"],
    },
    {
      id: "P26-17",
      label: ".config/agents/skills",
      homeSegments: [".config", "agents", "skills"],
    },
    {
      id: "P26-18",
      label: ".kimi-code/skills",
      homeSegments: [".kimi-code", "skills"],
    },
    { id: "P26-19", label: ".kimi/skills", homeSegments: [".kimi", "skills"] },
    {
      id: "P26-20",
      label: ".config/kilo/skills",
      homeSegments: [".config", "kilo", "skills"],
    },
    {
      id: "P26-21",
      label: ".gemini/skills",
      homeSegments: [".gemini", "skills"],
    },
    {
      id: "P26-22",
      label: ".gemini/config/skills",
      homeSegments: [".gemini", "config", "skills"],
    },
    {
      id: "P26-23",
      label: ".gemini/antigravity/skills",
      homeSegments: [".gemini", "antigravity", "skills"],
    },
    {
      id: "P26-24",
      label: ".gemini/antigravity-desktop/skills",
      homeSegments: [".gemini", "antigravity-desktop", "skills"],
    },
    {
      id: "P26-25",
      label: ".gemini/antigravity-cli/skills",
      homeSegments: [".gemini", "antigravity-cli", "skills"],
    },
    {
      id: "P26-26",
      label: ".cursor/skills",
      homeSegments: [".cursor", "skills"],
    },
    {
      id: "P26-27",
      label: ".copilot/skills",
      homeSegments: [".copilot", "skills"],
    },
    {
      id: "P26-28",
      label: ".codeium/windsurf/skills",
      homeSegments: [".codeium", "windsurf", "skills"],
    },
    { id: "P26-29", label: ".qwen/skills", homeSegments: [".qwen", "skills"] },
    { id: "P26-30", label: ".kiro/skills", homeSegments: [".kiro", "skills"] },
    {
      id: "P26-31",
      label: ".openclaw/skills",
      homeSegments: [".openclaw", "skills"],
    },
    {
      id: "P26-32",
      label: ".hermes/skills",
      homeSegments: [".hermes", "skills"],
    },
    { id: "P26-33", label: ".trae/skills", homeSegments: [".trae", "skills"] },
    {
      id: "P26-34",
      label: ".codex/skills (fallback)",
      homeSegments: [".codex", "skills"],
      codexFallback: true,
    },
    {
      id: "P26-35",
      label: "CODEX_HOME/skills (override)",
      codexHomeSegments: ["skills"],
    },
  ];

  async function discoverRealSkill(params: {
    readonly home: string;
    readonly codexHome?: string | null;
    readonly skillMdPath: string;
    readonly skillName: string;
  }): Promise<readonly Skill[]> {
    const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
    await mkdir(join(iso, ".atl"), { recursive: true });
    await writeFile(
      join(iso, ".atl", "skill-registry.md"),
      `| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n| \`${params.skillName}\` | ${params.skillName} | user | ${params.skillMdPath} |\n`,
      "utf8",
    );
    try {
      const adapter = GentleShellRegistryAdapter.create(
        logger,
        iso,
        () => true,
      );
      return await adapter.discover(undefined, undefined, () => true, {
        home: params.home,
        codexHome: params.codexHome,
      });
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  }

  describe("P26 — descubrimiento real raíz por raíz (ODD-10.2)", () => {
    it("P26-01: userSkillDirs() incluye todas las raíces esperadas (temp home)", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      try {
        const dirs = userSkillDirs({ home: tempHome });
        const expected: string[] = [
          join(tempHome, ".agents", "skills"),
          join(tempHome, ".config", "opencode", "skills"),
          join(tempHome, ".claude", "skills"),
          join(tempHome, ".pi", "agent", "skills"),
          join(tempHome, ".config", "agents", "skills"),
          join(tempHome, ".kimi-code", "skills"),
          join(tempHome, ".kimi", "skills"),
          join(tempHome, ".config", "kilo", "skills"),
          join(tempHome, ".gemini", "skills"),
          join(tempHome, ".gemini", "config", "skills"),
          join(tempHome, ".gemini", "antigravity", "skills"),
          join(tempHome, ".gemini", "antigravity-desktop", "skills"),
          join(tempHome, ".gemini", "antigravity-cli", "skills"),
          join(tempHome, ".cursor", "skills"),
          join(tempHome, ".copilot", "skills"),
          join(tempHome, ".codeium", "windsurf", "skills"),
          join(tempHome, ".qwen", "skills"),
          join(tempHome, ".kiro", "skills"),
          join(tempHome, ".openclaw", "skills"),
          join(tempHome, ".hermes", "skills"),
          join(tempHome, ".trae", "skills"),
        ];
        for (const dir of expected) {
          expect(dirs).toContain(dir);
        }
        expect(dirs).toHaveLength(new Set(dirs).size);
      } finally {
        await rm(tempHome, { recursive: true, force: true });
      }
    });

    it("P26-02: codexHome pasado se agrega a userSkillDirs()", () => {
      const codexHomeDir = join(tmpdir(), "codex-test-home");
      const dirs = userSkillDirs({ codexHome: codexHomeDir });
      expect(dirs).toContain(join(codexHomeDir, "skills"));
    });

    it("P26-03: codexHome: null desactiva explícitamente cualquier raíz codex", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      try {
        const dirs = userSkillDirs({ home: tempHome, codexHome: null });
        expect(dirs).not.toContain(join(tempHome, ".codex", "skills"));
        const codexRoots = dirs.filter((d) =>
          d.endsWith(join(".codex", "skills")),
        );
        expect(codexRoots).toHaveLength(0);
      } finally {
        await rm(tempHome, { recursive: true, force: true });
      }
    });

    it("P26-04: skills descubiertas en raíces del proyecto", async () => {
      const iso2 = await setupIso(
        `| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n| \`project-skill\` | project skill | user | {{ROOT}}/skills/project-skill/SKILL.md |\n`,
      );
      await writeSkillFile(iso2, "project-skill", "# project skill");

      const adapter = GentleShellRegistryAdapter.create(logger, iso2);
      const skills = await adapter.discover();
      expect(skills.map((s) => s.name)).toContain("project-skill");

      await rm(iso2, { recursive: true, force: true });
    });

    for (const row of ROOT_MATRIX) {
      it(`${row.id}: descubre skill real en ${row.label} (discover con { home, codexHome })`, async () => {
        const previousCodexHome = process.env.CODEX_HOME;
        delete process.env.CODEX_HOME;
        const tempHome = await mkdtemp(
          join(tmpdir(), "skill-autoloader-home-"),
        );
        let tempCodexHome: string | undefined;
        try {
          let skillMdPath: string;
          let codexHome: string | undefined;
          if (row.codexHomeSegments) {
            tempCodexHome = await mkdtemp(
              join(tmpdir(), "skill-autoloader-codex-"),
            );
            codexHome = tempCodexHome;
            skillMdPath = join(
              tempCodexHome,
              ...row.codexHomeSegments,
              "skill-matrix",
              "SKILL.md",
            );
          } else {
            skillMdPath = join(
              tempHome,
              ...(row.homeSegments ?? []),
              "skill-matrix",
              "SKILL.md",
            );
          }
          await mkdir(dirname(skillMdPath), { recursive: true });
          await writeFile(skillMdPath, "# skill-matrix", "utf8");

          const skills = await discoverRealSkill({
            home: tempHome,
            codexHome,
            skillMdPath,
            skillName: "skill-matrix",
          });
          expect(skills.map((s) => s.name)).toContain("skill-matrix");
        } finally {
          process.env.CODEX_HOME = previousCodexHome;
          await rm(tempHome, { recursive: true, force: true });
          if (tempCodexHome) {
            await rm(tempCodexHome, { recursive: true, force: true });
          }
        }
      });
    }

    it("P26-06: .codex/skills fallback cuando CODEX_HOME no está definido", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const previousCodexHome = process.env.CODEX_HOME;
      delete process.env.CODEX_HOME;
      try {
        // CODEX_HOME está sin definir: ~/.codex/skills bajo home es el fallback.
        const dirs = userSkillDirs({ home: tempHome, codexHome: undefined });
        expect(dirs).toContain(join(tempHome, ".codex", "skills"));
      } finally {
        process.env.CODEX_HOME = previousCodexHome;
        await rm(tempHome, { recursive: true, force: true });
      }
    });

    it("P26-07: CODEX_HOME/skills se usa cuando se define codexHome", () => {
      const codexHomeDir = join(tmpdir(), "codex-test-home");
      const dirs = userSkillDirs({ codexHome: codexHomeDir });
      expect(dirs).toContain(join(codexHomeDir, "skills"));
    });

    it("P26-08: raíz de usuario inexistente no falla el descubrimiento", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      try {
        // tempHome no tiene raíces de skills: el descubrimiento no debe lanzar.
        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n",
          "utf8",
        );

        const adapter = GentleShellRegistryAdapter.create(
          logger,
          iso,
          () => true,
        );
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        expect(skills).toEqual([]);

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-09: raíz de usuario vacía devuelve lista de skills vacía", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const emptyRoot = join(tempHome, ".gemini", "skills");
      await mkdir(emptyRoot, { recursive: true });
      try {
        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n",
          "utf8",
        );

        const adapter = GentleShellRegistryAdapter.create(
          logger,
          iso,
          () => true,
        );
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        expect(skills).toEqual([]);

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-10: skill duplicada entre dos raíces físicas distintas se deduplica", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const geminiSkillDir = join(
        tempHome,
        ".gemini",
        "skills",
        "duplicate-skill",
      );
      const claudeSkillDir = join(
        tempHome,
        ".claude",
        "skills",
        "duplicate-skill",
      );
      try {
        // Same logical skill in two different physical roots
        await mkdir(geminiSkillDir, { recursive: true });
        await mkdir(claudeSkillDir, { recursive: true });
        await writeFile(
          join(geminiSkillDir, "SKILL.md"),
          "# duplicate skill in gemini",
          "utf8",
        );
        await writeFile(
          join(claudeSkillDir, "SKILL.md"),
          "# duplicate skill in claude",
          "utf8",
        );

        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`duplicate-skill\` | dup skill | user | ${join(
              geminiSkillDir,
              "SKILL.md",
            )} |\n` +
            `| \`duplicate-skill\` | dup skill | user | ${join(
              claudeSkillDir,
              "SKILL.md",
            )} |\n`,
          "utf8",
        );

        const adapter = GentleShellRegistryAdapter.create(
          logger,
          iso,
          () => true,
        );
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        const names = skills.map((s) => s.name);
        expect(names.filter((n) => n === "duplicate-skill")).toHaveLength(1);

        // Canonical path should be deterministic (first one wins)
        const found = skills.find((s) => s.name === "duplicate-skill");
        expect(found).toBeDefined();
        expect(found!.skillMdPath).toBe(join(geminiSkillDir, "SKILL.md"));

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-11: target de symlink fuera de las raíces permitidas se rechaza", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const outsideDir = join(tmpdir(), "outside-skill");
      const skillDir = join(tempHome, ".gemini", "skills", "link-skill");
      try {
        await mkdir(outsideDir, { recursive: true });
        await writeFile(
          join(outsideDir, "SKILL.md"),
          "# outside skill",
          "utf8",
        );

        await mkdir(skillDir, { recursive: true });
        await symlink(join(outsideDir, "SKILL.md"), join(skillDir, "SKILL.md"));

        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`link-skill\` | link skill | user | ${join(skillDir, "SKILL.md")} |\n`,
          "utf8",
        );

        const adapter = GentleShellRegistryAdapter.create(
          logger,
          iso,
          () => true,
        );
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        expect(skills.map((s) => s.name)).not.toContain("link-skill");

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
        await rm(outsideDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-10B: dos habilidades con identidad distinta que apuntan al mismo archivo canónico se deduplican", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const skillDir = join(tempHome, ".gemini", "skills", "shared-skill");
      try {
        await mkdir(skillDir, { recursive: true });
        await writeFile(
          join(skillDir, "SKILL.md"),
          "# shared skill content",
          "utf8",
        );

        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`skill-alpha\` | alpha skill | user | ${join(
              skillDir,
              "SKILL.md",
            )} |\n` +
            `| \`skill-beta\` | beta skill | user | ${join(
              skillDir,
              "SKILL.md",
            )} |\n`,
          "utf8",
        );

        const adapter = GentleShellRegistryAdapter.create(
          logger,
          iso,
          () => true,
        );
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );

        // Same canonical path → only one skill accepted (dedup by path).
        expect(skills).toHaveLength(1);
        expect(skills[0]!.name).toBe("skill-alpha");
        expect(skills[0]!.skillMdPath).toBe(join(skillDir, "SKILL.md"));

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-12: múltiples raíces de usuario con distinto scope y reglas de confianza", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const projectDir = await mkdtemp(
        join(tmpdir(), "skill-autoloader-project-"),
      );
      try {
        // Project skill under project root
        const projectSkillDir = join(projectDir, "skills", "proj-skill");
        await mkdir(projectSkillDir, { recursive: true });
        await writeFile(
          join(projectSkillDir, "SKILL.md"),
          "# project skill",
          "utf8",
        );
        await mkdir(join(projectDir, ".atl"), { recursive: true });
        await writeFile(
          join(projectDir, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`proj-skill\` | project skill | user | ${join(
              projectSkillDir,
              "SKILL.md",
            )} |\n`,
          "utf8",
        );

        // User skill under user root
        const userSkillDir = join(tempHome, ".agents", "skills", "user-skill");
        await mkdir(userSkillDir, { recursive: true });
        await writeFile(join(userSkillDir, "SKILL.md"), "# user skill", "utf8");

        // Registry in the project dir (read by the adapter via cwd=projectDir),
        // referencing both skills with absolute paths.
        await mkdir(join(projectDir, ".atl"), { recursive: true });
        await writeFile(
          join(projectDir, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`proj-skill\` | project skill | project | ${join(
              projectSkillDir,
              "SKILL.md",
            )} |\n` +
            `| \`user-skill\` | user skill | user | ${join(
              userSkillDir,
              "SKILL.md",
            )} |\n`,
          "utf8",
        );

        const adapter = GentleShellRegistryAdapter.create(
          logger,
          projectDir,
          () => true,
        );

        // Trusted project: project skill loads (classified project by canonical location)
        const trustedSkills = await adapter.discover(
          projectDir,
          undefined,
          () => true,
          { home: tempHome },
        );
        const trustedNames = trustedSkills.map((s) => s.name).sort();
        expect(trustedNames).toEqual(["proj-skill", "user-skill"]);

        // Verify scope classification: proj-skill is project by canonical location
        const projSkill = trustedSkills.find((s) => s.name === "proj-skill");
        expect(projSkill).toBeDefined();
        expect(projSkill!.identity.scope).toBe("project");

        // Verify scope classification: user-skill is user by canonical location
        const userSkill = trustedSkills.find((s) => s.name === "user-skill");
        expect(userSkill).toBeDefined();
        expect(userSkill!.identity.scope).toBe("user");

        // Untrusted project: project skill does NOT load (trust gate), user skill still loads
        const untrustedSkills = await adapter.discover(
          projectDir,
          undefined,
          () => false,
          { home: tempHome },
        );
        const untrustedNames = untrustedSkills.map((s) => s.name).sort();
        expect(untrustedNames).toEqual(["user-skill"]);

        await rm(projectDir, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
        await rm(projectDir, { recursive: true, force: true }).catch(() => {});
      }
    });
  });
});

describe("DMI-01 a DMI-13 — disable-model-invocation end-to-end (readDisableModelInvocation → GentleShellRegistryAdapter → CompositeSkillCatalog → ResolveSkills → PolicyResolver)", () => {
  const logger: LoggerPort = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };

  /**
   * Ejecuta la cadena real para una sola fila de la matriz DMI y devuelve la
   * resolución de la skill descubierta por el registro. Todo el estado
   * (directorio de skills, directorio de configuración y PI_CODING_AGENT_DIR)
   * es temporal y se limpia en `finally`.
   */
  async function resolveDmiSkill(params: {
    readonly name: string;
    /**
     * Frontmatter del SKILL.md (sin las marcas `---`). `undefined` = no se
     * crea el archivo (DMI-13: error de lectura).
     */
    readonly frontmatter: string | undefined;
    /** Si es true, el SKILL.md se deja sin permiso de lectura (read error). */
    readonly unreadable: boolean;
    readonly defaultPolicy: ActivationPolicy;
    /** Configuración individual por skill (solo DMI-09 y DMI-10). */
    readonly skills: Record<string, SkillConfig>;
  }): Promise<ResolvedSkill | undefined> {
    const skillDir = await mkdtemp(join(tmpdir(), "skill-autoloader-dmi-"));
    const configDir = await mkdtemp(
      join(tmpdir(), "skill-autoloader-dmi-config-"),
    );
    const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = configDir;
    try {
      await mkdir(join(skillDir, ".atl"), { recursive: true });
      await mkdir(join(skillDir, "skills"), { recursive: true });
      const skillMdPath = join(skillDir, "skills", params.name, "SKILL.md");
      await writeFile(
        join(skillDir, ".atl", "skill-registry.md"),
        `| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n| \`${params.name}\` | ${params.name} | user | ${skillMdPath} |\n`,
        "utf8",
      );
      if (params.frontmatter !== undefined) {
        await mkdir(join(skillDir, "skills", params.name), { recursive: true });
        await writeFile(
          skillMdPath,
          `---\n${params.frontmatter}\n---\n# ${params.name}\n`,
          "utf8",
        );
        if (params.unreadable) {
          // stat() tiene éxito (el archivo existe) pero read() falla:
          // readDisableModelInvocation cae en el catch de "file read error".
          await chmod(skillMdPath, 0o000);
        }
      }
      const configRepository = new FilesystemConfigRepository();
      await configRepository.update(() => ({
        config: {
          ...initialAutoLoaderConfig(),
          defaultPolicy: params.defaultPolicy,
          skills: params.skills,
        },
        result: undefined,
      }));
      const catalog = new CompositeSkillCatalog(
        new PiSkillInventoryAdapter(logger),
        GentleShellRegistryAdapter.create(logger, skillDir),
        logger,
        realpathSync,
      );
      const useCase = new ResolveSkills(catalog, configRepository, logger);
      const resolved = await useCase.execute(
        DEFAULT_ACTIVATION_POLICY,
        skillDir,
        [], // piSkills pasado por invocación al catálogo compuesto
        () => true, // proyecto confiado: las skills bajo la raíz del proyecto entran
      );
      return resolved.find((r) => r.skill.name === params.name);
    } finally {
      await rm(skillDir, { recursive: true, force: true });
      await rm(configDir, { recursive: true, force: true }).catch(() => {});
      if (previousAgentDir === undefined) {
        delete process.env.PI_CODING_AGENT_DIR;
      } else {
        process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      }
    }
  }

  function configuredPolicy(
    name: string,
    policy: ActivationPolicy,
  ): Record<string, SkillConfig> {
    return {
      [`${name}:user:gentle-shell`]: {
        identity: `${name}:user:gentle-shell`,
        policy,
      },
    };
  }

  async function expectDmiRow(params: {
    readonly id: string;
    readonly name: string;
    readonly frontmatter: string | undefined;
    readonly unreadable: boolean;
    readonly defaultPolicy: ActivationPolicy;
    readonly skills: Record<string, SkillConfig>;
    readonly expectedPolicy: ActivationPolicy;
    readonly expectedReasonContains: string;
    readonly expectedSource?: "configured" | "default";
  }): Promise<void> {
    const resolved = await resolveDmiSkill({
      name: params.name,
      frontmatter: params.frontmatter,
      unreadable: params.unreadable,
      defaultPolicy: params.defaultPolicy,
      skills: params.skills,
    });
    if (!resolved) {
      throw new Error(
        `${params.id}: la skill "${params.name}" no fue resuelta por la cadena`,
      );
    }
    expect(resolved.policy).toBe(params.expectedPolicy);
    expect(resolved.reason).toContain(params.expectedReasonContains);
    if (params.expectedSource !== undefined) {
      expect(resolved.policySource).toBe(params.expectedSource);
    }
  }

  it("DMI-01: `true` + defaultPolicy optional → optional (Opción A; `optional` no es automática)", async () => {
    await expectDmiRow({
      id: "DMI-01",
      name: "dmi-01",
      frontmatter: "disable-model-invocation: true",
      unreadable: false,
      defaultPolicy: "optional",
      skills: {},
      expectedPolicy: "optional",
      expectedReasonContains: 'falling back to default policy "optional"',
      expectedSource: "default",
    });
  });

  it("DMI-02: `false` + defaultPolicy always → always", async () => {
    await expectDmiRow({
      id: "DMI-02",
      name: "dmi-02",
      frontmatter: "disable-model-invocation: false",
      unreadable: false,
      defaultPolicy: "always",
      skills: {},
      expectedPolicy: "always",
      expectedReasonContains: 'falling back to default policy "always"',
      expectedSource: "default",
    });
  });

  it("DMI-03: propiedad ausente + defaultPolicy always → always", async () => {
    await expectDmiRow({
      id: "DMI-03",
      name: "dmi-03",
      frontmatter: "name: dmi-03",
      unreadable: false,
      defaultPolicy: "always",
      skills: {},
      expectedPolicy: "always",
      expectedReasonContains: 'falling back to default policy "always"',
      expectedSource: "default",
    });
  });

  it("DMI-04: duplicado true→false + defaultPolicy always → disabled (fail-closed)", async () => {
    await expectDmiRow({
      id: "DMI-04",
      name: "dmi-04",
      frontmatter:
        "disable-model-invocation: true\ndisable-model-invocation: false",
      unreadable: false,
      defaultPolicy: "always",
      skills: {},
      expectedPolicy: "disabled",
      expectedReasonContains: "suppressed by disable-model-invocation",
      expectedSource: "default",
    });
  });

  it("DMI-05: duplicado false→true + defaultPolicy always → disabled (fail-closed)", async () => {
    await expectDmiRow({
      id: "DMI-05",
      name: "dmi-05",
      frontmatter:
        "disable-model-invocation: false\ndisable-model-invocation: true",
      unreadable: false,
      defaultPolicy: "always",
      skills: {},
      expectedPolicy: "disabled",
      expectedReasonContains: "suppressed by disable-model-invocation",
      expectedSource: "default",
    });
  });

  it("DMI-06: inválido (duplicado múltiple) + defaultPolicy always → disabled", async () => {
    await expectDmiRow({
      id: "DMI-06",
      name: "dmi-06",
      frontmatter:
        "disable-model-invocation: true\ndisable-model-invocation: true\ndisable-model-invocation: false",
      unreadable: false,
      defaultPolicy: "always",
      skills: {},
      expectedPolicy: "disabled",
      expectedReasonContains: "suppressed by disable-model-invocation",
      expectedSource: "default",
    });
  });

  it("DMI-07: inválido (duplicado) + defaultPolicy match → disabled", async () => {
    await expectDmiRow({
      id: "DMI-07",
      name: "dmi-07",
      frontmatter:
        "disable-model-invocation: true\ndisable-model-invocation: false",
      unreadable: false,
      defaultPolicy: "match",
      skills: {},
      expectedPolicy: "disabled",
      expectedReasonContains: "suppressed by disable-model-invocation",
      expectedSource: "default",
    });
  });

  it("DMI-08: inválido + defaultPolicy optional → optional (coherente con DMI-01)", async () => {
    await expectDmiRow({
      id: "DMI-08",
      name: "dmi-08",
      frontmatter: "disable-model-invocation: null",
      unreadable: false,
      defaultPolicy: "optional",
      skills: {},
      expectedPolicy: "optional",
      expectedReasonContains: 'falling back to default policy "optional"',
      expectedSource: "default",
    });
  });

  it("DMI-09: inválido + política individual configurada always → always (flagged, respeta explícita)", async () => {
    await expectDmiRow({
      id: "DMI-09",
      name: "dmi-09",
      frontmatter: "disable-model-invocation: 1",
      unreadable: false,
      defaultPolicy: "match",
      skills: configuredPolicy("dmi-09", "always"),
      expectedPolicy: "always",
      expectedReasonContains: 'configured policy "always" wins',
      expectedSource: "configured",
    });
  });

  it("DMI-10: inválido + política individual configurada match → match (flagged, respeta explícita)", async () => {
    await expectDmiRow({
      id: "DMI-10",
      name: "dmi-10",
      frontmatter: "disable-model-invocation: 1",
      unreadable: false,
      defaultPolicy: "always",
      skills: configuredPolicy("dmi-10", "match"),
      expectedPolicy: "match",
      expectedReasonContains: 'configured policy "match" wins',
      expectedSource: "configured",
    });
  });

  it('DMI-11: valor entrecomillado `"true"` + defaultPolicy always → disabled', async () => {
    await expectDmiRow({
      id: "DMI-11",
      name: "dmi-11",
      frontmatter: 'disable-model-invocation: "true"',
      unreadable: false,
      defaultPolicy: "always",
      skills: {},
      expectedPolicy: "disabled",
      expectedReasonContains: "suppressed by disable-model-invocation",
      expectedSource: "default",
    });
  });

  it("DMI-12: valor no booleano `1` + defaultPolicy match → disabled", async () => {
    await expectDmiRow({
      id: "DMI-12",
      name: "dmi-12",
      frontmatter: "disable-model-invocation: 1",
      unreadable: false,
      defaultPolicy: "match",
      skills: {},
      expectedPolicy: "disabled",
      expectedReasonContains: "suppressed by disable-model-invocation",
      expectedSource: "default",
    });
  });

  it("DMI-13: error de lectura (SKILL.md sin permiso de lectura) + defaultPolicy always → disabled", async () => {
    await expectDmiRow({
      id: "DMI-13",
      name: "dmi-13",
      frontmatter: "disable-model-invocation: true",
      unreadable: true,
      defaultPolicy: "always",
      skills: {},
      expectedPolicy: "disabled",
      expectedReasonContains: "suppressed by disable-model-invocation",
      expectedSource: "default",
    });
  });
});
