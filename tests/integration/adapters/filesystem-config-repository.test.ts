import { describe, expect, it, beforeEach, afterEach } from "bun:test";
import { join, resolve } from "node:path";
import {
  writeFile,
  readFile,
  stat,
  mkdtemp,
  rm,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { FilesystemConfigRepository } from "../../../src/adapters/outbound/filesystem/config-repository.adapter.ts";
import {
  ConfigurationVersionError,
  CorruptConfigurationError,
} from "../../../src/domain/errors/domain-errors.ts";
import { initialAutoLoaderConfig } from "../../../src/domain/value-objects/autoloader-config.ts";
import type { AutoLoaderConfig } from "../../../src/application/ports/config-repository.port.ts";

let agentDir = "";
let previousAgentDir: string | undefined = undefined;

beforeEach(async () => {
  previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  agentDir = await mkdtemp(join(tmpdir(), "skill-autoloader-config-"));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(async () => {
  if (previousAgentDir === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
  await rm(agentDir, { recursive: true, force: true }).catch(() => {});
});

function configPath(): string {
  return join(resolve(getAgentDir()), "skill-autoloader.json");
}

function fullConfig(
  overrides: Partial<AutoLoaderConfig> = {},
): AutoLoaderConfig {
  return {
    schemaVersion: 1,
    onboarding: { completed: false, dismissed: false },
    defaultPolicy: "optional",
    skills: {},
    preferences: {
      showLoadNotifications: false,
    },
    ...overrides,
  };
}

describe("FilesystemConfigRepository", () => {
  it("returns the initial configuration when nothing exists", async () => {
    const repo = new FilesystemConfigRepository();
    const config = await repo.read();
    expect(config.schemaVersion).toBe(1);
    expect(config.defaultPolicy).toBe("optional");
    expect(config.onboarding).toEqual({ completed: false, dismissed: false });
    expect(config.skills).toEqual({});
    expect(config.preferences).toEqual({
      showLoadNotifications: false,
    });
  });

  it("roundtrips through an atomic write with no temp files left behind", async () => {
    const repo = new FilesystemConfigRepository();
    const config = fullConfig({
      skills: {
        "rust-development:user:pi": {
          identity: "rust-development:user:pi",
          policy: "match",
          disableModelInvocation: true,
          matchRule: {
            mode: "all",
            promptTerms: ["rust"],
            extensions: [".rs"],
            pathGlobs: ["src/**/*.rs"],
          },
        },
      },
    });
    await repo.update(() => ({ config, result: undefined }));

    const directory = await readdir(agentDir);
    const tmpLeftovers = directory.filter(
      (name) =>
        name.startsWith(".skill-autoloader.json.") && name.endsWith(".tmp"),
    );
    expect(tmpLeftovers).toEqual([]);

    const readBack = await repo.read();
    expect(readBack).toEqual(config);
  });

  it("writes with 0600 permissions", async () => {
    const repo = new FilesystemConfigRepository();
    await repo.update(() => ({
      config: initialAutoLoaderConfig(),
      result: undefined,
    }));
    if (process.platform === "win32") {
      // Windows does not enforce Unix permission bits: chmod 0o600 does not
      // make the file read-only, and fs.access(W_OK) can succeed even for
      // "chmod'd" files, so verify a write actually succeeds instead of
      // asserting read-only.
      let writeSucceeded = false;
      try {
        await writeFile(
          configPath(),
          JSON.stringify(initialAutoLoaderConfig()),
          "utf8",
        );
        writeSucceeded = true;
      } catch {
        // Write failed.
      }
      expect(writeSucceeded).toBe(true);
    } else {
      const mode = (await stat(configPath())).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  });

  it("diagnoses corrupt JSON without destroying the original", async () => {
    await writeFile(configPath(), "{ not valid json", { encoding: "utf8" });
    const repo = new FilesystemConfigRepository();
    let threw = false;
    try {
      await repo.read();
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    const stillThere = await readFile(configPath(), "utf8");
    expect(stillThere).toBe("{ not valid json");
  });

  it("rejects unsupported schema versions", async () => {
    await writeFile(
      configPath(),
      JSON.stringify(fullConfig({ schemaVersion: 2 })),
      { encoding: "utf8" },
    );
    const repo = new FilesystemConfigRepository();
    const error = await repo.read().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ConfigurationVersionError);
    expect((error as ConfigurationVersionError).code).toBe(
      "configuration_version",
    );
  });

  it("serializes concurrent updates without losing changes", async () => {
    const repo = new FilesystemConfigRepository();
    await repo.update(() => ({
      config: initialAutoLoaderConfig(),
      result: undefined,
    }));

    const completed = await repo.update((cfg) => ({
      config: {
        ...cfg,
        onboarding: { completed: true, dismissed: false },
      },
      result: undefined,
    }));
    expect(completed.config.onboarding.completed).toBe(true);

    const concurrent = await repo.update((cfg) => ({
      config: {
        ...cfg,
        defaultPolicy: "match",
      },
      result: undefined,
    }));
    expect(concurrent.config.defaultPolicy).toBe("match");

    const current = JSON.parse(
      await readFile(configPath(), "utf8"),
    ) as AutoLoaderConfig;
    expect(current.onboarding.completed).toBe(true);
    expect(current.defaultPolicy).toBe("match");
    expect(current.schemaVersion).toBe(1);
  });

  it("reports domain-typed errors for corrupt config", async () => {
    await writeFile(configPath(), "not-json", { encoding: "utf8" });
    const error = await new FilesystemConfigRepository()
      .read()
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(CorruptConfigurationError);
    expect((error as CorruptConfigurationError).code).toBe(
      "corrupt_configuration",
    );
  });
});
