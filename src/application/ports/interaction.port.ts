/**
 * InteractionPort — abstraction over the Pi UI primitives (ctx.ui.*).
 *
 * Kept intentionally minimal: select, confirm, input, editor, notify only.
 * No ctx.ui.custom(), no TUI-only components, no direct terminal input.
 */
export interface InteractionPort {
  select<T>(options: {
    readonly items: readonly { label: string; value: T }[];
    readonly prompt?: string;
  }): Promise<T | null>;
  confirm(options: {
    readonly prompt: string;
    readonly defaultValue?: boolean;
  }): Promise<boolean>;
  input(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null>;
  editor(options: {
    readonly prompt: string;
    readonly defaultValue?: string;
  }): Promise<string | null>;
  notify(options: {
    readonly message: string;
    readonly kind?: "info" | "warn" | "error";
  }): Promise<void>;
}
