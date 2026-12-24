import type {
  AutoLoaderConfig,
  SkillConfig,
} from "../../../application/ports/config-repository.port.ts";
import type { ConfigRepositoryPort } from "../../../application/ports/config-repository.port.ts";
import {
  initialAutoLoaderConfig,
  AUTOLOADER_SCHEMA_VERSION,
} from "../../../domain/value-objects/autoloader-config.ts";
import { isActivationPolicy } from "../../../domain/value-objects/activation-policy.ts";
import {
  ConfigurationError,
  CorruptConfigurationError,
  ConfigurationVersionError,
} from "../../../domain/errors/domain-errors.ts";
import { parseSkillId } from "../../../domain/value-objects/skill-id.ts";
import type { MatchRule } from "../../../domain/value-objects/match-rule.ts";
import { validateMatchRule } from "../../../domain/value-objects/match-rule.ts";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { promises as fs } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const CONFIG_FILE_NAME = "skill-autoloader.json";
const FILE_PERMISSIONS = 0o600;

/**
 * Per-process lock shared by all `FilesystemConfigRepository` instances that
 * operate on the same config path. Serializes `write()` and `reset()` so two
 * instances cannot silently overwrite each other within the same process.
 *
 * Guarantee documented honestly: this protects within a single process only.
 * It does NOT provide multi-process safety — cross-process writers are not
 * detected. An in-memory mutex does not equal multi-process coordination.
 */
interface LockEntry {
  promise: Promise<void>;
  resolve: () => void;
}

const writeLocks = new Map<string, LockEntry[]>();

async function withLock<T>(path: string, op: () => Promise<T>): Promise<T> {
  let resolveLock!: () => void;
  const entry: LockEntry = {
    promise: new Promise<void>((resolve) => {
      resolveLock = resolve;
    }),
    resolve: () => resolveLock(),
  };

  const queue = writeLocks.get(path);
  if (queue) {
    // Hay operaciones esperando: ponerse al final de la cola y esperar a que
    // todas las anteriores terminen antes de ejecutar.
    queue.push(entry);
    for (const previous of queue.slice(0, -1)) {
      await previous.promise;
    }
  } else {
    writeLocks.set(path, [entry]);
  }

  try {
    return await op();
  } finally {
    // Desbloquear a la siguiente operación en la cola (si existe).
    entry.resolve();
    const q = writeLocks.get(path);
    if (q) {
      q.shift();
      if (q.length === 0) {
        writeLocks.delete(path);
      }
    }
  }
}

/**
 * ConcurrentConfigurationError — the config file changed between read and
 * write (optimistic concurrency control, S7).
 *
 * Guarantee: this only detects conflicts within the same process / in-memory
 * state. If two separate processes write to the same config file without
 * coordinating through a shared mechanism, conflicts may not be detected.
 * An in-memory mutex does not equal multi-process protection.
 */
export class ConcurrentConfigurationError extends ConfigurationError {
  constructor() {
    super(
      "skill-autoloader configuration changed concurrently; write aborted",
      "concurrent_configuration",
    );
  }
}

/**
 * FilesystemConfigRepository — persists `AutoLoaderConfig` at
 * `<agent-dir>/skill-autoloader.json` (S7).
 *
 * - `getAgentDir()` is called at runtime, never cached at module init.
 * - Strict validation of schemaVersion, defaultPolicy and skills entries.
 * - schemaVersion > 1 (or unsupported) -> ConfigurationVersionError.
 * - Corrupt/invalid JSON -> CorruptConfigurationError; the original file is
 *   never destroyed.
 * - Atomic write: temp file + rename, permissions 0600 when the OS allows.
 * - Optimistic concurrent-write conflict control.
 *   - Per-instance consistency: a write fails if the file changed since that
 *     instance's last read.
 *   - Cross-instance conflict detection: if two instances read the same state
 *     and one writes, the second write detects the on-disk change and throws
 *     `ConcurrentConfigurationError`.
 *   - Does NOT provide multi-process safety: an in-memory mutex does not equal
 *     multi-process coordination. Cross-process writers are not detected.
 * - No tokens or credentials are ever stored.
 */
export class FilesystemConfigRepository implements ConfigRepositoryPort {
  private lastRaw: string | null = null;

  private configPath(): string {
    return join(resolve(getAgentDir()), CONFIG_FILE_NAME);
  }

