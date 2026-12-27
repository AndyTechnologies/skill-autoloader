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
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F02: false -> disabled (does NOT block auto-invocation)", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-false")]));
      await setupWithSkill(
        iso,
        "skill-false",
        "---\ndisable-model-invocation: false\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0].disableModelInvocation).toBe(false);
    });

    it("F03: property absent -> absent (default policy applies)", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-absent")]));
      await setupWithSkill(iso, "skill-absent", "---\nname: test\n---\n");
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0].disableModelInvocation).toBe(false);
    });

    it("F04: file without frontmatter -> absent", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-nofm")]));
      await setupWithSkill(iso, "skill-nofm", "", "# just content");
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills).toHaveLength(1);
      expect(skills[0].disableModelInvocation).toBe(false);
    });

    it("F05: LF delimiters parsed correctly", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-lf")]));
      await setupWithSkill(
        iso,
        "skill-lf",
        "---\ndisable-model-invocation: true\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F06: CRLF delimiters -> same result as LF", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-crlf")]));
      await setupWithSkill(
        iso,
        "skill-crlf",
        "---\r\ndisable-model-invocation: true\r\n---\r\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F07: BOM + valid frontmatter -> correct result", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-bom")]));
      const skillContent =
        "\ufeff---\ndisable-model-invocation: false\n---\n# skill";
      await setupWithSkill(iso, "skill-bom", skillContent);
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(false);
    });

    it("F09: no closing delimiter -> invalid (blocks auto-invocation)", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-unclosed")]));
      await setupWithSkill(
        iso,
        "skill-unclosed",
        "---\ndisable-model-invocation: true\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F10: empty value -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-empty")]));
      await setupWithSkill(
        iso,
        "skill-empty",
        "---\ndisable-model-invocation:\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F11: value 1 -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-val1")]));
      await setupWithSkill(
        iso,
        "skill-val1",
        "---\ndisable-model-invocation: 1\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F12: value 0 -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-val0")]));
      await setupWithSkill(
        iso,
        "skill-val0",
        "---\ndisable-model-invocation: 0\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F13: value null -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-null")]));
      await setupWithSkill(
        iso,
        "skill-null",
        "---\ndisable-model-invocation: null\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F14: value 42 -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-val42")]));
      await setupWithSkill(
        iso,
        "skill-val42",
        "---\ndisable-model-invocation: 42\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it('F15: quoted "true" -> invalid', async () => {
      const iso = await setupIso(makeTable([registryRow("skill-quoted")]));
      await setupWithSkill(
        iso,
        "skill-quoted",
        '---\ndisable-model-invocation: "true"\n---\n',
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F17: duplicate key -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-dup")]));
      await setupWithSkill(
        iso,
        "skill-dup",
        "---\ndisable-model-invocation: true\ndisable-model-invocation: false\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F19: full-line comment -> parsed correctly", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-comment")]));
      await setupWithSkill(
        iso,
        "skill-comment",
        "---\n# this is a comment\ndisable-model-invocation: true\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F20: inline comment after boolean -> parsed correctly", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-inline")]));
      await setupWithSkill(
        iso,
        "skill-inline",
        "---\ndisable-model-invocation: true # this is enabled\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F21: # inside quoted value -> not treated as comment", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-hash")]));
      await setupWithSkill(
        iso,
        "skill-hash",
        '---\ndisable-model-invocation: "true # not a comment"\n---\n',
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });

    it("F22: other key with true -> does not affect disable-model-invocation", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-other")]));
      await setupWithSkill(
        iso,
        "skill-other",
        "---\nother-key: true\ndisable-model-invocation: false\n---\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(false);
    });

    it("F23: key outside frontmatter -> not interpreted", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-outside")]));
      await setupWithSkill(
        iso,
        "skill-outside",
        "---\nname: test\n---\ndisable-model-invocation: true\n",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(false);
    });

    it("F28: general parsing error -> invalid", async () => {
      const iso = await setupIso(makeTable([registryRow("skill-err")]));
      await setupWithSkill(
        iso,
        "skill-err",
        "---\ndisable-model-invocation: true",
      );
      const adapter = new GentleShellRegistryAdapter(logger, iso);
      const skills = await adapter.discover();
      expect(skills[0].disableModelInvocation).toBe(true);
    });
  });

  describe("P2.6 — skill discovery in all supported roots", () => {
    it("P2.6-01: userSkillDirs() includes all expected roots", () => {
      const home = homedir();
      const dirs = userSkillDirs({});
      // Core roots must be present
      expect(dirs).toContain(join(home, ".gemini", "skills"));
      expect(dirs).toContain(join(home, ".gemini", "config", "skills"));
      expect(dirs).toContain(join(home, ".gemini", "antigravity", "skills"));
      expect(dirs).toContain(
        join(home, ".gemini", "antigravity-desktop", "skills"),
      );
      expect(dirs).toContain(
        join(home, ".gemini", "antigravity-cli", "skills"),
      );
      expect(dirs).toContain(join(home, ".codex", "skills"));
      // No duplicates
      expect(dirs).toHaveLength(new Set(dirs).size);
    });

    it("P2.6-02: CODEX_HOME env var is added to userSkillDirs()", () => {
      const originalCodexHome = process.env.CODEX_HOME;
      const codexHomeDir = join(tmpdir(), "codex-test-home");
      process.env.CODEX_HOME = codexHomeDir;

      try {
        const dirs = userSkillDirs({ codexHome: codexHomeDir });
        expect(dirs).toContain(join(codexHomeDir, "skills"));
      } finally {
        process.env.CODEX_HOME = originalCodexHome;
      }
    });

    it("P2.6-03: skills discovered in project roots are included", async () => {
      const iso2 = await setupIso(
        `| Skill | Trigger / description | Scope | Path |
| --- | --- | --- | --- |
| \`project-skill\` | project skill | user | {{ROOT}}/skills/project-skill/SKILL.md |
`,
      );
      await writeSkillFile(iso2, "project-skill", "# project skill");

      const adapter = new GentleShellRegistryAdapter(logger, iso2);
      const skills = await adapter.discover();
      expect(skills.map((s) => s.name)).toContain("project-skill");

      await rm(iso2, { recursive: true, force: true });
    });

    it("P2.6-04: skills discovered in all user roots via real filesystem discovery (temp home)", async () => {
      // Use a temp home directory instead of the real user HOME — never touches
      // the user's actual .gemini/skills or .claude/skills.
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const userRoots = [
        join(tempHome, ".gemini", "skills"),
        join(tempHome, ".claude", "skills"),
      ];
      const skillDirs = [
        join(userRoots[0], "gemini-skill"),
        join(userRoots[1], "claude-skill"),
      ];

      try {
        // Create user roots and SKILL.md files under temp home
        for (const skillDir of skillDirs) {
          await mkdir(skillDir, { recursive: true });
        }
        await writeFile(
          join(skillDirs[0], "SKILL.md"),
          "# gemini skill",
          "utf8",
        );
        await writeFile(
          join(skillDirs[1], "SKILL.md"),
          "# claude skill",
          "utf8",
        );

        // Build a registry that references absolute paths under temp home
        const registryRows = [
          "| `gemini-skill` | gemini skill | user | " +
            join(skillDirs[0], "SKILL.md") +
            " |",
          "| `claude-skill` | claude skill | user | " +
            join(skillDirs[1], "SKILL.md") +
            " |",
        ].join("\n");

        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            registryRows +
            "\n",
          "utf8",
        );

        const adapter = new GentleShellRegistryAdapter(logger, iso, () => true);
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        expect(skills.map((s) => s.name).sort()).toEqual([
          "claude-skill",
          "gemini-skill",
        ]);

        await rm(iso, { recursive: true, force: true });
      } finally {
        // Clean up temp home only — never touches real user HOME
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-05: antigravity-cli skills root is discovered", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const skillDir = join(
        tempHome,
        ".gemini",
        "antigravity-cli",
        "skills",
        "cli-skill",
      );
      try {
        await mkdir(skillDir, { recursive: true });
        await writeFile(join(skillDir, "SKILL.md"), "# cli skill", "utf8");

        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`cli-skill\` | cli skill | user | ${join(skillDir, "SKILL.md")} |\n`,
          "utf8",
        );

        const adapter = new GentleShellRegistryAdapter(logger, iso, () => true);
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        expect(skills.map((s) => s.name)).toContain("cli-skill");

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-06: .codex/skills fallback when CODEX_HOME is not defined", () => {
      const originalCodexHome = process.env.CODEX_HOME;
      delete process.env.CODEX_HOME;
      try {
        const dirs = userSkillDirs({});
        expect(dirs).toContain(join(homedir(), ".codex", "skills"));
      } finally {
        process.env.CODEX_HOME = originalCodexHome;
      }
    });

    it("P26-07: CODEX_HOME/skills is used when CODEX_HOME is defined", () => {
      const originalCodexHome = process.env.CODEX_HOME;
      const codexHomeDir = join(tmpdir(), "codex-test-home");
      process.env.CODEX_HOME = codexHomeDir;
      try {
        const dirs = userSkillDirs({ codexHome: codexHomeDir });
        expect(dirs).toContain(join(codexHomeDir, "skills"));
        expect(dirs).not.toContain(join(homedir(), ".codex", "skills"));
      } finally {
        process.env.CODEX_HOME = originalCodexHome;
      }
    });

    it("P26-08: non-existent user root does not fail discovery", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      try {
        // tempHome has no skill roots — discovery must not throw
        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n",
          "utf8",
        );

        const adapter = new GentleShellRegistryAdapter(logger, iso, () => true);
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

    it("P26-09: empty user root returns empty skill list", async () => {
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

        const adapter = new GentleShellRegistryAdapter(logger, iso, () => true);
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          tempHome,
        );
        expect(skills).toEqual([]);

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-10: duplicate skill across roots is deduplicated", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const skillDir = join(tempHome, ".gemini", "skills", "dup-skill");
      try {
        await mkdir(skillDir, { recursive: true });
        await writeFile(join(skillDir, "SKILL.md"), "# dup skill", "utf8");

        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        // Same skill referenced twice (two different paths to same file via registry)
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`dup-skill\` | dup skill | user | ${join(skillDir, "SKILL.md")} |\n` +
            `| \`dup-skill\` | dup skill | user | ${join(skillDir, "SKILL.md")} |\n`,
          "utf8",
        );

        const adapter = new GentleShellRegistryAdapter(logger, iso, () => true);
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        const names = skills.map((s) => s.name);
        expect(names.filter((n) => n === "dup-skill")).toHaveLength(1);

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });

    it("P26-11: symlink target outside allowed roots is rejected", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const outsideDir = join(tmpdir(), "outside-skill");
      const skillDir = join(tempHome, ".gemini", "skills", "link-skill");
      try {
        // Create a real skill dir outside allowed roots
        await mkdir(outsideDir, { recursive: true });
        await writeFile(
          join(outsideDir, "SKILL.md"),
          "# outside skill",
          "utf8",
        );

        // Create a symlink inside an allowed root pointing outside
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

        const adapter = new GentleShellRegistryAdapter(logger, iso, () => true);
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

    it("P26-12: multiple user roots with different scopes", async () => {
      const tempHome = await mkdtemp(join(tmpdir(), "skill-autoloader-home-"));
      const projectDir = join(tempHome, ".gemini", "skills", "proj-skill");
      const userDir = join(tempHome, ".claude", "skills", "user-skill");
      try {
        await mkdir(projectDir, { recursive: true });
        await writeFile(
          join(projectDir, "SKILL.md"),
          "# project skill",
          "utf8",
        );
        await mkdir(userDir, { recursive: true });
        await writeFile(join(userDir, "SKILL.md"), "# user skill", "utf8");

        const iso = await mkdtemp(join(tmpdir(), "skill-autoloader-registry-"));
        await mkdir(join(iso, ".atl"), { recursive: true });
        await writeFile(
          join(iso, ".atl", "skill-registry.md"),
          "| Skill | Trigger / description | Scope | Path |\n| --- | --- | --- | --- |\n" +
            `| \`proj-skill\` | project skill | project | ${join(projectDir, "SKILL.md")} |\n` +
            `| \`user-skill\` | user skill | user | ${join(userDir, "SKILL.md")} |\n`,
          "utf8",
        );

        const adapter = new GentleShellRegistryAdapter(logger, iso, () => true);
        const skills = await adapter.discover(
          undefined,
          undefined,
          () => true,
          { home: tempHome },
        );
        const names = skills.map((s) => s.name).sort();
        expect(names).toEqual(["proj-skill", "user-skill"]);

        await rm(iso, { recursive: true, force: true });
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {});
      }
    });
  });
});

/* eslint-enable */
