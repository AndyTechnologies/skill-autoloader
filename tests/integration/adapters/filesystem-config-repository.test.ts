/* eslint-disable */
// Mocks with intentional `any` to simulate port adapters without typing every field.

import { describe, expect, it, beforeEach, afterEach } from "bun:test";
import { join, resolve } from "node:path";
import {
  writeFile,
  readFile,
  access,
  stat,
  mkdir,
  mkdtemp,
  rm,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { FilesystemConfigRepository } from "../../../src/adapters/outbound/filesystem/config-repository.adapter.ts";
import {
  ConcurrentConfigurationError,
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
    await repo.write(config, null);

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
    await repo.write(initialAutoLoaderConfig(), null);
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
    await expect(repo.read()).rejects.toMatchObject({
      code: "corrupt_configuration",
    });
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
    const error = await repo.read().catch((err) => err);
    expect(error).toBeInstanceOf(ConfigurationVersionError);
    expect((error as { code?: string }).code).toBe("configuration_version");
  });

  it("aborts on concurrent writes and leaves the file untouched", async () => {
    const repo = new FilesystemConfigRepository();
    await repo.write(initialAutoLoaderConfig(), null); // valid file + pins lastRaw
    await repo.read(); // pins lastRaw again

    await writeFile(
      configPath(),
      JSON.stringify(
        fullConfig({ onboarding: { completed: true, dismissed: false } }),
      ),
      { encoding: "utf8" },
    );

    await expect(
      repo.write(initialAutoLoaderConfig(), null),
    ).rejects.toMatchObject({
      code: "concurrent_configuration",
    });

    const current = JSON.parse(await readFile(configPath(), "utf8"));
    expect(current.onboarding.completed).toBe(true);
    expect(current.schemaVersion).toBe(1);
  });

  it("reports domain-typed errors for corrupt config", async () => {
    await writeFile(configPath(), "not-json", { encoding: "utf8" });
    const error = await new FilesystemConfigRepository()
      .read()
      .catch((err) => err);
    expect(error).toBeInstanceOf(CorruptConfigurationError);
    expect((error as { code?: string }).code).toBe("corrupt_configuration");
  });
});

/** Simple logger implementing LoggerPort for testing. */
class TestLogger implements LoggerPort {
  debug(_message: string, _args: unknown[]): void {}
  info(_message: string, _args: unknown[]): void {}
  warn(_message: string, _args: unknown[]): void {}
  error(_message: string, _args: unknown[]): void {}
}

import { InitializeConfiguration } from "../../../src/application/use-cases/initialize-configuration.ts";
import type { LoggerPort } from "../../../src/application/ports/logger.port.ts";

