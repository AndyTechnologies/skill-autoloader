import type { InteractionPort } from "../../../application/ports/interaction.port.ts";

/**
 * PiUiAdapter — wraps the concrete `ctx.ui` object into `InteractionPort`.
 *
 * Used by both Pi TUI and gentle-shell-gpui RPC; no host-specific UI code.
 * Every primitive is invoked inside `try/catch`: on error the operation is
 * treated as cancelled (`null` / `false`) and never propagates — the adapter
 * never throws. `notify` is best-effort and also never throws.
 *
 * Only `ctx.ui.select/confirm/input/editor/notify` are used: no
 * `ctx.ui.custom()`, no TUI-only components, no direct terminal input.
 */
export class PiUiAdapter implements InteractionPort {
  constructor(
    private readonly ui: {
      readonly select?: (...args: unknown[]) => unknown;
      readonly confirm?: (...args: unknown[]) => unknown;
      readonly input?: (...args: unknown[]) => unknown;
      readonly editor?: (...args: unknown[]) => unknown;
      readonly notify?: (...args: unknown[]) => unknown;
    },
  ) {}

  async select<T>(options: {
    readonly items: readonly { label: string; value: T }[];
    readonly prompt?: string;
  }): Promise<T | null> {
    try {
      const result = await this.ui.select?.(options);
      return result === null || result === undefined ? null : (result as T);
    } catch {
      return null;
    }
  }

  async confirm(options: {
    readonly prompt: string;
    readonly defaultValue?: boolean;
  }): Promise<boolean> {
    try {
      return (await this.ui.confirm?.(options)) === true;
    } catch {
      return false;
    }
  }

  async input(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null> {
    try {
      const result = await this.ui.input?.(options);
      return result === null || result === undefined ? null : String(result);
    } catch {
      return null;
    }
  }

  async editor(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null> {
    try {
      const result = await this.ui.editor?.(options);
      return result === null || result === undefined ? null : String(result);
    } catch {
      return null;
    }
  }

  notify(options: {
    readonly message: string;
    readonly kind?: "info" | "warn" | "error";
  }): void {
    try {
      this.ui.notify?.(options);
    } catch {
      // Notifications are best-effort: never throw.
    }
  }
}
