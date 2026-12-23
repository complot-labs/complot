/**
 * Antigravity's controls, in its words: its models (each with the efforts
 * Antigravity lists for it, so `--model` always gets an exact listed id), and
 * its mode: `request-review` when no `--mode` is given (the name it reports
 * for itself), the `--mode` values this version's help lists, and
 * `--dangerously-skip-permissions`. Every control is a flag of the process,
 * so a change applies from the next turn, in a new process that resumes the
 * conversation.
 */

import type { ControlOption, SessionControl } from '../../../../shared/sessions.ts';
import { type AgyFeatures, type AgyModel, families, type ModelFamily } from './catalog.ts';

export const CONTROL = {
  model: 'model',
  effort: 'effort',
  permissionMode: 'permissionMode',
} as const;

/** What Antigravity calls the mode it runs in without `--mode`. */
export const DEFAULT_MODE = 'request-review';
export const SKIP_PERMISSIONS = 'dangerously-skip-permissions';

export interface AgyCatalog {
  readonly features: AgyFeatures;
  readonly models: readonly AgyModel[];
  /** Modes Antigravity refused for this account, with its own words. */
  readonly unavailable: Readonly<Record<string, string>>;
}

export interface ControlWords {
  readonly model: string;
  readonly mode: string;
  readonly effort: string;
  readonly requestReviewHint: string;
}

function option(
  id: string,
  label: string,
  hint: string | null,
  extra: Partial<ControlOption> = {},
): ControlOption {
  return { id, label, hint, risk: 'none', group: null, unavailable: null, ...extra };
}

/** The modes this version offers, the default first. */
export function modeIds(features: AgyFeatures): string[] {
  const modes = [DEFAULT_MODE, ...features.modes.filter((mode) => mode !== DEFAULT_MODE)];
  if (features.skipPermissions !== null) modes.push(SKIP_PERMISSIONS);
  return modes;
}

/** Modes that run some things without asking, as far as the app knows them. */
const ELEVATED_MODES: readonly string[] = ['accept-edits', 'auto'];

function modeRisk(mode: string): Pick<ControlOption, 'risk' | 'riskUnknown'> {
  if (mode === SKIP_PERMISSIONS) return { risk: 'unrestricted' };
  if (mode === DEFAULT_MODE || mode === 'plan') return { risk: 'none' };
  if (ELEVATED_MODES.includes(mode)) return { risk: 'elevated' };
  // A mode a later version adds: it runs some things without asking, and which is not known.
  return { risk: 'elevated', riskUnknown: true };
}

export function resolveValues(
  catalog: AgyCatalog | null,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const wanted = values[CONTROL.permissionMode];
  const modes = catalog ? modeIds(catalog.features) : [DEFAULT_MODE];
  out[CONTROL.permissionMode] =
    wanted && modes.includes(wanted) && !catalog?.unavailable[wanted] ? wanted : DEFAULT_MODE;
  if (!catalog) return out;
  const all = families(catalog.models, catalog.features.efforts);
  const asked = values[CONTROL.model];
  // A full listed id (`<family>-<effort>`) also picks the effort.
  const direct = catalog.models.find((model) => model.id === asked);
  const family =
    all.find((entry) => entry.id === asked) ??
    all.find((entry) => entry.id === direct?.family) ??
    all[0];
  if (!family) return out;
  out[CONTROL.model] = family.id;
  if (family.efforts.length > 0) {
    const effort = values[CONTROL.effort] ?? direct?.effort ?? undefined;
    out[CONTROL.effort] =
      effort && family.efforts.some((entry) => entry.id === effort)
        ? effort
        : (family.firstEffort ?? family.efforts[0]?.id ?? '');
  }
  return out;
}

/** The exact `--model` id for resolved values, or null to leave Antigravity's own choice. */
export function modelId(
  catalog: AgyCatalog | null,
  resolved: Readonly<Record<string, string>>,
): string | null {
  if (!catalog) return null;
  const family = families(catalog.models, catalog.features.efforts).find(
    (entry) => entry.id === resolved[CONTROL.model],
  );
  if (!family) return null;
  if (family.efforts.length === 0) return family.id;
  return family.efforts.find((entry) => entry.id === resolved[CONTROL.effort])?.model ?? null;
}

/** The flags for model and mode. */
export function launchArgs(
  catalog: AgyCatalog | null,
  resolved: Readonly<Record<string, string>>,
): string[] {
  const args: string[] = [];
  const model = modelId(catalog, resolved);
  if (model) args.push('--model', model);
  const mode = resolved[CONTROL.permissionMode] ?? DEFAULT_MODE;
  if (mode === SKIP_PERMISSIONS) args.push('--dangerously-skip-permissions');
  else if (mode !== DEFAULT_MODE) args.push('--mode', mode);
  return args;
}

export function buildControls(
  catalog: AgyCatalog | null,
  values: Readonly<Record<string, string>>,
  words: ControlWords,
): SessionControl[] {
  const resolved = resolveValues(catalog, values);
  const controls: SessionControl[] = [];
  if (catalog) {
    const all: ModelFamily[] = families(catalog.models, catalog.features.efforts);
    const first = all[0];
    const family = all.find((entry) => entry.id === resolved[CONTROL.model]);
    if (first && family) {
      controls.push({
        id: CONTROL.model,
        role: 'model',
        label: words.model,
        options: all.map((entry) => option(entry.id, entry.label, null)),
        value: family.id,
        defaultValue: first.id,
        applies: 'nextTurn',
      });
      const effort = resolved[CONTROL.effort];
      if (family.efforts.length > 0 && effort) {
        controls.push({
          id: CONTROL.effort,
          role: 'effort',
          label: words.effort,
          options: family.efforts.map((entry) => option(entry.id, entry.label, null)),
          value: effort,
          defaultValue: family.firstEffort ?? effort,
          applies: 'nextTurn',
        });
      }
    }
  }
  const features = catalog?.features ?? null;
  const modes = features ? modeIds(features) : [DEFAULT_MODE];
  controls.push({
    id: CONTROL.permissionMode,
    role: 'access',
    label: words.mode,
    options: modes.map((mode) =>
      option(
        mode,
        mode,
        mode === DEFAULT_MODE
          ? words.requestReviewHint
          : mode === SKIP_PERMISSIONS
            ? (features?.skipPermissions ?? null)
            : null,
        { ...modeRisk(mode), unavailable: catalog?.unavailable[mode] ?? null },
      ),
    ),
    value: resolved[CONTROL.permissionMode] ?? DEFAULT_MODE,
    defaultValue: DEFAULT_MODE,
    applies: 'nextTurn',
  });
  return controls;
}
