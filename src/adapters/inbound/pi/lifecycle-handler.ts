import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolve as resolvePath, isAbsolute } from "node:path";
import type { Skill } from "../../../domain/entities/skill.ts";
import type { AutoLoaderConfig } from "../../../application/ports/config-repository.port.ts";
import type { ConfigRepositoryPort } from "../../../application/ports/config-repository.port.ts";
import type { InteractionPort } from "../../../application/ports/interaction.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import type { MatchRule } from "../../../domain/value-objects/match-rule.ts";
import type { PromptInjectorPort } from "../../../application/ports/prompt-injector.port.ts";
import type { MatchContext } from "../../../application/services/match-evaluator.ts";
import {
  MatchEvaluator,
  PathOps,
} from "../../../application/services/match-evaluator.ts";
import type { ResolvedSkill } from "../../../application/use-cases/resolve-skills.ts";
import type { PiInventorySkill } from "../../../application/ports/skill-catalog.port.ts";
import { DiscoverSkills } from "../../../application/use-cases/discover-skills.ts";
import { InitializeConfiguration } from "../../../application/use-cases/initialize-configuration.ts";
import { LoadSkills } from "../../../application/use-cases/load-skills.ts";
import { ManageSkillPolicy } from "../../../application/use-cases/manage-skill-policy.ts";
import { ResolveSkills } from "../../../application/use-cases/resolve-skills.ts";
import { skillIdToString } from "../../../domain/value-objects/skill-id.ts";
import {
  isEmptyMatchRule,
  validateMatchRule,
} from "../../../domain/value-objects/match-rule.ts";

/**
 * Onboarding choices offered when no configuration exists yet (S9).
 */
type OnboardingChoice = "configure" | "defaults" | "later";

/**
 * Main skill-management menu options (S9).
 */
type ManagementChoice =
  "view" | "search" | "details" | "policy" | "match" | "bulk" | "done";

/**
 * LifecycleHandler — coordinates `session_start`, `before_agent_start` and
 * `session_shutdown` through the application use cases.
 *
 * `handleSessionStart` captures project trust and initializes configuration,
 * then offers onboarding in interactive hosts. `handleBeforeAgentStart` runs
 * discover → resolve → match-evaluate → load → inject. `handleSessionShutdown`
 * is a no-op: this composition holds no closable resources (S11).
 *
 * All UI goes through `InteractionPort` (ctx.ui primitives only). The port is
 * built from `ctx.ui` on every invocation (`createInteraction`), never from a
 * stored `pi.ui` (which does not exist on the real `ExtensionAPI`). On error
 * an operation is treated as cancelled and never throws.
 */
export class LifecycleHandler {
  private readonly matchEvaluator: MatchEvaluator;

  constructor(
    private readonly initializeConfiguration: InitializeConfiguration,
    private readonly discoverSkills: DiscoverSkills,
    private readonly resolveSkills: ResolveSkills,
    private readonly loadSkills: LoadSkills,
    private readonly manageSkillPolicy: ManageSkillPolicy,
    private readonly injector: PromptInjectorPort,
    private readonly createInteraction: (
      ctx: ExtensionContext,
    ) => InteractionPort,
    matchEvaluator: MatchEvaluator,
    private readonly config: ConfigRepositoryPort,
    private readonly logger: LoggerPort,
  ) {
    this.matchEvaluator = matchEvaluator;
  }

  /** Builds an `InteractionPort` from the `ctx.ui` of the current invocation. */
  private uiFor(ctx: ExtensionContext): InteractionPort {
    return this.createInteraction(ctx);
  }

  async handleSessionStart(ctx: ExtensionContext): Promise<void> {
    // R3: project trust is read per-invocation from ctx, not stored in a
    // shared box. No cross-invocation state is kept.
    this.logger.debug("session_start: project trust =", ctx.isProjectTrusted());

    try {
      await this.initializeConfiguration.execute();
    } catch (err) {
      // Un error de configuración no debe detener el ciclo de vida de Pi:
      // se loggedura y se continúa con el resto del arranque.
      this.logger.error(
        "session_start: configuration initialization failed; continuing",
        err,
      );
    }
    await this.maybeOnboard(ctx);
  }

