import type {
  Capability,
  ContextUsage,
  ControlOption,
  ProviderStatus,
  SessionControl,
  ThreadState,
} from '../../../../shared/sessions';
import type { IconName } from '../../../ui/Icon';

/**
 * How a tool's controls become the composer's row. Nothing here reads a
 * label to decide anything and nothing rewrites one: a control is placed by
 * its `role`, an option is colored by its `risk`, and every word shown is the
 * tool's own.
 */

export interface ControlSets {
  readonly model: SessionControl | null;
  /** The tool's effort-like control: it sits inside the model picker under its own noun. */
  readonly effort: SessionControl | null;
  /** One or two for most tools; each stays its own control. */
  readonly access: readonly SessionControl[];
  readonly other: readonly SessionControl[];
}

export function splitControls(controls: readonly SessionControl[]): ControlSets {
  let model: SessionControl | null = null;
  let effort: SessionControl | null = null;
  const access: SessionControl[] = [];
  const other: SessionControl[] = [];
  for (const control of controls) {
    if (control.options.length === 0) continue;
    if (control.role === 'model' && model === null) model = control;
    else if (control.role === 'effort' && effort === null) effort = control;
    else if (control.role === 'access') access.push(control);
    else other.push(control);
  }
  return { model, effort, access, other };
}

export function optionOf(
  control: SessionControl,
  id: string = control.value,
): ControlOption | null {
  return control.options.find((option) => option.id === id) ?? null;
}

/** The current value in the tool's words; the raw value when the tool's list does not carry it. */
export function valueLabel(control: SessionControl): string {
  return optionOf(control)?.label ?? control.value;
}

/**
 * The chosen model as the model chip names it: the tool's name for it, without its context
 * window's size. Every place that names a thread's model reads it here, so one model has one
 * name.
 */
export function chosenModelName(model: SessionControl): string {
  return chipName(valueLabel(model));
}

/** The chosen model's name in a tool's controls; null for a tool with no model control. */
export function modelName(controls: readonly SessionControl[]): string | null {
  const model = splitControls(controls).model;
  return model === null ? null : chosenModelName(model);
}

/** A context window's size as a model's name carries it: "1M", "200K", "1m", "128k". */
const WINDOW_SIZE = String.raw`\d+(?:\.\d+)?\s?[KkMm]`;
/** The size in a bracket or parentheses: "[1m]", "(1M context)", "[context=1m,effort=high]". */
const WINDOW_IN_BRACKETS = new RegExp(
  String.raw`\s*[[(][^\])]*\b${WINDOW_SIZE}\b[^\])]*[\])]`,
  'g',
);
/** The size on its own, with its word or a separator before it: "1M", "· 200K context". */
const WINDOW_ALONE = new RegExp(
  String.raw`\s*(?:[·|]\s*)?\b${WINDOW_SIZE}\b(?:\s*(?:context|ctx|tokens)\b)?`,
  'gi',
);

/**
 * A model's name for the model chip: the name without the size of its context
 * window ("Opus 5.5 1M" → "Opus 5.5"). The chip says which model; how much it
 * holds is not its business. The picker keeps the whole label, where the size
 * may be what tells two entries apart. Parameter counts ("70B") are part of a
 * name and stay.
 */
export function chipName(label: string): string {
  const bare = label.replace(WINDOW_IN_BRACKETS, '').replace(WINDOW_ALONE, '').trim();
  return bare === '' ? label : bare;
}

export type RiskTone = 'warn';

/**
 * The value that stops asking reads in the app's one warning tone, in the pill and in its menu.
 * Every other value is plain ink: its name says what it does.
 */
export function riskTone(risk: ControlOption['risk'] | undefined): RiskTone | undefined {
  return risk === 'unrestricted' ? 'warn' : undefined;
}

export function controlTone(control: SessionControl): RiskTone | undefined {
  return riskTone(optionOf(control)?.risk);
}

/** The glyph an access control keeps when its word is shed. A picture, not a name. */
export function accessGlyph(control: SessionControl, index: number): IconName {
  if (/sandbox/i.test(control.id)) return 'box';
  return index === 0 ? 'shield' : 'lock';
}

export type AppliesNote = 'nextTurn' | 'newSession';

/** When a change would not take effect at once, and only where that matters right now. */
export function appliesNote(
  control: SessionControl,
  live: { readonly busy: boolean; readonly started: boolean },
): AppliesNote | null {
  if (control.applies === 'newSession') return live.started ? 'newSession' : null;
  if (control.applies === 'nextTurn') return live.busy ? 'nextTurn' : null;
  return null;
}

// ------------------------------------------------------- unrestricted values

/** Picking this option hands the tool everything: the person says yes first. */
export function needsConfirmation(
  option: ControlOption,
  current: string,
  granted: boolean,
): boolean {
  return option.risk === 'unrestricted' && option.id !== current && !granted;
}

const grants = new Set<string>();
const GRANTS_KEPT = 500;

/** One yes per thread: after it, unrestricted values in that thread are picked without asking. */
export const unrestrictedGrants = {
  has: (threadKey: string): boolean => grants.has(threadKey),
  add: (threadKey: string): void => {
    if (grants.size >= GRANTS_KEPT) {
      const oldest = grants.values().next();
      if (!oldest.done) grants.delete(oldest.value);
    }
    grants.add(threadKey);
  },
  clear: (): void => grants.clear(),
};

// -------------------------------------------------------------- model picker

export interface OptionGroup {
  /** The tool's own group heading; `null` for options it did not group. */
  readonly label: string | null;
  /** The models picked lately come first, under the picker's own heading. */
  readonly recent: boolean;
  readonly options: readonly ControlOption[];
}

