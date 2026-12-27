/* eslint-disable */
// Unit tests for readDisableModelInvocation (P1.5).
// Every test asserts the discriminated `kind`, not just a boolean.

import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { DisableModelInvocation } from "../../../src/domain/value-objects/match-rule.ts";
import { readDisableModelInvocation } from "../../../src/adapters/outbound/gentle-shell/registry.adapter.ts";

async function readDmi(content: string): Promise<DisableModelInvocation> {
  const dir = await mkdtemp(join(tmpdir(), "dmi-test-"));
  const file = join(dir, "SKILL.md");
  await writeFile(file, content, "utf8");
  try {
    return await readDisableModelInvocation(file);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

describe("readDisableModelInvocation (P1.5)", () => {
  it("P15-01: unquoted true → enabled", async () => {
    const result = await readDmi("---\ndisable-model-invocation: true\n---\n");
    expect(result.kind).toBe("enabled");
  });

  it("P15-02: unquoted false → disabled", async () => {
    const result = await readDmi("---\ndisable-model-invocation: false\n---\n");
    expect(result.kind).toBe("disabled");
  });

  it('P15-03: quoted "true" → invalid', async () => {
    const result = await readDmi(
      '---\ndisable-model-invocation: "true"\n---\n',
    );
    expect(result.kind).toBe("invalid");
  });

  it('P15-04: quoted "false" → invalid', async () => {
    const result = await readDmi(
      '---\ndisable-model-invocation: "false"\n---\n',
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-05: quoted 'true' → invalid", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: 'true'\n---\n",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-06: quoted 'false' → invalid", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: 'false'\n---\n",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-07: duplicate true → false → invalid", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: true\ndisable-model-invocation: false\n---\n",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-08: duplicate false → true → invalid", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: false\ndisable-model-invocation: true\n---\n",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-09: duplicate false → false → invalid", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: false\ndisable-model-invocation: false\n---\n",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-10: duplicate true → true → invalid", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: true\ndisable-model-invocation: true\n---\n",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-11: duplicate with case differences → invalid", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: True\ndisable-model-invocation: FALSE\n---\n",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-12: value 1 → invalid", async () => {
    const result = await readDmi("---\ndisable-model-invocation: 1\n---\n");
    expect(result.kind).toBe("invalid");
  });

  it("P15-12b: value 0 → invalid", async () => {
    const result = await readDmi("---\ndisable-model-invocation: 0\n---\n");
    expect(result.kind).toBe("invalid");
  });

  it("P15-12c: value null → invalid", async () => {
    const result = await readDmi("---\ndisable-model-invocation: null\n---\n");
    expect(result.kind).toBe("invalid");
  });

  it("P15-13: empty value → invalid", async () => {
    const result = await readDmi("---\ndisable-model-invocation:\n---\n");
    expect(result.kind).toBe("invalid");
  });

  it("P15-14: unclosed quotes → invalid", async () => {
    const result = await readDmi('---\ndisable-model-invocation: "true\n---\n');
    expect(result.kind).toBe("invalid");
  });

  it("P15-15: frontmatter without closing delimiter → invalid", async () => {
    const result = await readDmi("---\ndisable-model-invocation: true\n");
    expect(result.kind).toBe("invalid");
  });

  it("P15-16: file without frontmatter → absent", async () => {
    const result = await readDmi("# Just markdown\n\nNo frontmatter here.\n");
    expect(result.kind).toBe("absent");
  });

  it("P15-17: BOM + valid frontmatter → correct result", async () => {
    const result = await readDmi(
      "\ufeff---\ndisable-model-invocation: true\n---\n",
    );
    expect(result.kind).toBe("enabled");
  });

  it("P15-18: LF line endings → correct result", async () => {
    const result = await readDmi("---\ndisable-model-invocation: false\n---\n");
    expect(result.kind).toBe("disabled");
  });

  it("P15-19: CRLF line endings → correct result", async () => {
    const result = await readDmi(
      "---\r\ndisable-model-invocation: true\r\n---\r\n",
    );
    expect(result.kind).toBe("enabled");
  });

  it("P15-20: full-line comment is ignored", async () => {
    const result = await readDmi(
      "---\n# disable-model-invocation: true\ndisable-model-invocation: false\n---\n",
    );
    expect(result.kind).toBe("disabled");
  });

  it("P15-21: inline comment after boolean → correct result", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: true # manual override\n---\n",
    );
    expect(result.kind).toBe("enabled");
  });

  it("P15-22: # inside quoted value → invalid, not a comment", async () => {
    const result = await readDmi(
      '---\ndisable-model-invocation: "true # not a comment"\n---\n',
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-23: metadata after closing delimiter is not interpreted", async () => {
    const result = await readDmi(
      "---\ndisable-model-invocation: false\n---\ndisable-model-invocation: true\n",
    );
    expect(result.kind).toBe("disabled");
  });

  it("P15-24: Markdown before --- is not frontmatter → absent", async () => {
    const result = await readDmi(
      "# Title\n\n---\ndisable-model-invocation: true\n---\n",
    );
    expect(result.kind).toBe("absent");
  });

  it("P15-25: other valid keys do not affect dmi", async () => {
    const result = await readDmi(
      "---\nname: my-skill\ndisable-model-invocation: false\ndescription: a skill\n---\n",
    );
    expect(result.kind).toBe("disabled");
  });

  it("P15-26: unreadable file → invalid", async () => {
    const result = await readDisableModelInvocation(
      "/nonexistent/path/SKILL.md",
    );
    expect(result.kind).toBe("invalid");
  });

  it("P15-27: empty file → absent", async () => {
    const result = await readDmi("");
    expect(result.kind).toBe("absent");
  });

  it("P15-28: file larger than 64 KiB → bounded read, safe result", async () => {
    const padding = "x".repeat(70 * 1024);
    const content = `---\ndisable-model-invocation: true\n---\n${padding}`;
    const result = await readDmi(content);
    expect(result.kind).toBe("enabled");
  });
});