  async handleBeforeAgentStart(
    event: unknown,
    ctx?: ExtensionContext,
    piSkills?: readonly PiInventorySkill[],
    isProjectTrusted?: () => boolean,
  ): Promise<void> {
    const e = event as unknown as
      | {
          readonly systemPromptOptions?: {
            readonly skills?: readonly unknown[];
            readonly sections?: unknown;
            readonly contextFiles?: unknown;
          } | null;
        }
      | undefined;

    const sections = e?.systemPromptOptions?.sections as
      Record<string, string> | undefined;
    if (sections === undefined) {
      this.logger.warn(
        "before_agent_start: no system prompt options; skills not injected",
      );
      return;
    }
    // R3: sections passed per-invocation to injector.inject() — no bindSections.

    // R1: piSkills passed per-invocation to discoverSkills — no shared inventory.
    const trusted = isProjectTrusted ? isProjectTrusted() : false;

    let resolved: readonly ResolvedSkill[] = [];
    try {
      // P2.4: configuration errors (corrupt JSON, future version, etc.) must
      // not fail the agent start. Log and continue with no skills selected.
      resolved = await this.resolveSkills.execute(
        undefined,
        ctx?.cwd,
        piSkills,
        () => trusted,
      );
    } catch (err) {
      this.logger.error(
        "before_agent_start: skill resolution failed; continuing without skills",
        err,
      );
    }
    const matchContext = this.extractMatchContext(e, ctx);
    const selected = resolved
      .filter((resolution) => this.isSelected(resolution, matchContext))
      .map((resolution) => resolution.skill);

    await this.loadSkills.execute(sections, selected, (skill) => {
      const resolution = resolved.find(
        (r) =>
          skillIdToString(r.skill.identity) === skillIdToString(skill.identity),
      );
      // P2.1: propagate the *resolved* effective policy, not the discovery
      // default (skill.policy). resolution?.policy carries the policy that
      // ResolveSkills actually determined (configured > default).
      const reason =
        resolution?.reason ?? `activated via ${skill.policy} policy`;
      return { reason, effectivePolicy: resolution?.policy ?? skill.policy };
    });
  }

  async handleSessionShutdown(_ctx: ExtensionContext): Promise<void> {
    // No closable resources (no watchers, servers, processes, timers). No-op (S11).
  }

  async handleSetup(ctx: ExtensionContext): Promise<void> {
    const interaction = this.uiFor(ctx);
    if (!this.isInteractiveHost(ctx)) {
      interaction.notify({
        message:
          "skill-autoloader: setup is only available in interactive hosts (tui, or rpc with GENTLE_SHELL_INTERACTIVE_HOST=1)",
        kind: "warn",
      });
      return;
    }
    await this.runOnboarding(ctx, true);
  }

  /* ------------------------------------------------------------------ */
  /* private: onboarding */
  /* ------------------------------------------------------------------ */

  private async maybeOnboard(ctx: ExtensionContext): Promise<void> {
    if (!this.isInteractiveHost(ctx)) {
      return;
    }
    try {
      const cfg = await this.config.read();
      if (cfg.onboarding.completed || cfg.onboarding.dismissed) {
        return;
      }
      await this.runOnboarding(ctx, false);
    } catch (err) {
      // Config errors (corrupt JSON, missing, partially-invalid) must not stop
      // the lifecycle. Log and continue without onboarding.
      this.logger.error(
        "maybeOnboard: configuration read failed; continuing without onboarding",
        err,
      );
    }
  }

  private async runOnboarding(
    ctx: ExtensionContext,
    forced: boolean,
  ): Promise<void> {
    const interaction = this.uiFor(ctx);
    const choice = await interaction.select<OnboardingChoice>({
      items: [
        { label: "Configure skills", value: "configure" },
        { label: "Use recommended defaults", value: "defaults" },
        { label: "Configure later", value: "later" },
      ],
      prompt:
        "skill-autoloader: configure how skills are activated for this project?",
    });
    // Cancelled: leave everything unchanged, no partial changes saved.
    if (choice === null) {
      return;
    }

    try {
      const cfg = await this.config.read();
      switch (choice) {
        case "configure": {
          await this.openManagementMenu(ctx, cfg);
          const current = await this.config.read();
          await this.config.write({
            ...current,
            onboarding: { completed: true, dismissed: false },
          });
          break;
        }
        case "defaults": {
          const skills = await this.discoverSkills.execute(ctx.cwd);
          // P1.8: read current config just before writing to avoid overwriting
          // concurrent changes. Only add new skills; preserve existing ones.
          const currentCfg = await this.config.read();
          const next: AutoLoaderConfig = {
            ...currentCfg,
            skills: { ...currentCfg.skills },
          };
          for (const skill of skills) {
            const key = skillIdToString(skill.identity);
            if (next.skills[key] === undefined) {
              next.skills[key] = { identity: key, policy: "optional" };
            }
          }
          await this.config.write(next);
          await this.openManagementMenu(ctx, next);
          const current = await this.config.read();
          await this.config.write({
            ...current,
            onboarding: { completed: true, dismissed: false },
          });
          break;
        }
        case "later": {
          await this.config.write({
            ...cfg,
            onboarding: { completed: false, dismissed: true },
          });
          this.logger.debug("onboarding: dismissed by user");
          break;
        }
      }
    } catch (err) {
      // Config errors must not crash the onboarding flow.
      this.logger.error(
        "runOnboarding: configuration read/write failed; continuing",
        err,
      );
    }
  }

