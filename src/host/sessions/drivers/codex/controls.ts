/**
 * The session controls, in the tool's own words, built from what the tool
 * reports at run time: its model list (with each model's reasoning efforts)
 * and its effective configuration. Approval policy and sandbox are two
 * separate controls with the tool's exact values; they are never merged.
 *
 * Careful default: `untrusted` (the tool asks before running any command it
 * does not consider known-safe) with the `workspace-write` sandbox (writes
 * stay inside the project). The person's own configuration never widens it:
 * a session only leaves this pair when its controls say so.
 *
 * Persistent is Codex's mode for long-running work. To its app-server it is a value of the
 * reasoning effort, `persistent`, and nothing else: no flag and no goal to set
 * (`ReasoningEffort` in the protocol of 0.179.0; in the tool's public source, tag
 * rust-v0.179.0, `persistent_execution_enabled` in codex-rs/features/src/lib.rs is that one
 * comparison). Its own interface switches it as a mode beside the levels and holds the level
 * while it is on ("Reasoning effort is fixed while Persistent mode is active",
 * learn.chatgpt.com/codex/long-running-work, read 2026-12-21), so here it is the effort
 * control's one option that is a mode (`ControlOption.mode`), under Codex's own word.
 */

import type { ControlOption, SessionControl } from '../../../../shared/sessions.ts';
import {
  APPROVAL_POLICIES,
  type ApprovalPolicy,
  type Model,
  SANDBOX_MODES,
  type SandboxMode,
} from './protocol.ts';
import type { CodexStrings } from './strings.ts';

export const CONTROL = {
  model: 'model',
  effort: 'effort',
  approvalPolicy: 'approvalPolicy',
  sandbox: 'sandbox',
} as const;

/** The value of Codex's reasoning effort that is its Persistent mode. */
export const PERSISTENT = 'persistent';
/** Codex's reserve model: its own interface never offers Persistent with it. */
const RESERVE_MODEL = 'gpt-reserve';

export const CAREFUL_APPROVAL: ApprovalPolicy = 'untrusted';
export const CAREFUL_SANDBOX: SandboxMode = 'workspace-write';

const APPROVAL_RISK: Readonly<Record<ApprovalPolicy, ControlOption['risk']>> = {
  untrusted: 'none',
  'on-request': 'elevated',
  never: 'unrestricted',
};

const SANDBOX_RISK: Readonly<Record<SandboxMode, ControlOption['risk']>> = {
  'read-only': 'none',
  'workspace-write': 'none',
  'danger-full-access': 'unrestricted',
};

/** What the tool would use when nothing is chosen, from its effective configuration. */
export interface ToolDefaults {
  readonly model: string | null;
  readonly effort: string | null;
}

/** The values a session runs with, every control resolved. */
export interface ResolvedValues {
  readonly model: string;
  readonly effort: string | null;
  readonly approvalPolicy: ApprovalPolicy;
  readonly sandbox: SandboxMode;
}

function option(
  id: string,
  label: string,
  hint: string | null,
  risk: ControlOption['risk'] = 'none',
): ControlOption {
  return { id, label, hint, risk, group: null, unavailable: null };
}

/** Models the person can pick: the visible ones, plus a hidden one their configuration selects. */
export function pickableModels(models: readonly Model[], defaults: ToolDefaults): Model[] {
  return models.filter((model) => !model.hidden || model.model === defaults.model);
}

function defaultModel(models: readonly Model[], defaults: ToolDefaults): Model | null {
  const pickable = pickableModels(models, defaults);
  return (
    pickable.find((model) => model.model === defaults.model) ??
    pickable.find((model) => model.isDefault) ??
    pickable[0] ??
    null
  );
}

/**
 * Whether Codex offers Persistent with a model: one of the models a person picks from, not its
 * reserve model, that lists `persistent` among its reasoning efforts. The rule is the tool's
 * own (`supports_persistent` in codex-rs/tui/src/model_catalog.rs, tag rust-v0.179.0). It has
 * to be kept here: the app-server refuses nothing (0.179.0 starts a thread with `persistent`
 * on a model that does not list it, and keeps it through a change of model).
 */
export function offersPersistent(model: Model): boolean {
  return (
    !model.hidden &&
    model.model !== RESERVE_MODEL &&
    model.supportedReasoningEfforts.some((entry) => entry.reasoningEffort === PERSISTENT)
  );
}

/** A model's reasoning efforts that are levels: every one it lists but the mode. */
export function levelsOf(model: Model): Model['supportedReasoningEfforts'] {
  return model.supportedReasoningEfforts.filter((entry) => entry.reasoningEffort !== PERSISTENT);
}

