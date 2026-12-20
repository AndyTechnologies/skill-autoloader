import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * LifecycleHandler — coordinates session_start / before_agent_start /
 * session_shutdown through the application use cases.
 */
export class LifecycleHandler {
  handleSessionStart(_ctx: ExtensionContext): Promise<void> {
    return Promise.resolve();
  }

  handleBeforeAgentStart(_ctx: ExtensionContext): Promise<void> {
    return Promise.resolve();
  }

  handleSessionShutdown?(_ctx: ExtensionContext): Promise<void> {
    return Promise.resolve();
  }
}