  async read(): Promise<AutoLoaderConfig> {
    const target = this.configPath();
    let raw: string | null = null;
    try {
      raw = await fs.readFile(target, "utf8");
    } catch (err) {
      const code =
        err instanceof Object &&
        err !== null &&
        typeof err === "object" &&
        "code" in err
          ? (err as { readonly code?: string }).code
          : undefined;
      if (code === "ENOENT") {
        this.lastRaw = null;
        return initialAutoLoaderConfig();
      }
      throw err;
    }

    this.lastRaw = raw;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new CorruptConfigurationError(err);
    }
    return validateConfig(parsed);
  }

  async write(config: AutoLoaderConfig, expectedRaw?: string): Promise<void> {
    await withLock(this.configPath(), async () => {
      validateConfig(config);
      const dir = resolve(getAgentDir());
      await fs.mkdir(dir, { recursive: true });
      const target = this.configPath();
      const serialized = serializeConfig(config);

      // Read the current file contents within the lock.
      let current: string | null = null;
      try {
        current = await fs.readFile(target, "utf8");
      } catch (err) {
        const code =
          err instanceof Object &&
          err !== null &&
          typeof err === "object" &&
          "code" in err
            ? (err as { readonly code?: string }).code
            : undefined;
        if (code !== "ENOENT") {
          throw err;
        }
      }

      // Version check: if the caller provided an expected raw content, verify
      // the file hasn't changed since they read it. This detects stale-snapshot
      // writes from the same instance (where lastRaw alone is insufficient).
      if (expectedRaw !== undefined && current !== expectedRaw) {
        throw new ConcurrentConfigurationError();
      }

      // Per-instance lastRaw check (detects cross-instance conflicts where
      // two instances read the same state before one writes).
      if (current !== this.lastRaw) {
        throw new ConcurrentConfigurationError();
      }

      const tmp = join(dir, `.skill-autoloader.json.${randomUUID()}.tmp`);
      try {
        await fs.writeFile(tmp, serialized, { encoding: "utf8" });
        try {
          await fs.chmod(tmp, FILE_PERMISSIONS);
        } catch {
          // Permissions not supported on this OS: proceed with the default umask.
        }
        await fs.rename(tmp, target);
      } catch (err) {
        try {
          await fs.unlink(tmp);
        } catch {
          // Best-effort cleanup of the temp file.
        }
        throw err;
      }

      this.lastRaw = serialized;
    });
  }

  async update<T>(
    mutator: (config: AutoLoaderConfig) => Promise<T> | T,
  ): Promise<{ readonly result: T; readonly config: AutoLoaderConfig }> {
    return withLock(this.configPath(), async () => {
      // Read the current valid config inside the lock — never a stale snapshot
      // obtained before entering the critical section.
      const current = await this.read();

      // Run the mutator against the current config. If it throws, no write
      // happens and the lock is released (withLock propagates the error).
      const result = await mutator(current);

      // Validate the mutated config before persisting.
      validateConfig(current);

      // Persist atomically (same path as write(): temp file + rename).
      const dir = resolve(getAgentDir());
      await fs.mkdir(dir, { recursive: true });
      const target = this.configPath();
      const serialized = serializeConfig(current);
      const tmp = join(dir, `.skill-autoloader.json.${randomUUID()}.tmp`);
      try {
        await fs.writeFile(tmp, serialized, { encoding: "utf8" });
        try {
          await fs.chmod(tmp, FILE_PERMISSIONS);
        } catch {
          // Permissions not supported on this OS: proceed with the default umask.
        }
        await fs.rename(tmp, target);
      } catch (err) {
        try {
          await fs.unlink(tmp);
        } catch {
          // Best-effort cleanup of the temp file.
        }
        throw err;
      }

      this.lastRaw = serialized;
      return { result, config: current };
    });
  }

  async reset(): Promise<void> {
    await withLock(this.configPath(), async () => {
      const target = this.configPath();
      try {
        await fs.unlink(target);
      } catch (err) {
        const code =
          err instanceof Object &&
          err !== null &&
          typeof err === "object" &&
          "code" in err
            ? (err as { readonly code?: string }).code
            : undefined;
        if (code !== "ENOENT") {
          throw err;
        }
      }
      this.lastRaw = null;
    });
  }

  async initializeIfMissing(defaultConfig: AutoLoaderConfig): Promise<{
    readonly created: boolean;
  }> {
    return withLock(this.configPath(), async () => {
      let exists = false;
      try {
        await fs.stat(this.configPath());
        exists = true;
      } catch (err) {
        const code =
          err instanceof Object &&
          err !== null &&
          typeof err === "object" &&
          "code" in err
            ? (err as { readonly code?: string }).code
            : undefined;
        if (code !== "ENOENT") {
          throw err;
        }
      }
      if (exists) {
        // Config file already exists — leave it untouched.
        return { created: false };
      }
      // Write directly (do not call this.write() to avoid re-entering the lock).
      validateConfig(defaultConfig);
      const dir = resolve(getAgentDir());
      await fs.mkdir(dir, { recursive: true });
      const target = this.configPath();
      const serialized = serializeConfig(defaultConfig);
      const tmp = join(dir, `.skill-autoloader.json.${randomUUID()}.tmp`);
      try {
        await fs.writeFile(tmp, serialized, { encoding: "utf8" });
        try {
          await fs.chmod(tmp, FILE_PERMISSIONS);
        } catch {
          // Permissions not supported on this OS: proceed with the default umask.
        }
        await fs.rename(tmp, target);
      } catch (err) {
        try {
          await fs.unlink(tmp);
        } catch {
          // Best-effort cleanup of the temp file.
        }
        throw err;
      }
      this.lastRaw = serialized;
      return { created: true };
    });
  }
}