describe("InitializeConfiguration", () => {
  beforeEach(async () => {
    previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    agentDir = await mkdtemp(join(tmpdir(), "skill-autoloader-init-"));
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

  it("persists default config on first run (ENOENT)", async () => {
    const repo = new FilesystemConfigRepository();
    const logger = new TestLogger();
    const useCase = new InitializeConfiguration(repo, logger);

    // No config file exists yet - execute should create and persist it
    await useCase.execute();

    // The config file should now exist on disk
    const configPath = join(resolve(getAgentDir()), "skill-autoloader.json");
    const exists = await access(configPath)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(true);

    // The persisted config should be readable and valid
    const readBack = await repo.read();
    expect(readBack.schemaVersion).toBe(1);
    expect(readBack.defaultPolicy).toBe("optional");
    expect(readBack.onboarding).toEqual({ completed: false, dismissed: false });
  });

  it("does NOT overwrite an existing config", async () => {
    const repo = new FilesystemConfigRepository();
    const logger = new TestLogger();
    const useCase = new InitializeConfiguration(repo, logger);

    // First run: persists default config
    await useCase.execute();

    // Second run: should not overwrite
    await useCase.execute();

    // Config should still have the same values
    const readBack = await repo.read();
    expect(readBack.schemaVersion).toBe(1);
    expect(readBack.onboarding.completed).toBe(false); // unchanged
  });

  it("handles corrupt config fail-safe", async () => {
    const repo = new FilesystemConfigRepository();
    const logger = new TestLogger();
    const useCase = new InitializeConfiguration(repo, logger);

    // Write corrupt config first
    await writeFile(
      join(resolve(getAgentDir()), "skill-autoloader.json"),
      "not-json",
      { encoding: "utf8" },
    );

    // execute should log error and not crash, not write anything
    await useCase.execute();

    // Config file should still be corrupt, not overwritten
    const content = await readFile(
      join(resolve(getAgentDir()), "skill-autoloader.json"),
      "utf8",
    );
    expect(content).toBe("not-json");
  });
});

describe("FilesystemConfigRepository - Concurrency (P1.6)", () => {
  beforeEach(async () => {
    previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    agentDir = await mkdtemp(join(tmpdir(), "skill-autoloader-conc-"));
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

  it("cross-instance conflict detection: second write detects on-disk change", async () => {
    const repo1 = new FilesystemConfigRepository();
    const repo2 = new FilesystemConfigRepository();

    // Both instances read the same initial state (file doesn't exist)
    const config1 = await repo1.read();
    const config2 = await repo2.read();

    // Instance 1 writes first
    await repo1.write(config1, null);

    // Instance 2's write should fail because the file changed since its read
    await expect(repo2.write(config2, null)).rejects.toMatchObject({
      code: "concurrent_configuration",
    });
  });

  it("reset() concurrent with write() must not resurrect deleted config", async () => {
    const repo1 = new FilesystemConfigRepository();
    const repo2 = new FilesystemConfigRepository();

    // Instance 1 writes config
    await repo1.write(initialAutoLoaderConfig(), null);

    // Instance 2 reads the config
    const readConfig = await repo2.read();

    // Instance 1 calls reset() to delete the config
    await repo1.reset();

    // Instance 2's write based on stale state should fail, not resurrect the config
    await expect(repo2.write(readConfig)).rejects.toMatchObject({
      code: "concurrent_configuration",
    });

    // The file should still be gone (not resurrected)
    const configPath = join(resolve(getAgentDir()), "skill-autoloader.json");
    const exists = await access(configPath)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(false);
  });

  it("external writer modification between read and write → detected as conflict", async () => {
    const repo = new FilesystemConfigRepository();

    // Write initial config
    await repo.write(initialAutoLoaderConfig(), null);

    // Read the config (pins lastRaw)
    const readConfig = await repo.read();
    const rawContent = await readFile(configPath(), "utf8");

    // Modify the file externally (simulate another process)
    await writeFile(
      configPath(),
      JSON.stringify({
        ...readConfig,
        onboarding: { completed: true, dismissed: false },
      }),
      { encoding: "utf8" },
    );

    // Write based on stale state should fail
    await expect(repo.write(readConfig, rawContent)).rejects.toMatchObject({
      code: "concurrent_configuration",
    });
  });
});

/** Helper: deferred promise for deterministic concurrency barriers. */
function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("FilesystemConfigRepository - Real Concurrency (ODD-03)", () => {
  beforeEach(async () => {
    previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    agentDir = await mkdtemp(join(tmpdir(), "skill-autoloader-real-conc-"));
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

  /**
   * Case A: Two instances, same file - read same snapshot, write concurrently.
   * Exactly one should succeed; the other must detect the conflict.
   * No silent overwrite or data corruption.
   */
  it("Case A: two instances, same file - concurrent writes, exactly one succeeds", async () => {
    const repo1 = new FilesystemConfigRepository();
    const repo2 = new FilesystemConfigRepository();

    // Both read the same initial state
    const config1 = await repo1.read();
    const config2 = await repo2.read();

    // Barrier for truly concurrent writes
    const barrier = deferred();
    const p1 = (async () => {
      await barrier.promise;
      return repo1.write({ ...config1, defaultPolicy: "always" }, null);
    })();
    const p2 = (async () => {
      await barrier.promise;
      return repo2.write({ ...config2, defaultPolicy: "match" }, null);
    })();
    barrier.resolve();

    const results = await Promise.allSettled([p1, p2]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    // Exactly one should succeed, the other must fail with conflict
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "concurrent_configuration",
    });

    // The file should contain the winning write's content (not a corrupted mix)
    const finalConfig = await repo1.read();
    expect(finalConfig.defaultPolicy).toMatch(/^(always|match)$/);
  });

  /**
   * Case B: Same instance, same snapshot - two writes based on the same read.
   * One should succeed, the other should detect the conflict.
   */
  it("Case B: same instance, same snapshot - no silent overwrite", async () => {
    const repo = new FilesystemConfigRepository();
    await repo.write(initialAutoLoaderConfig(), null);

    // Read the same snapshot (content + raw file contents)
    const snapshot = await repo.read();
    const rawContent = await readFile(configPath(), "utf8");

    // Barrier for truly concurrent writes
    const barrier = deferred();
    const p1 = (async () => {
      await barrier.promise;
      return repo.write({ ...snapshot, defaultPolicy: "always" }, rawContent);
    })();
    const p2 = (async () => {
      await barrier.promise;
      return repo.write({ ...snapshot, defaultPolicy: "match" }, rawContent);
    })();
    barrier.resolve();

    const results = await Promise.allSettled([p1, p2]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "concurrent_configuration",
    });

    // No silent overwrite: file should contain one of the two policies
    const finalConfig = await repo.read();
    expect(finalConfig.defaultPolicy).toMatch(/^(always|match)$/);
  });

  /**
   * Case C: Simultaneous initialization - only one should create the file.
   */
  it("Case C: simultaneous initializeIfMissing - exactly one creates", async () => {
    // Ensure no config file exists
    const path = configPath();
    try {
      await rm(path, { force: true });
    } catch {
      // Ignore if not found
    }

    const repos = Array.from(
      { length: 5 },
      () => new FilesystemConfigRepository(),
    );

    const barrier = deferred();
    const promises = repos.map((r) =>
      (async () => {
        await barrier.promise;
        return r.initializeIfMissing(initialAutoLoaderConfig());
      })(),
    );
    barrier.resolve();

    const results = await Promise.all(promises);
    const createdCount = results.filter((r) => r.created).length;

    // Exactly one should have created the file
    expect(createdCount).toBe(1);

    // The file should exist and be valid
    const exists = await access(path)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(true);

    const config = await repos[0].read();
    expect(config.schemaVersion).toBe(1);
    expect(config.defaultPolicy).toBe("optional");
  });

  /**
   * Case D: Write failure - lock released, subsequent write works, no corruption.
   */
  it("Case D: write failure - lock released, no corruption", async () => {
    const repo = new FilesystemConfigRepository();
    await repo.write(initialAutoLoaderConfig(), null);

    // Read a snapshot
    const snapshot = await repo.read();
    const rawSnapshot = await readFile(configPath(), "utf8");

    // Externally modify the file (simulating another process)
    await writeFile(
      configPath(),
      JSON.stringify({ ...snapshot, defaultPolicy: "disabled" }),
      { encoding: "utf8" },
    );

    // Write based on stale state should fail
    await expect(repo.write(snapshot, rawSnapshot)).rejects.toMatchObject({
      code: "concurrent_configuration",
    });

    // But a subsequent write based on the CURRENT state should succeed
    // (proving the lock was released, not stuck)
    const current = await repo.read();
    const rawCurrent = await readFile(configPath(), "utf8");
    await expect(
      repo.write({ ...current, defaultPolicy: "always" }, rawCurrent),
    ).resolves.toBeUndefined();

    // Verify the file is valid and contains the expected policy
    const finalConfig = await repo.read();
    expect(finalConfig.defaultPolicy).toBe("always");
    expect(finalConfig.schemaVersion).toBe(1);
  });

  /**
   * Case E: Lock is keyed by configPath - same path serializes.
   * Different agentDirs would use different locks (Map keyed by configPath),
   * but we can't easily switch PI_CODING_AGENT_DIR mid-test because
   * getAgentDir() reads it on every call. We verify per-path serialization
   * by writing concurrently to the same path.
   */
  it("Case E: same path serializes (lock keyed by configPath)", async () => {
    const repo1 = new FilesystemConfigRepository();
    const repo2 = new FilesystemConfigRepository();

    const config1 = await repo1.read();
    const config2 = await repo2.read();

    const barrier = deferred();
    const p1 = (async () => {
      await barrier.promise;
      return repo1.write({ ...config1, defaultPolicy: "always" }, null);
    })();
    const p2 = (async () => {
      await barrier.promise;
      return repo2.write({ ...config2, defaultPolicy: "match" }, null);
    })();
    barrier.resolve();

    const results = await Promise.allSettled([p1, p2]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    // Same path = serialized: exactly one succeeds
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "concurrent_configuration",
    });
  });

  /**
   * Case F: External modification - read, then file changes externally,
   * write based on stale state must detect conflict.
   */
  it("Case F: external modification between read and write → conflict", async () => {
    const repo = new FilesystemConfigRepository();
    await repo.write(initialAutoLoaderConfig(), null);

    // Read the config (pins lastRaw)
    const readConfig = await repo.read();
    const rawContent = await readFile(configPath(), "utf8");

    // Modify the file externally (simulate another process)
    await writeFile(
      configPath(),
      JSON.stringify({
        ...readConfig,
        onboarding: { completed: true, dismissed: false },
      }),
      { encoding: "utf8" },
    );

    // Write based on stale state should fail
    await expect(repo.write(readConfig, rawContent)).rejects.toMatchObject({
      code: "concurrent_configuration",
    });

    // The original content should be preserved (external write won)
    const current = JSON.parse(await readFile(configPath(), "utf8"));
    expect(current.onboarding.completed).toBe(true);
  });

  /**
   * P1.6-B: ConfigRepository.update() persists the config returned by the
   * mutator, not the object the mutator received.
   */
  describe("P1.6-B: update() mutator persistence", () => {
    it("C01: mutator returns { config, result } - returned config persists", async () => {
      const repo = new FilesystemConfigRepository();
      await repo.write(initialAutoLoaderConfig(), null);

      const result = await repo.update(async (current) => ({
        config: { ...current, defaultPolicy: "always" },
        result: "policy-updated",
      }));

      expect(result.config.defaultPolicy).toBe("always");
      expect(result.result).toBe("policy-updated");

      const persisted = await repo.read();
      expect(persisted.defaultPolicy).toBe("always");
    });

    it("C02: mutator returns a distinct config object - the new object persists", async () => {
      const repo = new FilesystemConfigRepository();
      await repo.write(initialAutoLoaderConfig(), null);

      const originalConfig = await repo.read();
      const newConfig = {
        ...originalConfig,
        defaultPolicy: "disabled",
      };

      await repo.update(async (_current) => ({
        config: newConfig,
        result: undefined,
      }));

      const persisted = await repo.read();
      expect(persisted.defaultPolicy).toBe("disabled");
      // Should not be the same object identity
      expect(persisted).not.toBe(originalConfig);
    });

    it("C03: mutator error - no partial write persists", async () => {
      const repo = new FilesystemConfigRepository();
      await repo.write(initialAutoLoaderConfig(), null);

      const before = await repo.read();

      await expect(
        repo.update(async (_current) => {
          throw new Error("mutator failure");
        }),
      ).rejects.toThrow("mutator failure");

      const after = await repo.read();
      expect(after.defaultPolicy).toBe(before.defaultPolicy);
    });

    it("C04: mutator returns invalid config - rejected and original preserved", async () => {
      const repo = new FilesystemConfigRepository();
      await repo.write(initialAutoLoaderConfig(), null);

      const before = await repo.read();

      await expect(
        repo.update(async (_current) => {
          const current = _current as AutoLoaderConfig;
          const next = { ...current, defaultPolicy: "invalid-policy" };
          return {
            config: next as unknown as AutoLoaderConfig,
            result: undefined,
          };
        }),
      ).rejects.toThrow();

      const after = await repo.read();
      expect(after.defaultPolicy).toBe(before.defaultPolicy);
    });

    it("C05: two concurrent update() calls - both changes survive", async () => {
      const repo1 = new FilesystemConfigRepository();
      const repo2 = new FilesystemConfigRepository();

      await repo1.write(initialAutoLoaderConfig(), null);

      const barrier = deferred();
      const p1 = (async () => {
        await barrier.promise;
        return repo1.update(async (c) => ({
          config: { ...c, defaultPolicy: "always" },
          result: "first",
        }));
      })();
      const p2 = (async () => {
        await barrier.promise;
        return repo2.update(async (c) => ({
          config: { ...c, onboarding: { completed: true, dismissed: false } },
          result: "second",
        }));
      })();
      barrier.resolve();

      const results = await Promise.allSettled([p1, p2]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled.length).toBe(2);
      expect(rejected.length).toBe(0);

      // Verify both changes are present because update() serializes access
      // and the second reads the first's changes.
      const persisted = await repo1.read();
      expect(persisted.defaultPolicy).toBe("always");
      expect(persisted.onboarding.completed).toBe(true);
    });

    it("C06: result value returned correctly", async () => {
      const repo = new FilesystemConfigRepository();
      await repo.write(initialAutoLoaderConfig(), null);

      const { result } = await repo.update(async (c) => ({
        config: { ...c, defaultPolicy: "match" },
        result: "updated-result",
      }));

      expect(result).toBe("updated-result");
    });
  });
});
