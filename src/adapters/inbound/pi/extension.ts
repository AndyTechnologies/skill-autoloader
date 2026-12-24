import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container } from "../../../bootstrap/container.ts";

/**
 * Extension factory — the entry point Pi loads from `package.json`
 * `"pi.extensions"`. It builds the Container, which registers the
 * `session_start` / `before_agent_start` lifecycle hooks and the
 * `/skill-autoloader` command with real handlers.
 */
export default function createSkillAutoloaderExtension(pi: ExtensionAPI): void {
  // Initialization runs before any command context exists, so there is no
  // `ctx.ui` to notify through (UI lives on the command context, not on
  // `ExtensionAPI`). Errors propagate to Pi instead of being swallowed.
  const container = new Container(pi);
  container.build();
}
