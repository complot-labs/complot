import type { ControlOption, SessionControl } from '../../../../shared/sessions';
import type { ClaudeStrings } from './strings';

/**
 * What the installed Claude Code offers: its models (from the tool at run
 * time, exact names), each model's effort levels, and its permission modes as
 * its `--help` spells them. Cached per version; never holds account data.
 */
export interface CatalogModel {
  /** The full model id the tool resolves to; what the app sends. */
  readonly id: string;
  readonly label: string;
  readonly hint: string | null;
  readonly efforts: readonly string[];
  readonly supportsAuto: boolean;
}

export interface Catalog {
  readonly version: string;
  readonly models: readonly CatalogModel[];
  /** The model the tool uses when none is named. */
  readonly defaultModel: string | null;
  /** The model for short one-shot writing: the smallest the tool lists. */
  readonly writerModel: string | null;
  readonly modes: readonly string[];
}

/** The person's Claude Code settings that shape the controls. */
export interface ToolSettings {
  /** Bypass mode is neither switched off nor still unconfirmed in the tool's own settings. */
  readonly bypassAllowed: boolean;
  readonly autoDisabled: boolean;
  /** Effort saved in the tool's settings, per model id, then the general one. */
  readonly effortByModel: Readonly<Record<string, string>>;
  readonly effort: string | null;
}

export const NO_TOOL_SETTINGS: ToolSettings = {
  bypassAllowed: false,
  autoDisabled: false,
  effortByModel: {},
  effort: null,
};

/** Modes as this SDK names them, for when `--help` cannot be read. */
const SDK_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'];

/** `--permission-mode` choices exactly as the installed version prints them. */
export function parseModes(help: string): string[] {
  const at = help.indexOf('--permission-mode');
  if (at < 0) return [];
  const tail = help.slice(at, at + 600);
  const open = tail.indexOf('(choices:');
  const close = tail.indexOf(')', open);
  if (open < 0 || close < 0) return [];
  return [...tail.slice(open, close).matchAll(/"([A-Za-z]+)"/g)].map((match) => match[1] ?? '');
}

interface InitModel {
  readonly value?: unknown;
  readonly resolvedModel?: unknown;
  readonly displayName?: unknown;
  readonly description?: unknown;
  readonly supportsEffort?: unknown;
  readonly supportedEffortLevels?: unknown;
  readonly supportsAutoMode?: unknown;
}

/**
 * The model list the tool reported at start. Its "default" row only says
 * which model is used when none is named; it is not offered as a model.
 */
export function catalogFrom(version: string, models: readonly InitModel[], modes: string[]) {
  const rows: CatalogModel[] = [];
  let defaultModel: string | null = null;
  let writerModel: string | null = null;
  for (const model of models) {
    const alias = typeof model.value === 'string' ? model.value : null;
    const resolved = typeof model.resolvedModel === 'string' ? model.resolvedModel : alias;
    const label = typeof model.displayName === 'string' ? model.displayName : resolved;
    if (resolved === null || label === null) continue;
    if (alias === 'default') {
      defaultModel = resolved;
      continue;
    }
    if (rows.some((row) => row.id === resolved)) continue;
    const efforts =
      model.supportsEffort === true && Array.isArray(model.supportedEffortLevels)
        ? model.supportedEffortLevels.filter((level): level is string => typeof level === 'string')
        : [];
    rows.push({
      id: resolved,
      label,
      hint: typeof model.description === 'string' ? model.description : null,
      efforts,
      supportsAuto: model.supportsAutoMode === true,
    });
    if (alias === 'haiku') writerModel = resolved;
  }
  writerModel ??= rows.find((row) => /haiku/i.test(row.label))?.id ?? null;
  return {
    version,
    models: rows,
    defaultModel: defaultModel ?? rows[0]?.id ?? null,
    writerModel,
    modes: modes.length > 0 ? modes : SDK_MODES,
  } satisfies Catalog;
}

/** The ask-first mode, as the installed version spells it. */
export function carefulMode(catalog: Catalog | null): string {
  const modes = catalog?.modes ?? SDK_MODES;
  return modes.includes('manual') ? 'manual' : 'default';
}

/** The mode name the SDK takes: the ask-first mode has two spellings. */
export function sdkMode(mode: string): string {
  return mode === 'manual' ? 'default' : mode;
}

/** A mode the stream reports, in the installed version's spelling. */
export function modeName(catalog: Catalog | null, mode: string): string {
  return mode === 'default' ? carefulMode(catalog) : mode;
}

