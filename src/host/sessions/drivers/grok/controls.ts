/**
 * Grok's controls, in Grok's words, from what the installed agent reports at
 * run time: its model list with each model's reasoning efforts (announced at
 * `initialize` and in `_x.ai/models/update`), and its permission modes as its
 * agent protocol exposes them (ask by default; auto-review and always-approve
 * through the session's `_meta`).
 */

import type { ControlOption, SessionControl } from '../../../../shared/sessions.ts';
import { isRecord } from '../acp/protocol.ts';
import type { GrokStrings } from './strings.ts';

export const CONTROL = {
  model: 'model',
  effort: 'effort',
  permissionMode: 'permissionMode',
} as const;

/** Grok's config option ids for the controls it reports itself. */
export const CONFIG_IDS: Readonly<Record<string, string>> = {
  model: 'model',
  effort: 'reasoning_effort',
};

/**
 * The permission modes the agent protocol can start a session in.
 *
 * Grok does not report its modes over the agent protocol (a session's
 * settings say `permission_mode: null`); they are written here from the
 * installed tool itself (1.0.96). Its own settings name `permission_mode`
 * "Permission mode" with the values `ask` "Ask", `auto` "Auto-review" and
 * `always-approve` "Always approve" (plus `default`, "currently equivalent
 * to Ask"); its guide says `grok agent` starts in ask mode, and the session's
 * `_meta` (`autoMode`, `yoloMode`) switches to the other two.
 *
 * The values `grok --help` lists for `--permission-mode` (default,
 * acceptEdits, auto, dontAsk, bypassPermissions, plan) belong to the
 * interactive and print routes, as compatibility aliases (its guide: those
 * names "have no grok equivalent"); none of them reaches an agent session, so
 * none is offered here.
 */
export const PERMISSION_MODES = ['ask', 'auto', 'always-approve'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];
export const CAREFUL_MODE: PermissionMode = 'ask';

/** Grok's names for its modes, as its own settings write them. */
export const MODE_LABEL: Readonly<Record<PermissionMode, string>> = {
  ask: 'Ask',
  auto: 'Auto-review',
  'always-approve': 'Always approve',
};

/**
 * What each mode does to asking, in Grok's terms: Auto-review lets a
 * classifier approve safe tools ("dangerous actions may still prompt or
 * deny"); Always approve "skips all permission prompts".
 */
export const MODE_RISK: Readonly<Record<PermissionMode, ControlOption['risk']>> = {
  ask: 'none',
  auto: 'elevated',
  'always-approve': 'unrestricted',
};

export interface GrokEffort {
  readonly id: string;
  readonly label: string;
  readonly description: string | null;
  readonly isDefault: boolean;
}

export interface GrokModel {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly efforts: readonly GrokEffort[];
  readonly contextTokens: number | null;
}

export interface GrokCatalog {
  readonly currentModelId: string | null;
  readonly models: readonly GrokModel[];
  /** Labels the agent gave its config options in a session, when one was seen. */
  readonly labels: Readonly<Record<string, string>>;
}

function parseEffort(value: unknown): GrokEffort | null {
  if (!isRecord(value)) return null;
  const id =
    typeof value.value === 'string' ? value.value : typeof value.id === 'string' ? value.id : null;
  if (id === null) return null;
  return {
    id,
    label: typeof value.label === 'string' ? value.label : id,
    description: typeof value.description === 'string' ? value.description : null,
    isDefault: value.default === true,
  };
}

/** Reads a `modelState` (from `initialize`'s `_meta`) or an `_x.ai/models/update`. */
export function parseModelState(value: unknown): Omit<GrokCatalog, 'labels'> | null {
  if (!isRecord(value) || !Array.isArray(value.availableModels)) return null;
  const models: GrokModel[] = [];
  for (const entry of value.availableModels) {
    if (!isRecord(entry) || typeof entry.modelId !== 'string') continue;
    const meta = isRecord(entry._meta) ? entry._meta : {};
    const efforts =
      meta.supportsReasoningEffort === true && Array.isArray(meta.reasoningEfforts)
        ? meta.reasoningEfforts
            .map(parseEffort)
            .filter((effort): effort is GrokEffort => effort !== null)
        : [];
    models.push({
      id: entry.modelId,
      name: typeof entry.name === 'string' ? entry.name : entry.modelId,
      description: typeof entry.description === 'string' ? entry.description : null,
      efforts,
      contextTokens: typeof meta.totalContextTokens === 'number' ? meta.totalContextTokens : null,
    });
  }
  if (models.length === 0) return null;
  return {
    currentModelId: typeof value.currentModelId === 'string' ? value.currentModelId : null,
    models,
  };
}