  /* ------------------------------------------------------------------ */
  /* private: skill management menu */
  /* ------------------------------------------------------------------ */

  private async openManagementMenu(
    ctx: ExtensionContext,
    cfg: AutoLoaderConfig,
  ): Promise<void> {
    const interaction = this.uiFor(ctx);
    for (;;) {
      const choice = await interaction.select<ManagementChoice>({
        items: [
          { label: "View skills", value: "view" },
          { label: "Search skills", value: "search" },
          { label: "Skill details", value: "details" },
          { label: "Change policy", value: "policy" },
          { label: "Edit match rule", value: "match" },
          { label: "Set bulk default policy", value: "bulk" },
          { label: "Done", value: "done" },
        ],
        prompt: "skill-autoloader: skill management",
      });
      if (choice === null || choice === "done") {
        return;
      }
      await this.handleManagementChoice(ctx, cfg, choice);
    }
  }

  private async handleManagementChoice(
    ctx: ExtensionContext,
    cfg: AutoLoaderConfig,
    choice: Exclude<ManagementChoice, "done">,
  ): Promise<void> {
    const interaction = this.uiFor(ctx);
    switch (choice) {
      case "view": {
        const skills = await this.discoverSkills.execute(ctx.cwd);
        interaction.notify({
          message: `skill-autoloader: ${skills.length} skill(s) discovered`,
          kind: "info",
        });
        break;
      }
      case "search": {
        const term = await interaction.input({
          prompt: "Search skills by name:",
        });
        if (term === null) {
          return;
        }
        const skills = await this.discoverSkills.execute(ctx.cwd);
        const filtered = skills.filter((s) =>
          s.name.toLowerCase().includes(term.toLowerCase()),
        );
        interaction.notify({
          message: `skill-autoloader: ${filtered.length} skill(s) match "${term}"`,
          kind: "info",
        });
        break;
      }
      case "details": {
        const skills = await this.discoverSkills.execute(ctx.cwd);
        const skill = await this.selectSkill(ctx, skills);
        if (!skill) {
          return;
        }
        interaction.notify({
          message: `skill-autoloader: ${skill.name} — ${skill.description ?? ""} [${skill.origin}] ${skill.skillMdPath}`,
          kind: "info",
        });
        break;
      }
      case "policy": {
        const skills = await this.discoverSkills.execute(ctx.cwd);
        const skill = await this.selectSkill(ctx, skills);
        if (!skill) {
          return;
        }
        const policy = await this.selectActivationPolicy(ctx);
        if (!policy) {
          return;
        }
        try {
          await this.manageSkillPolicy.execute(skill.identity, policy);
          interaction.notify({
            message: `skill-autoloader: ${skill.name} → ${policy}`,
            kind: "info",
          });
        } catch (err) {
          this.logger.error(
            "handleManagementChoice: policy update failed; continuing",
            err,
          );
          interaction.notify({
            message:
              "skill-autoloader: failed to update skill policy; configuration error",
            kind: "error",
          });
        }
        break;
      }
      case "match": {
        const skills = await this.discoverSkills.execute(ctx.cwd);
        const skill = await this.selectSkill(ctx, skills);
        if (!skill) {
          return;
        }
        // P1.7: use the persisted match rule as the editor prefill, not the
        // discovery object's matchRule (which may be stale or absent).
        const current = await this.config.read();
        const key = skillIdToString(skill.identity);
        const persistedRule = current.skills[key]?.matchRule;
        const defaultValue = JSON.stringify(persistedRule ?? null, null, 2);
        const edited = await interaction.editor({
          prompt: "Match rule (JSON):",
          defaultValue,
        });
        if (edited === null) {
          // ODD-06: null means the user wants to delete the Match Rule.
          // Confirm explicitly so cancellation is not confused with deletion.
          const confirmDelete = await interaction.confirm({
            prompt: `Delete Match Rule for "${skill.name}"?`,
            defaultValue: false,
          });
          if (confirmDelete) {
            await this.manageSkillPolicy.updateMatchRule(
              skill.identity,
              undefined,
              true,
            );
            interaction.notify({
              message: `skill-autoloader: match rule deleted for ${skill.name}`,
              kind: "info",
            });
          }
          return;
        }
        let rule: unknown;
        try {
          rule = JSON.parse(edited);
        } catch {
          interaction.notify({
            message:
              "skill-autoloader: invalid match rule JSON — previous config unchanged",
            kind: "error",
          });
          return;
        }
        // P1.2: use centralized validation — throws on malformed rules.
        try {
          validateMatchRule(rule);
        } catch {
          interaction.notify({
            message:
              "skill-autoloader: invalid match rule shape — previous config unchanged",
            kind: "error",
          });
          return;
        }
        // ODD-06: update only the MatchRule, preserving the current policy
        // (which may have changed while the editor was open).
        await this.manageSkillPolicy.updateMatchRule(
          skill.identity,
          rule as MatchRule,
        );
        interaction.notify({
          message: `skill-autoloader: match rule updated for ${skill.name}`,
          kind: "info",
        });
        break;
      }
      case "bulk": {
        const policy = await this.selectActivationPolicy(ctx);
        if (!policy) {
          return;
        }
        try {
          // P1.8: read current config just before writing, so concurrent
          // changes are not lost. Only defaultPolicy changes; individual skills
          // are preserved.
          const currentCfg = await this.config.read();
          const next: AutoLoaderConfig = {
            ...currentCfg,
            defaultPolicy: policy,
          };
          await this.config.write(next);
          interaction.notify({
            message: `skill-autoloader: default policy set to ${policy}`,
            kind: "info",
          });
        } catch (err) {
          // Config errors must not crash the management menu.
          this.logger.error(
            "handleManagementChoice: bulk policy update failed; continuing",
            err,
          );
          interaction.notify({
            message:
              "skill-autoloader: failed to update default policy; configuration error",
            kind: "error",
          });
        }
        break;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* private: selection & helpers */
  /* ------------------------------------------------------------------ */

  private isSelected(
    resolution: ResolvedSkill,
    matchContext: MatchContext,
  ): boolean {
    if (resolution.policy === "disabled") {
      return false;
    }
    if (resolution.policy === "always") {
      return true;
    }
    if (resolution.policy === "match") {
      const rule = resolution.matchRule;
      if (!rule || isEmptyMatchRule(rule)) {
        return false;
      }
      return this.matchEvaluator.evaluate(rule, matchContext);
    }
    // `optional` is not auto-selected.
    return false;
  }

  private extractMatchContext(
    event: unknown,
    ctx?: ExtensionContext,
  ): MatchContext {
    const e = event as unknown as
      | {
          readonly prompt?: unknown;
          readonly messageType?: unknown;
          readonly message?: unknown;
          readonly systemPromptOptions?: {
            readonly sections?: Record<string, string> | null;
            readonly contextFiles?: ReadonlyArray<{
              readonly path: string;
              readonly content: string;
            }> | null;
          } | null;
        }
      | undefined;

    const prompt = this.extractPrompt(e ?? {});
    const contextRoot = ctx?.cwd ?? "";
    const contextFiles = e?.systemPromptOptions?.contextFiles ?? [];
    // `contextFilePaths`: paths from `systemPromptOptions.contextFiles`,
    // normalized to absolute paths. P1.1: resolve cf.path correctly.
    // - Absolute cf.path → used as-is (never mangled by contextRoot).
    // - Relative cf.path + non-empty contextRoot (cwd) → resolve(contextRoot, cf.path).
    // - Relative cf.path + no contextRoot → resolve against process cwd.
    const contextFilePaths: string[] = [];
    for (const cf of contextFiles) {
      // ODD-01: resolve context file paths with platform-consistent semantics
      // so Windows paths (C:\...) work correctly on every OS.
      const ops = PathOps.for(contextRoot);
      let resolved: string;
      if (ops.isAbsolutePath(cf.path)) {
        resolved = cf.path;
      } else if (contextRoot) {
        resolved = ops.resolvePath(contextRoot, cf.path);
      } else {
        resolved = ops.resolvePath(cf.path);
      }
      contextFilePaths.push(resolved);
    }
    return {
      prompt,
      referencedFiles: [],
      contextFilePaths,
      projectRoot: ctx?.cwd ?? undefined,
    };
  }

  /**
   * Reads the prompt text from the real Pi event shape: `prompt` for user
   * events, `message` content for custom events, otherwise the system prompt
   * options content. Never relies on properties outside the contract.
   */
  private extractPrompt(event: {
    readonly prompt?: unknown;
    readonly message?: unknown;
    readonly messageType?: unknown;
    readonly systemPromptOptions?: {
      readonly sections?: Record<string, string> | null;
    } | null;
  }): string {
    if (typeof event.prompt === "string") {
      return event.prompt;
    }
    // Custom events (`messageType: "custom"`) carry the message that started
    // the run.
    const message = event.message;
    if (typeof message === "string") {
      return message;
    }
    if (
      message !== null &&
      typeof message === "object" &&
      "content" in message
    ) {
      const content = (message as { readonly content: unknown }).content;
      if (typeof content === "string") {
        return content;
      }
      if (Array.isArray(content)) {
        return content
          .filter(
            (
              block,
            ): block is { readonly type: "text"; readonly text: string } =>
              block !== null &&
              typeof block === "object" &&
              (block as { readonly type?: unknown }).type === "text" &&
              typeof (block as { readonly text?: unknown }).text === "string",
          )
          .map((block) => block.text)
          .join("\n");
      }
    }
    // Fall back to the rendered system prompt options content.
    const sections = event.systemPromptOptions?.sections;
    if (sections !== null && typeof sections === "object") {
      return Object.values(sections).join("\n");
    }
    return "";
  }

  private isInteractiveHost(ctx: ExtensionContext): boolean {
    if (!ctx.hasUI) {
      return false;
    }
    if (ctx.mode === "tui") {
      return true;
    }
    if (ctx.mode === "rpc") {
      return process.env.GENTLE_SHELL_INTERACTIVE_HOST === "1";
    }
    // "json" and "print" modes have no interactive UI: never open dialogs.
    return false;
  }

  private async selectSkill(
    ctx: ExtensionContext,
    skills: readonly Skill[],
  ): Promise<Skill | null> {
    const interaction = this.uiFor(ctx);
    if (skills.length === 0) {
      interaction.notify({
        message: "skill-autoloader: no skills available",
        kind: "warn",
      });
      return null;
    }
    // P2.1: when skill names collide, include scope/source in the label so
    // each entry is unique. The value is the full Skill object (recovered by
    // identity, not by name lookup), so the selection is unambiguous.
    const nameCounts = new Map<string, number>();
    for (const skill of skills) {
      nameCounts.set(skill.name, (nameCounts.get(skill.name) ?? 0) + 1);
    }
    const chosen = await interaction.select<Skill>({
      items: skills.map((skill) => {
        const label =
          nameCounts.get(skill.name)! > 1
            ? `${skill.name} [${skill.identity.scope}:${skill.identity.source}]`
            : skill.name;
        return { label, value: skill };
      }),
      prompt: "Select a skill:",
    });
    return chosen ?? null;
  }

  private async selectActivationPolicy(
    ctx: ExtensionContext,
  ): Promise<"always" | "match" | "optional" | "disabled" | null> {
    const interaction = this.uiFor(ctx);
    const chosen = await interaction.select<
      "always" | "match" | "optional" | "disabled"
    >({
      items: [
        { label: "Always", value: "always" },
        { label: "Match", value: "match" },
        { label: "Optional", value: "optional" },
        { label: "Disabled", value: "disabled" },
      ],
      prompt: "Select activation policy:",
    });
    return chosen ?? null;
  }
}

/**
 * P1.2: match-rule validation is centralized in
 * `domain/value-objects/match-rule.ts` (`validateMatchRule`). No local
 * duplicate is kept here.
 */