/** Every mode the app knows; one a later version adds is not here, and its risk is not known. */
const MODE_RISK: Readonly<Record<string, ControlOption['risk']>> = {
  manual: 'none',
  default: 'none',
  plan: 'none',
  // Refuses what was not allowed beforehand.
  dontAsk: 'none',
  acceptEdits: 'elevated',
  auto: 'elevated',
  bypassPermissions: 'unrestricted',
};

function option(
  id: string,
  label: string,
  extra: Partial<Pick<ControlOption, 'hint' | 'risk' | 'riskUnknown' | 'unavailable'>> = {},
): ControlOption {
  return {
    id,
    label,
    hint: extra.hint ?? null,
    risk: extra.risk ?? 'none',
    ...(extra.riskUnknown === true ? { riskUnknown: true } : {}),
    group: null,
    unavailable: extra.unavailable ?? null,
  };
}

function effortDefault(model: CatalogModel, settings: ToolSettings): string {
  const saved = settings.effortByModel[model.id] ?? settings.effort;
  if (saved !== null && model.efforts.includes(saved)) return saved;
  if (model.efforts.includes('high')) return 'high';
  return model.efforts[Math.floor(model.efforts.length / 2)] ?? '';
}

/** The tool's controls for these values: Model, Effort (when the model has it), Permission mode. */
export function controlsFor(
  catalog: Catalog | null,
  settings: ToolSettings,
  values: Readonly<Record<string, string>>,
  strings: ClaudeStrings,
): SessionControl[] {
  const controls: SessionControl[] = [];
  let model: CatalogModel | undefined;
  if (catalog !== null && catalog.models.length > 0) {
    const fallback =
      catalog.models.find((row) => row.id === catalog.defaultModel) ?? catalog.models[0];
    model = catalog.models.find((row) => row.id === values.model) ?? fallback;
    controls.push({
      id: 'model',
      role: 'model',
      label: strings.model,
      options: catalog.models.map((row) => option(row.id, row.label, { hint: row.hint })),
      value: model?.id ?? '',
      defaultValue: fallback?.id ?? '',
      applies: 'now',
    });
    if (model !== undefined && model.efforts.length > 0) {
      const defaultValue = effortDefault(model, settings);
      const value =
        values.effort !== undefined && model.efforts.includes(values.effort)
          ? values.effort
          : defaultValue;
      controls.push({
        id: 'effort',
        role: 'effort',
        label: strings.effort,
        options: model.efforts.map((level) => option(level, level)),
        value,
        defaultValue,
        applies: 'now',
      });
    }
  }

  const careful = carefulMode(catalog);
  const modes = (catalog?.modes ?? SDK_MODES).filter(
    (mode) => mode !== 'bypassPermissions' || settings.bypassAllowed,
  );
  const options = modes.map((mode) => {
    let unavailable: string | null = null;
    if (mode === 'auto') {
      if (settings.autoDisabled) unavailable = strings.autoOff;
      else if (model !== undefined && !model.supportsAuto) unavailable = strings.autoModel;
    }
    const risk = Object.hasOwn(MODE_RISK, mode) ? MODE_RISK[mode] : undefined;
    return option(mode, mode, {
      ...(risk === undefined ? { riskUnknown: true } : { risk }),
      unavailable,
    });
  });
  const requested = options.find((entry) => entry.id === values.permissionMode);
  controls.push({
    id: 'permissionMode',
    role: 'access',
    label: strings.permissionMode,
    options,
    value: requested !== undefined && requested.unavailable === null ? requested.id : careful,
    defaultValue: careful,
    applies: 'now',
  });
  return controls;
}

/** Reads the settings that shape the controls out of the tool's merged settings. */
export function toolSettingsFrom(effective: Record<string, unknown> | null): ToolSettings {
  if (effective === null) return NO_TOOL_SETTINGS;
  const permissions = (effective.permissions ?? {}) as Record<string, unknown>;
  const effortByModel: Record<string, string> = {};
  const perModel = effective.modelSettings;
  if (typeof perModel === 'object' && perModel !== null) {
    for (const [id, entry] of Object.entries(perModel as Record<string, unknown>)) {
      const level = (entry as { effortLevel?: unknown } | null)?.effortLevel;
      if (typeof level === 'string') effortByModel[id] = level;
    }
  }
  return {
    bypassAllowed:
      permissions.disableBypassPermissionsMode !== 'disable' &&
      effective.skipDangerousModePermissionPrompt === true,
    autoDisabled:
      effective.disableAutoMode === 'disable' || permissions.disableAutoMode === 'disable',
    effortByModel,
    effort: typeof effective.effortLevel === 'string' ? effective.effortLevel : null,
  };
}
