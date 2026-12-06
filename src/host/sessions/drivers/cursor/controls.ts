/**
 * Cursor's controls, in Cursor's words, from the installed agent: its models
 * as `agent models` lists them for the account (an id `--model` takes and a
 * display name), its modes as its agent protocol names them (Agent, Plan,
 * Ask), and whether the agent asks before what its own settings do not allow
 * or runs everything (`--force`, which Cursor's help calls "Run Everything").
 *
 * The model is chosen when the process starts (`--model`): changing it over
 * the agent protocol would change Cursor's own default model, for every other
 * use of Cursor too. So a new model starts a new process that loads the
 * conversation by its id.
 */

import type { ControlOption, SessionControl } from '../../../../shared/sessions.ts';
import type { ConfigOption } from '../acp/protocol.ts';
import { optionValues } from '../acp/session.ts';
import type { CursorStrings } from './strings.ts';

export const CONTROL = {
  model: 'model',
  mode: 'mode',
  permissionMode: 'permissionMode',
} as const;

/** Cursor's config option ids over its agent protocol, for the controls set there. */
export const CONFIG_IDS: Readonly<Record<string, string>> = { mode: 'mode' };

/**
 * Cursor's modes, as its agent protocol names them in a session's `mode`
 * option (Cursor 2026.09.02): what a live session reports replaces them.
 */
export const MODES: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'agent', label: 'Agent' },
  { id: 'plan', label: 'Plan' },
  { id: 'ask', label: 'Ask' },
];
export const DEFAULT_MODE = 'agent';

/** `ask`: Cursor's default, asking first. `force`: `--force`, Cursor's "Run Everything". */
export const PERMISSION_MODES = ['ask', 'force'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];
export const CAREFUL_MODE: PermissionMode = 'ask';
/** Cursor's own name for `--force` (its help: "--yolo  Alias for --force (Run Everything)"). */
export const RUN_EVERYTHING = 'Run everything';

export interface CursorModel {
  /** What `--model` takes. */
  readonly id: string;
  readonly name: string;
  readonly current: boolean;
  readonly isDefault: boolean;
}

export interface CursorCatalog {
  readonly models: readonly CursorModel[];
  /** Mode names a live session reported, by mode id. */
  readonly modeLabels: Readonly<Record<string, string>>;
}

/** What `agent models` printed: the account's models, or that it is not signed in. */
export type ModelListing =
  | { readonly kind: 'models'; readonly models: CursorModel[] }
  | { readonly kind: 'signedOut' }
  | { readonly kind: 'failed'; readonly detail: string };

// biome-ignore lint/suspicious/noControlCharactersInRegex: the terminal colors Cursor prints.
const ANSI = /\u001b\[[0-9;]*m/g;
const SIGNED_OUT = /authentication required|not (signed|logged) in/i;

/**
 * Reads `agent models`: one model per line, `<id> - <name>`, with
 * `(current, default)` after the ones that are, between a heading and a tip.
 */
export function parseModels(stdout: string, stderr = '', code = 0): ModelListing {
  const text = `${stdout}\n${stderr}`.replace(ANSI, '').replace(/\r/g, '');
  if (SIGNED_OUT.test(text)) return { kind: 'signedOut' };
  const models: CursorModel[] = [];
  for (const raw of stdout.replace(ANSI, '').replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (line === '' || /^available models$/i.test(line) || /^tip:/i.test(line)) continue;
    if (/^no models available/i.test(line)) continue;
    const match =
      /^(\S+)(?:\s+-\s+(.*?))?(?:\s+\(((?:current|default)(?:,\s*(?:current|default))?)\))?$/.exec(
        line,
      );
    if (!match?.[1]) continue;
    const marks = match[3] ?? '';
    models.push({
      id: match[1],
      name: match[2]?.trim() || match[1],
      current: /current/.test(marks),
      isDefault: /default/.test(marks),
    });
  }
  if (models.length === 0 && code !== 0) {
    return { kind: 'failed', detail: text.trim().split('\n').at(-1) ?? '' };
  }
  return { kind: 'models', models };
}

export function isPermissionMode(value: string | undefined): value is PermissionMode {
  return value !== undefined && (PERMISSION_MODES as readonly string[]).includes(value);
}

function option(
  id: string,
  label: string,
  hint: string | null,
  risk: ControlOption['risk'] = 'none',
): ControlOption {
  return { id, label, hint, risk, group: null, unavailable: null };
}

function defaultModel(catalog: CursorCatalog): CursorModel | null {
  return (
    catalog.models.find((model) => model.current) ??
    catalog.models.find((model) => model.isDefault) ??
    catalog.models[0] ??
    null
  );
}

/** The values a session runs with: unknown or stale values fall back to Cursor's own. */
export function resolveValues(
  catalog: CursorCatalog | null,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const permission = values[CONTROL.permissionMode];
  out[CONTROL.permissionMode] = isPermissionMode(permission) ? permission : CAREFUL_MODE;
  const mode = values[CONTROL.mode];
  out[CONTROL.mode] = MODES.some((entry) => entry.id === mode) ? (mode as string) : DEFAULT_MODE;
  const model =
    catalog?.models.find((entry) => entry.id === values[CONTROL.model]) ??
    (catalog ? defaultModel(catalog) : null);
  if (model) out[CONTROL.model] = model.id;
  return out;
}

/** The arguments of Cursor's agent before `acp`, for these values. */
export function launchArgs(values: Readonly<Record<string, string>>): string[] {
  const model = values[CONTROL.model];
  return [
    ...(model ? ['--model', model] : []),
    ...(values[CONTROL.permissionMode] === 'force' ? ['--force'] : []),
  ];
}

export function buildControls(
  catalog: CursorCatalog | null,
  values: Readonly<Record<string, string>>,
  words: CursorStrings,
): SessionControl[] {
  const resolved = resolveValues(catalog, values);
  const controls: SessionControl[] = [];
  const fallback = catalog ? defaultModel(catalog) : null;
  if (catalog && fallback && resolved.model) {
    controls.push({
      id: CONTROL.model,
      role: 'model',
      label: words.model,
      options: catalog.models.map((model) => option(model.id, model.name, null)),
      value: resolved.model,
      defaultValue: fallback.id,
      applies: 'nextTurn',
    });
  }
  controls.push({
    id: CONTROL.mode,
    role: 'other',
    label: words.mode,
    options: MODES.map((mode) => option(mode.id, catalog?.modeLabels[mode.id] ?? mode.label, null)),
    value: resolved.mode ?? DEFAULT_MODE,
    defaultValue: DEFAULT_MODE,
    applies: 'now',
  });
  controls.push({
    id: CONTROL.permissionMode,
    role: 'access',
    label: words.permissions,
    options: [
      option('ask', words.askFirst, words.askFirstHint),
      option('force', RUN_EVERYTHING, words.runEverythingHint, 'unrestricted'),
    ],
    value: resolved.permissionMode ?? CAREFUL_MODE,
    defaultValue: CAREFUL_MODE,
    applies: 'nextTurn',
  });
  return controls;
}

/** The mode names a live session reported. */
export function learnModes(
  catalog: CursorCatalog | null,
  options: readonly ConfigOption[],
): CursorCatalog | null {
  if (catalog === null) return null;
  const mode = options.find((entry) => entry.id === CONFIG_IDS.mode);
  if (!mode) return catalog;
  const modeLabels: Record<string, string> = { ...catalog.modeLabels };
  for (const entry of optionValues(mode)) {
    if (entry.name.trim() !== '') modeLabels[entry.value] = entry.name;
  }
  return { ...catalog, modeLabels };
}