function isApproval(value: string | undefined): value is ApprovalPolicy {
  return value !== undefined && (APPROVAL_POLICIES as readonly string[]).includes(value);
}

function isSandbox(value: string | undefined): value is SandboxMode {
  return value !== undefined && (SANDBOX_MODES as readonly string[]).includes(value);
}

/**
 * Resolves the chosen values against the tool's lists; anything unknown falls back to its
 * default. Persistent is only ever a choice: it holds for a model that offers it and is never
 * a default, whatever the tool's configuration or its list says, so a session runs in it only
 * when its own controls ask for it. Asked for with a model that does not offer it, the effort
 * falls back to that model's level.
 */
export function resolveValues(
  models: readonly Model[],
  defaults: ToolDefaults,
  values: Readonly<Record<string, string>>,
): ResolvedValues | null {
  const pickable = pickableModels(models, defaults);
  const fallback = defaultModel(models, defaults);
  const chosen = pickable.find((model) => model.model === values[CONTROL.model]) ?? fallback;
  if (!chosen) return null;
  const efforts = levelsOf(chosen).map((entry) => entry.reasoningEffort);
  const wantedEffort = values[CONTROL.effort];
  const effort =
    efforts.length === 0
      ? null
      : wantedEffort === PERSISTENT && offersPersistent(chosen)
        ? PERSISTENT
        : wantedEffort !== undefined && efforts.includes(wantedEffort)
          ? wantedEffort
          : defaults.effort !== null && efforts.includes(defaults.effort)
            ? defaults.effort
            : efforts.includes(chosen.defaultReasoningEffort)
              ? chosen.defaultReasoningEffort
              : (efforts[0] ?? null);
  const approval = values[CONTROL.approvalPolicy];
  const sandbox = values[CONTROL.sandbox];
  return {
    model: chosen.model,
    effort,
    approvalPolicy: isApproval(approval) ? approval : CAREFUL_APPROVAL,
    sandbox: isSandbox(sandbox) ? sandbox : CAREFUL_SANDBOX,
  };
}

/** The controls' names, in the interface language. */
export type ControlWords = Pick<
  CodexStrings,
  'model' | 'reasoningEffort' | 'approvalPolicy' | 'sandbox'
>;

export function buildControls(
  models: readonly Model[],
  defaults: ToolDefaults,
  values: Readonly<Record<string, string>>,
  words: ControlWords,
): SessionControl[] {
  const resolved = resolveValues(models, defaults, values);
  const controls: SessionControl[] = [];
  const fallback = defaultModel(models, defaults);
  if (resolved && fallback) {
    const pickable = pickableModels(models, defaults);
    controls.push({
      id: CONTROL.model,
      role: 'model',
      label: words.model,
      options: pickable.map((model) => option(model.model, model.displayName, model.description)),
      value: resolved.model,
      defaultValue: fallback.model,
      applies: 'nextTurn',
    });
    const chosen = pickable.find((model) => model.model === resolved.model);
    // The tool's own order: its levels, and its mode where it offers it.
    const efforts =
      chosen === undefined
        ? []
        : offersPersistent(chosen)
          ? chosen.supportedReasoningEfforts
          : levelsOf(chosen);
    if (resolved.effort !== null && efforts.length > 0 && chosen) {
      const modelDefault = resolveValues(models, defaults, { [CONTROL.model]: chosen.model });
      controls.push({
        id: CONTROL.effort,
        role: 'effort',
        label: words.reasoningEffort,
        options: efforts.map((entry) => {
          const level = option(entry.reasoningEffort, entry.reasoningEffort, entry.description);
          return entry.reasoningEffort === PERSISTENT ? { ...level, mode: true as const } : level;
        }),
        value: resolved.effort,
        defaultValue: modelDefault?.effort ?? resolved.effort,
        applies: 'nextTurn',
      });
    }
  }
  controls.push({
    id: CONTROL.approvalPolicy,
    role: 'access',
    label: words.approvalPolicy,
    options: APPROVAL_POLICIES.map((policy) => option(policy, policy, null, APPROVAL_RISK[policy])),
    value: resolved?.approvalPolicy ?? CAREFUL_APPROVAL,
    defaultValue: CAREFUL_APPROVAL,
    applies: 'nextTurn',
  });
  controls.push({
    id: CONTROL.sandbox,
    role: 'access',
    label: words.sandbox,
    options: SANDBOX_MODES.map((mode) => option(mode, mode, null, SANDBOX_RISK[mode])),
    value: resolved?.sandbox ?? CAREFUL_SANDBOX,
    defaultValue: CAREFUL_SANDBOX,
    applies: 'nextTurn',
  });
  return controls;
}
