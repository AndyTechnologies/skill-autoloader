import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import {
  mkdir,
  mkdtemp,
  writeFile,
  rm,
  symlink,
  stat,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { GentleShellRegistryAdapter } from "../../../src/adapters/outbound/gentle-shell/registry.adapter.ts";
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

      const adapter = new GentleShellRegistryAdapter(logger, () => false, iso);
      const skills = await adapter.discover();
      expect(skills.map((s) => s.name).sort()).toEqual([
        "architecture-review",
        "manual-only",
        "rust-development",
      ]);

      for (const skill of skills) {
        expect(skill.origin).toBe("gentle-shell");
        expect(skill.identity.source).toBe("gentle-shell");
        expect(skill.identity.scope).toBe("user");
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
      const adapter = new GentleShellRegistryAdapter(logger, () => false, iso);
      expect(await adapter.discover()).toEqual([]);
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });

  it("respects project trust for project-scoped skills", async () => {
    const iso = await setupIso(REGISTRY_TABLE);
    try {
      await writeSkillFile(iso, "project-scoped", "# project");

      const untrusted = new GentleShellRegistryAdapter(
        logger,
        () => false,
        iso,
      );
      expect((await untrusted.discover()).map((s) => s.name)).not.toContain(
        "project-scoped",
      );

      const trusted = new GentleShellRegistryAdapter(logger, () => true, iso);
      expect((await trusted.discover()).map((s) => s.name)).toContain(
        "project-scoped",
      );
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
      const adapter = new GentleShellRegistryAdapter(logger, () => false, iso);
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
    await writeSkillFile(iso, "rust-development", "# rust");
    await writeSkillFile(iso, "architecture-review", "# arch");
    await writeSkillFile(iso, "manual-only", "# manual");
    const secret = join(tmpdir(), "skill-autoloader-secret-target");
    await writeFile(secret, "# secret", "utf8");
    await mkdir(join(iso, "skills", "evil-link"), { recursive: true });
    await symlink(secret, join(iso, "skills", "evil-link", "SKILL.md"));
    try {
      const adapter = new GentleShellRegistryAdapter(logger, () => false, iso);
      const skills = await adapter.discover();
      expect(skills.map((s) => s.name)).not.toContain("evil-link");
      expect(skills.map((s) => s.name).sort()).toEqual([
        "architecture-review",
        "manual-only",
        "rust-development",
      ]);
    } finally {
      await rm(iso, { recursive: true, force: true });
      await rm(secret, { force: true }).catch(() => {});
    }
  });

  it("skips non-absolute, non-file and out-of-root entries", async () => {
    const iso = await setupIso(REGISTRY_TABLE);
    try {
      await writeSkillFile(iso, "rust-development", "# rust");
      const adapter = new GentleShellRegistryAdapter(logger, () => false, iso);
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
      const adapter = new GentleShellRegistryAdapter(logger, () => false, iso);
      await adapter.discover();
      const after = await readFile(registryPath);
      expect(after).toEqual(before);
    } finally {
      await rm(iso, { recursive: true, force: true });
    }
  });
});
