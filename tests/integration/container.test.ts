/* eslint-disable */
// Mocks con `any` intencionales para simular adaptadores de Puertos sin tipar cada campo.

import { describe, expect, it } from "bun:test";
import { Container } from "../../src/bootstrap/container.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

describe("Container", () => {
  it("builds without throwing and registers the lifecycle hooks and command", () => {
    const events: string[] = [];
    const commands: string[] = [];
    const pi = {
      on: (event: string, _handler: (...args: unknown[]) => unknown) => {
        events.push(event);
      },
      registerCommand: (
        name: string,
        _handler: (...args: unknown[]) => unknown,
      ) => {
        commands.push(name);
      },
    } as unknown as ExtensionAPI;

    const container = new Container(pi);
    expect(() => container.build()).not.toThrow();
    expect(events).toContain("session_start");
    expect(events).toContain("before_agent_start");
    expect(commands).toContain("skill-autoloader");
  });
});

/* eslint-enable */
