/**
 * Type declaration for @earendil-works/pi-coding-agent based on the real
 * installed API (version 1.10.0), limited to the parts used by this project.
 *
 * Pi provides this module at runtime; this declaration exists only so the
 * project can typecheck without Pi as a runtime dependency.
 *
 * Sources: dist/core/extensions/types.d.ts, dist/config.d.ts of the
 * installed package.
 */
declare module "@earendil-works/pi-coding-agent" {
  /* ===================================================================== */
  /* Supporting types (minimal, faithful to the real API)                  */
  /* ===================================================================== */

  /** Opaque handle to a UI component. */
  interface Component {}

  /** UI theme. */
  interface Theme {}

  /** Terminal UI instance. */
  interface TUI {}

  /** Editor theme. */
  interface EditorTheme {}

  /** Keybindings manager. */
  interface KeybindingsManager {}

  /** Overlay handle returned by custom UI components. */
  interface OverlayHandle {}

  /** Overlay positioning/sizing options. */
  interface OverlayOptions {}

  /** Program status reported while blocked on UI. */
  interface ProgramStatus {
    readonly kind: string;
  }

  /** Read-only footer data provider. */
  interface ReadonlyFooterDataProvider {}

  /** Text content block. */
  interface TextContent {
    readonly type: "text";
    readonly text: string;
  }

  /** Image content block. */
  interface ImageContent {
    readonly type: "image";
    readonly image: string;
  }

  /** A custom message sent through the session. */
  interface CustomMessage<T = unknown> {
    readonly customType: string;
    readonly content: string | (TextContent | ImageContent)[];
    readonly display: boolean;
    readonly details?: T;
  }

  /** Autocomplete item for command argument completion. */
  interface AutocompleteItem {
    readonly label: string;
    readonly value?: string;
    readonly detail?: string;
    readonly kind?: string;
  }

  /** Source information attached to registered extension items. */
  interface SourceInfo {
    readonly extensionPath: string;
  }

  /** Provenance metadata attached to a Pi skill inventory record. */
  export interface SkillSourceInfo {
    readonly path?: string;
    readonly source?: string;
    readonly scope?: "user" | "project" | "temporary";
    readonly origin?: "package" | "top-level";
    readonly baseDir?: string;
  }

  /** Dialog options shared by select/confirm/input. */
  interface ExtensionUIDialogOptions {
    readonly signal?: AbortSignal;
    readonly timeout?: number;
    readonly blockedKind?: NonNullable<ProgramStatus["kind"]>;
  }

  /* ===================================================================== */
  /* Core extension types                                                  */
  /* ===================================================================== */

  /** Pi runtime mode. */
  export type ExtensionMode = "tui" | "rpc" | "json" | "print";

  /** Context passed to extension event handlers. */
  export interface ExtensionContext {
    /** UI methods for user interaction */
    ui: ExtensionUIContext;
    /** Current run mode. */
    mode: ExtensionMode;
    /** Whether dialog-capable UI is available */
    hasUI: boolean;
    /** Current working directory */
    cwd: string;
    /** Whether project-local trust is active for this context. */
    isProjectTrusted(): boolean;
    /** The current abort signal, or undefined when the agent is not streaming. */
    signal: AbortSignal | undefined;
  }

  /** Extended context for command handlers. */
  export interface ExtensionCommandContext extends ExtensionContext {
    /** Get the current base system-prompt construction options. */
    getSystemPromptOptions(): BuildSystemPromptOptions;
    /** Wait for the agent to finish streaming */
    waitForIdle(): Promise<void>;
    /** Start a new session, optionally with initialization. */
    newSession(options?: {
      readonly parentSession?: string;
    }): Promise<{ readonly cancelled: boolean }>;
    /** Fork from a specific entry, creating a new session file. */
    fork(
      entryId: string,
      options?: {
        readonly position?: "before" | "at";
      },
    ): Promise<{ readonly cancelled: boolean }>;
    /** Navigate to a different point in the session tree. */
    navigateTree(
      targetId: string,
      options?: {
        readonly summarize?: boolean;
        readonly customInstructions?: string;
        readonly replaceInstructions?: boolean;
        readonly label?: string;
      },
    ): Promise<{ readonly cancelled: boolean }>;
    /** Switch to a different session file. */
    switchSession(
      sessionPath: string,
      options?: {
        readonly withSession?: (ctx: ExtensionCommandContext) => Promise<void>;
      },
    ): Promise<{ readonly cancelled: boolean }>;
    /** Reload extensions, skills, prompts, themes, and context files. */
    reload(): Promise<void>;
  }

  /** Extension factory function — the entry point of a Pi extension. */
  export type ExtensionFactory = (pi: ExtensionAPI) => void | Promise<void>;

