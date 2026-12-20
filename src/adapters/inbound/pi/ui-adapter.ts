import type { InteractionPort } from "../../../application/ports/interaction.port.ts";

/**
 * PiUiAdapter — wraps ctx.ui primitives into the InteractionPort.
 *
 * Used by both Pi TUI and gentle-shell-gpui RPC; no host-specific UI code.
 */
export class PiUiAdapter implements InteractionPort {
  constructor(
    private readonly ui: {
      select?: (...args: unknown[]) => unknown;
      confirm?: (...args: unknown[]) => unknown;
      input?: (...args: unknown[]) => unknown;
      editor?: (...args: unknown[]) => unknown;
      notify?: (...args: unknown[]) => unknown;
    },
  ) {
    // Minimal constructor; the concrete ctx.ui is injected at bootstrap.
  }

  select<T>(options: {
    readonly items: readonly { label: string; value: T }[];
    readonly prompt?: string;
  }): Promise<T | null> {
    return Promise.resolve(null);
  }

  confirm(options: {
    readonly prompt: string;
    readonly defaultValue?: boolean;
  }): Promise<boolean> {
    return Promise.resolve(false);
  }

  input(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null> {
    return Promise.resolve(null);
  }

  editor(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null> {
    return Promise.resolve(null);
  }

  notify(options: {
    readonly message: string;
    readonly kind?: "info" | "warn" | "error";
  }): void {
    // no-op stub
  }
}
