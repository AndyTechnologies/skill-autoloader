# Configuration

Skill AutoLoader is configured in a single JSON document:

```text
<agent-dir>/skill-autoloader.json
```

`<agent-dir>` is resolved at runtime by `getAgentDir()` from `@earendil-works/pi-coding-agent` (never cached at module load), so it works in `~/.pi/agent`, `~/.gentle-shell/agent`, or any directory set via `PI_CODING_AGENT_DIR`.

The document is versioned (`schemaVersion: 1`), strictly validated on read, written atomically (temp file + rename) with permissions `0600`, and contains no tokens or credentials.

## Example configuration

```json
{
  "schemaVersion": 1,
  "onboarding": {
    "completed": true,
    "dismissed": false
  },
  "defaultPolicy": "optional",
  "skills": {
    "rust-development:user:pi": {
      "identity": "rust-development:user:pi",
      "policy": "always",
      "disableModelInvocation": false
    },
    "github-actions:user:pi": {
      "identity": "github-actions:user:pi",
      "policy": "match",
      "matchRule": {
        "mode": "any",
        "promptTerms": ["github", "actions", "workflow"],
        "extensions": [".yml", ".yaml"],
        "pathGlobs": [".github/workflows/**"]
      }
    },
    "manual-only:user:pi": {
      "identity": "manual-only:user:pi",
      "policy": "disabled",
      "disableModelInvocation": true
    }
  },
  "preferences": {
    "showLoadNotifications": true,
    "softContextWarningCharacters": 50000
  }
}
```

## Properties

| Property        | Type                                            | Default                                  | Description                                                                                   |
| --------------- | ----------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| `schemaVersion` | number                                          | `1`                                      | Configuration schema version. Anything other than `1` is rejected (future-version detection). |
| `onboarding`    | object                                          | `{ completed: false, dismissed: false }` | Onboarding state: `completed` and `dismissed` booleans.                                       |
| `defaultPolicy` | `always` \| `match` \| `optional` \| `disabled` | `"optional"`                             | Fallback activation policy for skills without a configured policy.                            |
| `skills`        | object                                          | `{}`                                     | Per-skill configuration keyed by canonical identity `name:scope:source`.                      |
| `preferences`   | object                                          | see below                                | UI/behavior preferences.                                                                      |

### skills.<identity>

| Property                 | Type                                            | Default  | Description                                                                                |
| ------------------------ | ----------------------------------------------- | -------- | ------------------------------------------------------------------------------------------ |
| `identity`               | string                                          | required | Canonical `name:scope:source` identity; must parse into three non-empty segments.          |
| `policy`                 | `always` \| `match` \| `optional` \| `disabled` | required | Effective activation policy for this skill.                                                |
| `matchRule`              | `MatchRule` \| null                             | omitted  | Match rule for `match` policy skills.                                                      |
| `disableModelInvocation` | boolean                                         | `false`  | When `true`, automatic `always`/`match` policies cannot be silently applied to this skill. |

### matchRule

| Property      | Type               | Default  | Description                                                                             |
| ------------- | ------------------ | -------- | --------------------------------------------------------------------------------------- |
| `mode`        | `"any"` \| `"all"` | required | `"any"`: one matching condition suffices. `"all"`: every configured category must hold. |
| `promptTerms` | string[]           | `[]`     | Prompt substrings matched case-insensitively.                                           |
| `extensions`  | string[]           | `[]`     | File extensions matched case-insensitively against referenced/context file paths.       |
| `pathGlobs`   | string[]           | `[]`     | Simple globs (`**`, `*`, `?`) matched against file paths.                               |

An empty rule (no terms, no extensions, no path globs) **never matches**, in either mode.

### preferences

| Property                       | Type    | Default | Description                                                                                                                      |
| ------------------------------ | ------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `showLoadNotifications`        | boolean | `true`  | Show load notifications when skills are activated.                                                                               |
| `softContextWarningCharacters` | number  | `50000` | Soft context-size warning threshold (characters). Warning only; `Always`/`Match` skills exceeding it are never silently dropped. |

## Defaults

A freshly initialized config is:

```json
{
  "schemaVersion": 1,
  "onboarding": { "completed": false, "dismissed": false },
  "defaultPolicy": "optional",
  "skills": {},
  "preferences": {
    "showLoadNotifications": true,
    "softContextWarningCharacters": 50000
  }
}
```

`defaultPolicy` defaults to `optional`, which never auto-activates skills: `always` and `match` load automatically, `optional` is offered during onboarding/setup, `disabled` never loads automatically.

## Validations

Read-time strict validation rejects:

- Non-object document → corrupt configuration.
- `schemaVersion` missing, non-number, or not `1` → unsupported schema version error (see Migrations below).
- `defaultPolicy` not one of the four policies → corrupt configuration.
- `skills` not an object → corrupt configuration.
- Each skill entry: not an object, identity missing/empty/not parseable as `name:scope:source`, policy invalid, `matchRule` not an object (when present), `matchRule.mode` not `"any"`/`"all"`, any category not a string array (when present), `disableModelInvocation` not a boolean (when present).
- `onboarding`: missing or non-boolean `completed`/`dismissed` → corrupt configuration.
- `preferences`: missing or non-boolean `showLoadNotifications`, or non-finite `softContextWarningCharacters` → corrupt configuration.

Validation errors throw `CorruptConfigurationError`; unsupported schema versions throw `ConfigurationVersionError`. Neither destroys the original file.

## Write behavior

- **Atomic write**: content is written to a temp file in the agent dir, chmod `0600` (when the OS allows), then renamed over the target. On failure the temp file is removed best-effort and the original is untouched.
- **Optimistic concurrency control**: if the file changed since this repository instance last read it, the write aborts with `ConcurrentConfigurationError` (`concurrent_configuration`).
- **No write on cancel**: cancelling onboarding or any management operation leaves the stored config unchanged.
- **No tokens or credentials** are ever stored.

## Migrations — schemaVersion future detection

`schemaVersion` declares the configuration schema the document conforms to. The supported version is `1` (`AUTOLOADER_SCHEMA_VERSION`).

- `schemaVersion === 1`: document is validated normally.
- `schemaVersion > 1` or otherwise unsupported: a `ConfigurationVersionError` is thrown **before** the rest of the document is validated. The file is left untouched and can be migrated by an explicit future migration step.

This is future-detection only: no migration code ships for v2+, because no v2+ document can be produced by this version. When a future version is supported, add a migration in `FilesystemConfigRepository.validateConfig` (or a dedicated migration layer) that transforms the older document into the current shape before validation, keeping the original file intact until the migration succeeds.

## Corrupt-JSON diagnostics and recovery

If the file exists but is not valid JSON, `CorruptConfigurationError` is thrown with the parse cause in its message. The original file is **never** modified or destroyed as a result of a corrupt read: reads are read-only, and writes only replace the file after full validation of the new content. Operators can repair the file by hand or reset it with `/skill-autoloader reset` (which deletes the config so a fresh default is created on next start).