/**
 * Strict validation of a parsed configuration document (S7).
 * Throws ConfigurationVersionError for unsupported schema versions and
 * CorruptConfigurationError for any other shape violation.
 */
function validateConfig(doc: unknown): AutoLoaderConfig {
  if (!isPlainObject(doc)) {
    throw new CorruptConfigurationError(
      "configuration document must be a JSON object",
    );
  }

  const record = doc as Record<string, unknown>;
  const schemaVersion = record.schemaVersion;

  // Future-version detection (S7): anything other than the supported version
  // is rejected before the rest of the document is validated.
  if (
    typeof schemaVersion === "number" &&
    schemaVersion > AUTOLOADER_SCHEMA_VERSION
  ) {
    throw new ConfigurationVersionError(schemaVersion);
  }
  if (schemaVersion !== AUTOLOADER_SCHEMA_VERSION) {
    throw new ConfigurationVersionError(schemaVersion);
  }

  const defaultPolicy = record.defaultPolicy;
  if (!isActivationPolicy(defaultPolicy)) {
    throw new CorruptConfigurationError(
      `invalid or missing default policy: ${JSON.stringify(defaultPolicy)}`,
    );
  }

  const skills = validateSkills(record.skills);
  const onboarding = validateOnboarding(record.onboarding);
  const preferences = validatePreferences(record.preferences);

  return {
    schemaVersion: AUTOLOADER_SCHEMA_VERSION,
    defaultPolicy,
    skills,
    onboarding,
    preferences,
  } as AutoLoaderConfig;
}

function validateSkills(value: unknown): AutoLoaderConfig["skills"] {
  if (!isPlainObject(value)) {
    throw new CorruptConfigurationError(
      "configuration skills must be a JSON object",
    );
  }
  const skills: AutoLoaderConfig["skills"] = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (!isPlainObject(entryValue)) {
      throw new CorruptConfigurationError(
        `skill config for ${key} must be a JSON object`,
      );
    }
    const entry = entryValue as Record<string, unknown>;
    const identity = entry.identity;
    if (
      typeof identity !== "string" ||
      identity === "" ||
      parseSkillId(identity) === null
    ) {
      throw new CorruptConfigurationError(
        `skill config for ${key}: invalid identity ${JSON.stringify(identity)}`,
      );
    }
    if (!isActivationPolicy(entry.policy)) {
      throw new CorruptConfigurationError(
        `skill config for ${key}: invalid policy ${JSON.stringify(entry.policy)}`,
      );
    }
    if (entry.matchRule !== undefined) {
      validateMatchRule(entry.matchRule);
    }
    if (
      entry.disableModelInvocation !== undefined &&
      typeof entry.disableModelInvocation !== "boolean"
    ) {
      throw new CorruptConfigurationError(
        `skill config for ${key}: disableModelInvocation must be a boolean`,
      );
    }
    skills[key] = {
      identity,
      policy: entry.policy,
      ...(entry.matchRule !== undefined
        ? { matchRule: entry.matchRule as MatchRule }
        : {}),
      ...(entry.disableModelInvocation !== undefined
        ? { disableModelInvocation: entry.disableModelInvocation }
        : {}),
    };
  }
  return skills;
}

function validateOnboarding(value: unknown): AutoLoaderConfig["onboarding"] {
  if (!isPlainObject(value)) {
    throw new CorruptConfigurationError(
      "configuration onboarding must be a JSON object",
    );
  }
  const onboarding = value as Record<string, unknown>;
  if (
    typeof onboarding.completed !== "boolean" ||
    typeof onboarding.dismissed !== "boolean"
  ) {
    throw new CorruptConfigurationError(
      "configuration onboarding must have boolean completed/dismissed",
    );
  }
  return { completed: onboarding.completed, dismissed: onboarding.dismissed };
}

function validatePreferences(value: unknown): AutoLoaderConfig["preferences"] {
  if (!isPlainObject(value)) {
    throw new CorruptConfigurationError(
      "configuration preferences must be a JSON object",
    );
  }
  const preferences = value as Record<string, unknown>;
  if (typeof preferences.showLoadNotifications !== "boolean") {
    throw new CorruptConfigurationError(
      "configuration preferences.showLoadNotifications must be a boolean",
    );
  }
  if (
    typeof preferences.softContextWarningCharacters !== "number" ||
    !Number.isFinite(preferences.softContextWarningCharacters)
  ) {
    throw new CorruptConfigurationError(
      "configuration preferences.softContextWarningCharacters must be a finite number",
    );
  }
  return {
    showLoadNotifications: preferences.showLoadNotifications,
    softContextWarningCharacters: preferences.softContextWarningCharacters,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function serializeConfig(config: AutoLoaderConfig): string {
  return (
    JSON.stringify(
      {
        schemaVersion: config.schemaVersion,
        onboarding: config.onboarding,
        defaultPolicy: config.defaultPolicy,
        skills: config.skills,
        preferences: config.preferences,
      },
      null,
      2,
    ) + "\n"
  );
}
