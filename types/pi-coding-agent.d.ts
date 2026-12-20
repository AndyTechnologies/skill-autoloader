/**
 * Local type declaration for @earendil-works/pi-coding-agent.
 *
 * Pi provides this module at runtime; this declaration exists only so the
 * project can typecheck without installing Pi.
 */
declare module "@earendil-works/pi-coding-agent" {
  export interface ExtensionContext {
    readonly agentDir?: string;
    readonly host?: string;
  }

  export interface ExtensionAPI {
    on(event: string, handler: (...args: unknown[]) => unknown): void;
    registerCommand(
      name: string,
      handler: (...args: unknown[]) => unknown,
    ): void;
    readonly ui?: {
      select?: (...args: unknown[]) => unknown;
      confirm?: (...args: unknown[]) => unknown;
      input?: (...args: unknown[]) => unknown;
      editor?: (...args: unknown[]) => unknown;
      notify?: (...args: unknown[]) => unknown;
    };
  }

  export declare function getAgentDir(): string;
}
