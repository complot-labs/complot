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

function isApproval(value: string | undefined): value is ApprovalPolicy {
  return value !== undefined && (APPROVAL_POLICIES as readonly string[]).includes(value);
}

function isSandbox(value: string | undefined): value is SandboxMode {
  return value !== undefined && (SANDBOX_MODES as readonly string[]).includes(value);
}

/** Resolves the chosen values against the tool's lists; anything unknown falls back to its default. */
export function resolveValues(
  models: readonly Model[],
  defaults: ToolDefaults,
  values: Readonly<Record<string, string>>,
): ResolvedValues | null {
  const pickable = pickableModels(models, defaults);
  const fallback = defaultModel(models, defaults);
  const chosen = pickable.find((model) => model.model === values[CONTROL.model]) ?? fallback;
  if (!chosen) return null;
  const efforts = chosen.supportedReasoningEfforts.map((entry) => entry.reasoningEffort);
  const wantedEffort = values[CONTROL.effort];
  const effort =
    efforts.length === 0
      ? null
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
    const efforts = chosen?.supportedReasoningEfforts ?? [];
    if (resolved.effort !== null && efforts.length > 0 && chosen) {
      const modelDefault = resolveValues(models, defaults, { [CONTROL.model]: chosen.model });
      controls.push({
        id: CONTROL.effort,
        role: 'effort',
        label: words.reasoningEffort,
        options: efforts.map((entry) =>
          option(entry.reasoningEffort, entry.reasoningEffort, entry.description),
        ),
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