function option(
  id: string,
  label: string,
  hint: string | null,
  risk: ControlOption['risk'] = 'none',
): ControlOption {
  return { id, label, hint, risk, group: null, unavailable: null };
}

function defaultModel(catalog: GrokCatalog): GrokModel | null {
  return (
    catalog.models.find((model) => model.id === catalog.currentModelId) ?? catalog.models[0] ?? null
  );
}

function defaultEffort(model: GrokModel): GrokEffort | null {
  return model.efforts.find((effort) => effort.isDefault) ?? model.efforts[0] ?? null;
}

export function isPermissionMode(value: string | undefined): value is PermissionMode {
  return value !== undefined && (PERMISSION_MODES as readonly string[]).includes(value);
}

/** The values a session runs with: unknown or stale values fall back to the tool's defaults. */
export function resolveValues(
  catalog: GrokCatalog | null,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const mode = values[CONTROL.permissionMode];
  out[CONTROL.permissionMode] = isPermissionMode(mode) ? mode : CAREFUL_MODE;
  if (!catalog) return out;
  const model =
    catalog.models.find((entry) => entry.id === values[CONTROL.model]) ?? defaultModel(catalog);
  if (!model) return out;
  out[CONTROL.model] = model.id;
  const wanted = values[CONTROL.effort];
  const effort = model.efforts.find((entry) => entry.id === wanted) ?? defaultEffort(model);
  if (effort) out[CONTROL.effort] = effort.id;
  return out;
}

/** The controls' names, in the interface language. */
export type ControlWords = Pick<GrokStrings, 'model' | 'reasoningEffort' | 'permissionMode'>;

export function buildControls(
  catalog: GrokCatalog | null,
  values: Readonly<Record<string, string>>,
  words: ControlWords,
  /**
   * Grok names its options in English in a session ("Model", "Reasoning Effort"): its own
   * label is used when the interface is in English too, the interface's word otherwise.
   */
  toolLabels: boolean,
): SessionControl[] {
  const resolved = resolveValues(catalog, values);
  const named = (key: string, ours: string): string =>
    (toolLabels ? catalog?.labels[key] : undefined) ?? ours;
  const controls: SessionControl[] = [];
  const fallback = catalog ? defaultModel(catalog) : null;
  if (catalog && fallback && resolved.model) {
    controls.push({
      id: CONTROL.model,
      role: 'model',
      label: named('model', words.model),
      options: catalog.models.map((model) => option(model.id, model.name, model.description)),
      value: resolved.model,
      defaultValue: fallback.id,
      applies: 'now',
    });
    const model = catalog.models.find((entry) => entry.id === resolved.model);
    const chosenDefault = model ? defaultEffort(model) : null;
    if (model && chosenDefault && resolved.effort) {
      controls.push({
        id: CONTROL.effort,
        role: 'effort',
        label: named('reasoning_effort', words.reasoningEffort),
        options: model.efforts.map((effort) => option(effort.id, effort.label, effort.description)),
        value: resolved.effort,
        defaultValue: chosenDefault.id,
        applies: 'now',
      });
    }
  }
  controls.push({
    id: CONTROL.permissionMode,
    role: 'access',
    label: words.permissionMode,
    options: PERMISSION_MODES.map((mode) => option(mode, MODE_LABEL[mode], null, MODE_RISK[mode])),
    value: resolved.permissionMode ?? CAREFUL_MODE,
    defaultValue: CAREFUL_MODE,
    applies: 'nextTurn',
  });
  return controls;
}

/** The session `_meta` for a permission mode. Both flags are always sent, so always-approve is on only when chosen. */
export function modeMeta(mode: PermissionMode): { yoloMode: boolean; autoMode: boolean } {
  return { yoloMode: mode === 'always-approve', autoMode: mode === 'auto' };
}