  /* ===================================================================== */
  /* UI context                                                            */
  /* ===================================================================== */

  /**
   * UI context for extensions to request interactive UI.
   *
   * Parameter types are intentionally `unknown`: this project consumes
   * `ctx.ui` through `PiUiAdapter`, which calls every primitive through a
   * `(...args: unknown[]) => unknown` signature. The real Pi API declares
   * precise parameter types (`title: string`, `options: string[]`, etc.);
   * they are omitted here only to stay assignable to the adapter's narrow
   * consumption type without using `any`.
   */
  export interface ExtensionUIContext {
    /** Show a selector and return the user's choice. */
    select(
      title: string,
      options: string[],
      opts?: { blockedKind?: NonNullable<ProgramStatus["kind"]> },
    ): Promise<string | undefined>;
    /** Show a confirmation dialog. */
    confirm(
      title: string,
      message: string,
      opts?: { blockedKind?: NonNullable<ProgramStatus["kind"]> },
    ): Promise<boolean>;
    /** Show a text input dialog. */
    input(
      title: string,
      placeholder?: string,
      opts?: { blockedKind?: NonNullable<ProgramStatus["kind"]> },
    ): Promise<string | undefined>;
    /** Show a multi-line editor for text editing. */
    editor(title: string, prefill?: string): Promise<string | undefined>;
    /** Show a notification to the user. */
    notify(message: string, type?: "info" | "warning" | "error"): void;
    /** Listen to raw terminal input (interactive mode only). */
    onTerminalInput(
      handler: (
        data: string,
      ) => { consume?: boolean; data?: string } | undefined,
    ): () => void;
    /** Set status text in the footer/status bar. */
    setStatus(key: string, text: string | undefined): void;
    /** Set the working/loading message shown during streaming. */
    setWorkingMessage(message?: string): void;
    /** Show or hide the built-in interactive working loader row during streaming. */
    setWorkingVisible(visible: boolean): void;
    /** Set the terminal window/tab title. */
    setTitle(title: string): void;
    /** Paste text into the editor. */
    pasteToEditor(text: string): void;
    /** Set the text in the core input editor. */
    setEditorText(text: string): void;
    /** Get the current text from the core input editor. */
    getEditorText(): string;
    /** Get the current theme for styling. */
    readonly theme: Theme;
  }

  /* ===================================================================== */
  /* Events                                                                */
  /* ===================================================================== */

  /** Fired when a session is started, loaded, or reloaded. */
  export interface SessionStartEvent {
    readonly type: "session_start";
    /** Why this session start happened. */
    readonly reason: "startup" | "reload" | "new" | "resume" | "fork";
    /** Previously active session file. */
    readonly previousSessionFile?: string;
  }

  /** Fired before an extension runtime is torn down due to quit, reload, or session replacement. */
  export interface SessionShutdownEvent {
    readonly type: "session_shutdown";
    readonly reason: "quit" | "reload" | "new" | "resume" | "fork";
    /** Destination session file when shutting down due to session replacement. */
    readonly targetSessionFile?: string;
  }

  /** Base for before_agent_start events. */
  interface BeforeAgentStartEventBase {
    readonly type: "before_agent_start";
    /** The current system prompt, rendered from systemPromptOptions and earlier handler changes. */
    readonly systemPrompt: string;
    /** Mutable prompt sections. Later handlers observe mutations made by earlier handlers. */
    systemPromptOptions: NormalizedBuildSystemPromptOptions;
  }

  /** A run started by a submitted prompt, RPC prompt, or `pi.sendUserMessage()`. */
  export interface BeforeAgentStartUserEvent extends BeforeAgentStartEventBase {
    readonly messageType: "user";
    /** The raw user prompt text (after expansion). */
    readonly prompt: string;
    /** Images attached to the user prompt, if any. */
    readonly images?: readonly ImageContent[];
  }

  /** A run started by `pi.sendMessage(..., { triggerTurn: true })` while idle. */
  export interface BeforeAgentStartCustomEvent extends BeforeAgentStartEventBase {
    readonly messageType: "custom";
    /** The custom message that starts the run. */
    readonly message: CustomMessage;
  }

  /** Fired before a run starts from a user message or an idle custom message with `triggerTurn`. */
  export type BeforeAgentStartEvent =
    BeforeAgentStartUserEvent | BeforeAgentStartCustomEvent;

  /** Result from before_agent_start event handler. */
  export interface BeforeAgentStartEventResult {
    /** Replace the complete system prompt for this turn. */
    readonly systemPrompt?: string;
  }

  /** Mutable prompt sections. */
  export interface NormalizedBuildSystemPromptOptions {
    /** Mutable prompt sections. */
    sections: Record<string, string>;
  }

