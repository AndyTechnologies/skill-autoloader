import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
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
 *
 * Pi's `select(title, options, opts?)` takes a list of strings and returns the
 * chosen label (or `undefined`). The adapter translates the internal
 * `{ label, value }` items into labels and maps the chosen label back to its
 * value by index (index -> value). `confirm(title, message, opts?)`, `input`
 * and `editor` map the port's single `prompt`/`defaultValue` onto Pi's
 * positional arguments. `notify` translates `kind` ("warn" -> "warning") into
 * Pi's `type`.
 */
export class PiUiAdapter implements InteractionPort {
  constructor(private readonly ui: ExtensionUIContext) {}

  async select<T>(options: {
    readonly items: readonly { label: string; value: T }[];
    readonly prompt?: string;
  }): Promise<T | null> {
    try {
      const labels = options.items.map((item) => item.label);
      const result = await this.ui.select(options.prompt ?? "", labels);
      if (result === null || result === undefined) {
        return null;
      }
      const index = labels.indexOf(result);
      const item = index < 0 ? undefined : options.items[index];
      return item === undefined ? null : item.value;
    } catch {
      return null;
    }
  }

  async confirm(options: {
    readonly prompt: string;
    readonly defaultValue?: boolean;
  }): Promise<boolean> {
    try {
      return (await this.ui.confirm(options.prompt, "")) === true;
    } catch {
      return false;
    }
  }

  async input(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null> {
    try {
      const result = await this.ui.input(options.prompt, options.defaultValue);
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
      const result = await this.ui.editor(options.prompt, options.defaultValue);
      return result === null || result === undefined ? null : String(result);
    } catch {
      return null;
    }
  }

  notify(options: {
    readonly message: string;
    readonly kind?: "info" | "warn" | "error";
  }): Promise<void> {
    try {
      const type =
        options.kind === "warn" ? "warning" : (options.kind ?? "info");
      this.ui.notify(options.message, type);
    } catch {
      // Notifications are best-effort: never throw.
    }
    return Promise.resolve();
  }
}