/** Lists longer than this put the recently used models first and show group headings. */
export const LONG_LIST = 7;
const RECENT_SHOWN = 3;

function matchRank(option: ControlOption, words: readonly string[]): number {
  const label = option.label.toLowerCase();
  const id = option.id.toLowerCase();
  let rank = 0;
  for (const word of words) {
    const at = label.indexOf(word);
    if (at === 0) continue;
    if (at > 0) rank += /[a-z0-9]/.test(label[at - 1] as string) ? 2 : 1;
    else if (id.includes(word)) rank += 3;
    else return -1;
  }
  return rank;
}

/** The options a search leaves, best first. Every typed word must be found. */
export function searchOptions(
  options: readonly ControlOption[],
  query: string,
): readonly ControlOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return options;
  return options
    .map((option, index) => ({ option, index, rank: matchRank(option, words) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.option);
}

/**
 * The picker's list. A search gives one flat list. Otherwise the tool's order
 * and groups are kept; a long list gets the recently used models first.
 */
export function groupOptions(
  options: readonly ControlOption[],
  query: string,
  recent: readonly string[] = [],
): readonly OptionGroup[] {
  if (query.trim() !== '') {
    const found = searchOptions(options, query);
    return found.length === 0 ? [] : [{ label: null, recent: false, options: found }];
  }
  const groups: OptionGroup[] = [];
  let rest = options;
  if (options.length > LONG_LIST) {
    const lately = recent
      .map((id) => options.find((option) => option.id === id))
      .filter((option): option is ControlOption => option !== undefined)
      .slice(0, RECENT_SHOWN);
    if (lately.length > 0) {
      groups.push({ label: null, recent: true, options: lately });
      rest = options.filter((option) => !lately.includes(option));
    }
  }
  const byLabel = new Map<string | null, ControlOption[]>();
  for (const option of rest) {
    const list = byLabel.get(option.group);
    if (list === undefined) byLabel.set(option.group, [option]);
    else list.push(option);
  }
  for (const [label, list] of byLabel) groups.push({ label, recent: false, options: list });
  return groups;
}

export function flattenGroups(groups: readonly OptionGroup[]): readonly ControlOption[] {
  return groups.flatMap((group) => group.options);
}

/**
 * The tools a begun conversation may move to from its model picker: ready,
 * and not its own. Picking one of their models hands the conversation over.
 */
export function otherTools(
  providers: readonly ProviderStatus[],
  ownId: string,
): readonly ProviderStatus[] {
  return providers.filter((entry) => entry.state === 'ready' && entry.id !== ownId);
}

// ------------------------------------------------------------------- the row

/**
 * How much the row has shed (docs/design.md §5.5 and §6):
 * 0 everything · 1 no effort beside the model · 2 access controls are glyphs ·
 * 3 marks and glyphs only · 4 access and the ring live in the overflow menu.
 */
export type RowLevel = 0 | 1 | 2 | 3 | 4;

/**
 * The most a row of this width may show. From 380 px (the pill of the default
 * window beside the sidebar is 400) it starts with every word and sheds only
 * what does not fit; narrower rows start as marks and glyphs.
 */
export function startLevel(width: number): RowLevel {
  if (width < 300) return 4;
  if (width < 380) return 3;
  return 0;
}

/** Up to this level the row sheds a step when its words do not fit. */
export const LAST_FITTED_LEVEL: RowLevel = 2;

export function nextLevel(level: RowLevel): RowLevel {
  return Math.min(4, level + 1) as RowLevel;
}

// --------------------------------------------------------------- the context

export interface ContextReading {
  readonly percent: number;
  readonly used: number;
  readonly window: number;
  readonly tone: 'neutral' | 'warn' | 'bad';
}

/** `null` when the tool reports nothing a ring could draw. */
export function readContext(context: ContextUsage | null | undefined): ContextReading | null {
  if (context === null || context === undefined) return null;
  const window = context.windowTokens;
  if (window === null || !(window > 0) || !Number.isFinite(context.usedTokens)) return null;
  const used = Math.max(0, context.usedTokens);
  const ratio = used / window;
  return {
    percent: Math.min(100, Math.round(ratio * 100)),
    used,
    window,
    tone: ratio >= 0.95 ? 'bad' : ratio >= 0.8 ? 'warn' : 'neutral',
  };
}

// ------------------------------------------------------------- the provider

export function can(provider: ProviderStatus | null | undefined, capability: Capability): boolean {
  return provider?.capabilities.includes(capability) === true;
}

/** The tool's reason for lacking a capability, when it gave one. */
export function whyNot(
  provider: ProviderStatus | null | undefined,
  capability: Capability,
): string | null {
  return provider?.missing[capability] ?? null;
}

/**
 * What the button at the end of the row is:
 * `send` · `stop` (a turn runs and there is nothing to send) · `queue` (a turn
 * runs or waits; the message waits its turn) · `split` (queue or steer, where
 * the tool can steer) · `none` (nothing to do).
 */
export type SendKind = 'send' | 'stop' | 'queue' | 'split' | 'none';

export function sendKind(input: {
  readonly state: ThreadState;
  readonly empty: boolean;
  readonly canSteer: boolean;
  readonly canInterrupt: boolean;
  /** A message goes out at once whoever is answering (a room): there is no turn to wait behind. */
  readonly atOnce?: boolean;
}): SendKind {
  const busy = input.state === 'running' || input.state === 'waiting';
  if (!busy) return input.empty ? 'none' : 'send';
  if (input.empty) return input.canInterrupt ? 'stop' : 'none';
  if (input.atOnce === true) return 'send';
  // A turn that waits for an answer cannot be steered: the message queues.
  return input.state === 'running' && input.canSteer ? 'split' : 'queue';
}