  /* ===================================================================== */
  /* Commands                                                              */
  /* ===================================================================== */

  /** A registered command. */
  export interface RegisteredCommand {
    readonly name: string;
    readonly sourceInfo: SourceInfo;
    readonly description?: string;
    readonly getArgumentCompletions?: (
      argumentPrefix: unknown,
    ) => AutocompleteItem[] | null | Promise<AutocompleteItem[] | null>;
    readonly handler: (args: unknown, ctx: ExtensionCommandContext) => void;
  }

  /* ===================================================================== */
  /* Extension API                                                         */
  /* ===================================================================== */

  /** Shared event bus for extension communication. */
  export interface EventBus {
    // Minimal surface: the project does not use the event bus directly.
  }

  /** ExtensionAPI passed to extension factory functions. */
  export interface ExtensionAPI {
    on(
      event: "session_start",
      handler: (event: SessionStartEvent, ctx: ExtensionContext) => void,
    ): () => void;
    on(
      event: "before_agent_start",
      handler: (event: BeforeAgentStartEvent, ctx: ExtensionContext) => void,
    ): () => void;
    on(
      event: "session_shutdown",
      handler: (event: SessionShutdownEvent, ctx: ExtensionContext) => void,
    ): () => void;
    /** Register a custom command with an options object (real Pi API). */
    registerCommand(
      name: string,
      options: Omit<RegisteredCommand, "name" | "sourceInfo">,
    ): void;
    /** Shared event bus for extension communication. */
    readonly events: EventBus;
  }

  /* ===================================================================== */
  /* Tools                                                                 */
  /* ===================================================================== */

  /** TypeBox schema marker. */
  interface TSchema {}

  /** Static type inferred from a TypeBox schema. */
  type Static<T extends TSchema> = unknown;

  /** Tool result. */
  interface AgentToolResult<TDetails = unknown> {
    readonly isError: boolean;
    readonly content: readonly {
      readonly type: string;
      readonly text?: string;
    }[];
    readonly details?: TDetails;
  }

  /** Tool update callback. */
  type AgentToolUpdateCallback<TDetails = unknown> = (update: {
    readonly details?: TDetails;
  }) => void;

  /** A registered agent tool. */
  interface AgentTool {
    readonly name: string;
  }

  /** Tool execution context passed to tool `execute()`. */
  interface ExtensionToolContext extends ExtensionContext {
    /** Tools `executeTool` can call. */
    readonly tools: readonly AgentTool[];
  }

  /** Tool definition for registerTool(). */
  export interface ToolDefinition<
    TParams extends TSchema = TSchema,
    TDetails = unknown,
    TState = unknown,
  > {
    /** Tool name (used in LLM tool calls) */
    readonly name: string;
    /** Human-readable label for UI */
    readonly label: string;
    /** Description for LLM */
    readonly description: string;
    /** Parameter schema (TypeBox) */
    readonly parameters: TParams;
    /** Execute the tool. */
    execute(
      toolCallId: string,
      params: Static<TParams>,
      signal: AbortSignal | undefined,
      onUpdate: AgentToolUpdateCallback<TDetails> | undefined,
      ctx: ExtensionToolContext,
    ): Promise<AgentToolResult<TDetails>>;
  }

  /* ===================================================================== */
  /* System prompt                                                         */
  /* ===================================================================== */

  /** Pi Skill — part of the real system prompt options contract. */
  export interface PiSkill {
    readonly name: string;
    readonly description: string;
    readonly filePath: string;
    readonly baseDir: string;
    readonly sourceInfo: SkillSourceInfo;
    readonly disableModelInvocation: boolean;
  }

  /** Build system prompt options. */
  interface BuildSystemPromptOptions {
    readonly sections: Record<string, string>;
    /** Working directory. */
    readonly cwd?: string;
    /** Pre-loaded context files. */
    readonly contextFiles?: ReadonlyArray<{
      readonly path: string;
      readonly content: string;
    }>;
    /** Pre-loaded skills. */
    readonly skills?: ReadonlyArray<PiSkill>;
  }

  /** Mutable, collection-complete prompt options exposed to extensions. */
  interface NormalizedBuildSystemPromptOptions {
    /** Mutable prompt sections. */
    sections: Record<string, string>;
    /** Working directory. */
    cwd: string;
    /** Pre-loaded context files. */
    contextFiles: Array<{
      path: string;
      content: string;
    }>;
    /** Pre-loaded skills. */
    skills: PiSkill[];
  }

  /* ===================================================================== */
  /* Runtime helpers                                                       */
  /* ===================================================================== */

  /** Get the agent config directory. */
  export declare function getAgentDir(): string;
}
