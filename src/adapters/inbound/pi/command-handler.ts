/**
 * CommandHandler — parses `/skill-autoloader` subcommands and arguments.
 *
 * Subcommands: setup, list, status, reset, diagnostics.
 */
export type SkillAutoloaderCommand =
  "setup" | "list" | "status" | "reset" | "diagnostics";

export interface ParsedCommand {
  readonly command: SkillAutoloaderCommand;
  readonly args: readonly string[];
}

export class CommandHandler {
  parse(args: readonly string[]): ParsedCommand | null {
    if (args.length === 0) {
      return { command: "list", args: [] };
    }
    const [raw, ...rest] = args;
    switch (raw) {
      case "setup":
      case "list":
      case "status":
      case "reset":
      case "diagnostics":
        return { command: raw, args: rest };
      default:
        return null;
    }
  }
}
