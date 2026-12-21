import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Skill } from "../../../domain/entities/skill.ts";
import type { AutoLoaderConfig } from "../../../application/ports/config-repository.port.ts";
import type { ConfigRepositoryPort } from "../../../application/ports/config-repository.port.ts";
import type { InteractionPort } from "../../../application/ports/interaction.port.ts";
import type { LoggerPort } from "../../../application/ports/logger.port.ts";
import type { MatchRule } from "../../../domain/value-objects/match-rule.ts";
import type { PromptInjectorPort } from "../../../application/ports/prompt-injector.port.ts";
import type { MatchContext } from "../../../application/services/match-evaluator.ts";
import { MatchEvaluator } from "../../../application/services/match-evaluator.ts";
import type { ResolvedSkill } from "../../../application/use-cases/resolve-skills.ts";
import { DiscoverSkills } from "../../../application/use-cases/discover-skills.ts";
import { InitializeConfiguration } from "../../../application/use-cases/initialize-configuration.ts";
import { LoadSkills } from "../../../application/use-cases/load-skills.ts";
import { ManageSkillPolicy } from "../../../application/use-cases/manage-skill-policy.ts";
import { ResolveSkills } from "../../../application/use-cases/resolve-skills.ts";
import { skillIdToString } from "../../../domain/value-objects/skill-id.ts";
import { isEmptyMatchRule } from "../../../domain/value-objects/match-rule.ts";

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
  private projectTrust: boolean;

  constructor(
    private readonly projectTrustBox: { trusted: boolean },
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
    this.projectTrust = projectTrustBox.trusted;
  }

  /** Current project trust, captured at `session_start` from `ctx.isProjectTrusted()`. */
  isProjectTrusted(): boolean {
    return this.projectTrust;
  }

  /** Builds an `InteractionPort` from the `ctx.ui` of the current invocation. */
  private uiFor(ctx: ExtensionContext): InteractionPort {
    return this.createInteraction(ctx);
  }

  async handleSessionStart(ctx: ExtensionContext): Promise<void> {
    this.projectTrust = ctx.isProjectTrusted();
    this.projectTrustBox.trusted = this.projectTrust;
    this.logger.debug("session_start: project trust =", this.projectTrust);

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
  ): Promise<void> {
    const e = event as unknown as
      | {
          readonly systemPromptOptions?: {
            readonly skills?: readonly unknown[];
            readonly sections?: unknown;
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
    // Bind first so `loadSkills` (which calls `injector.inject`) can inject.
    this.injector.bindSections(sections);

    const resolved = await this.resolveSkills.execute();
    const matchContext = this.extractMatchContext(e, ctx);
    const selected = resolved
      .filter((resolution) => this.isSelected(resolution, matchContext))
      .map((resolution) => resolution.skill);

    await this.loadSkills.execute(selected, (skill) => {
      const resolution = resolved.find(
        (r) =>
          skillIdToString(r.skill.identity) === skillIdToString(skill.identity),
      );
      return resolution?.reason ?? `activated via ${skill.policy} policy`;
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
    const cfg = await this.config.read();
    if (cfg.onboarding.completed || cfg.onboarding.dismissed) {
      return;
    }
    await this.runOnboarding(ctx, false);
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
        const skills = await this.discoverSkills.execute();
        const next: AutoLoaderConfig = { ...cfg, skills: { ...cfg.skills } };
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
        const skills = await this.discoverSkills.execute();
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
        const skills = await this.discoverSkills.execute();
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
        const skills = await this.discoverSkills.execute();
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
        const skills = await this.discoverSkills.execute();
        const skill = await this.selectSkill(ctx, skills);
        if (!skill) {
          return;
        }
        const policy = await this.selectActivationPolicy(ctx);
        if (!policy) {
          return;
        }
        await this.manageSkillPolicy.execute(skill.identity, policy);
        interaction.notify({
          message: `skill-autoloader: ${skill.name} → ${policy}`,
          kind: "info",
        });
        break;
      }
      case "match": {
        const skills = await this.discoverSkills.execute();
        const skill = await this.selectSkill(ctx, skills);
        if (!skill) {
          return;
        }
        const current = JSON.stringify(skill.matchRule ?? null, null, 2);
        const edited = await interaction.editor({
          prompt: "Match rule (JSON):",
          defaultValue: current,
        });
        if (edited === null) {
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
        if (!isValidMatchRule(rule)) {
          interaction.notify({
            message:
              "skill-autoloader: invalid match rule shape — previous config unchanged",
            kind: "error",
          });
          return;
        }
        const currentCfg = await this.config.read();
        const key = skillIdToString(skill.identity);
        const configuredPolicy =
          currentCfg.skills[key]?.policy ?? currentCfg.defaultPolicy;
        await this.manageSkillPolicy.execute(
          skill.identity,
          configuredPolicy,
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
        const next: AutoLoaderConfig = { ...cfg, defaultPolicy: policy };
        await this.config.write(next);
        interaction.notify({
          message: `skill-autoloader: default policy set to ${policy}`,
          kind: "info",
        });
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
          } | null;
        }
      | undefined;

    const prompt = this.extractPrompt(e ?? {});
    const sections = e?.systemPromptOptions?.sections;
    const contextRoot = ctx?.cwd;
    // The real Pi `before_agent_start` contract carries no file lists on the
    // event (`referencedFiles` / `contextFilePaths` do not exist). Context
    // paths are anchored at the working directory when system prompt options
    // are present; nothing else references files on this event.
    const contextFilePaths =
      sections !== undefined && contextRoot !== undefined ? [contextRoot] : [];
    return {
      prompt,
      referencedFiles: [],
      contextFilePaths,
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
    const chosen = await interaction.select<Skill>({
      items: skills.map((skill) => ({
        label: skill.identity.name,
        value: skill,
      })),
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
 * Validate a parsed match rule value without throwing on the config. Returns
 * false for anything that is not a well-formed `MatchRule` (S6).
 */
function isValidMatchRule(rule: unknown): rule is MatchRule {
  if (!isPlainObject(rule)) {
    return false;
  }
  const record = rule as Record<string, unknown>;
  if (record.mode !== "any" && record.mode !== "all") {
    return false;
  }
  for (const category of ["promptTerms", "extensions", "pathGlobs"]) {
    const value = record[category];
    if (value !== undefined && !isStringArray(value)) {
      return false;
    }
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every((item): item is string => typeof item === "string")
  );
}
