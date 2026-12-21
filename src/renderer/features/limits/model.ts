/**
 * What the limit card offers when a turn stopped on a plan limit. Pure: the
 * hook feeds it what the host reported. Every choice is an offer; nothing
 * here switches a model, a tool or an account on its own.
 *
 *   - Continue at the reset (plus a minute of grace): only when the tool said
 *     when the limit resets, and only until then.
 *   - Switch model: only when every full window is the window of one model
 *     family (the tool names it in the window) and the thread's model list has
 *     another model outside it.
 *   - Go on with another tool (`handOff`): another installed tool that is
 *     signed in and is not at a limit of its own. The conversation goes on in
 *     place there (an agent moves as a whole; a Code thread moves itself).
 *   - Another account: another signed-in account of the same tool with room,
 *     picked by the hook.
 *
 * A limit stays where it stopped the thread: once the thread went on with
 * another tool, model or account after the notice (`moved`), it offers nothing.
 */
import { CONTINUE_GRACE_MS } from '../../../shared/limits';
import type {
  ControlOption,
  Notice,
  ProviderLimits,
  ProviderStatus,
  SessionControl,
  Thread,
} from '../../../shared/sessions';

export type LimitChoice =
  | { readonly kind: 'continue'; readonly at: number }
  | { readonly kind: 'switch'; readonly modelId: string; readonly model: string }
  | { readonly kind: 'handOff'; readonly providerId: string; readonly tool: string }
  | { readonly kind: 'account'; readonly homeId: string };

export interface LimitInput {
  readonly notice: Notice;
  readonly thread: Thread;
  readonly limits: readonly ProviderLimits[];
  readonly providers: readonly ProviderStatus[];
  /** The thread's model control, when its tool has one. */
  readonly model: SessionControl | null;
  readonly now: number;
  /** Another signed-in account of the thread's tool with room, when there is one. */
  readonly otherAccount?: string | null;
  /**
   * The thread went on with another tool, model or account after this notice (its line follows
   * it): what limited it is no longer what it runs on.
   */
  readonly moved?: boolean;
}

/** At most this many tools are offered to hand off to. */
const HAND_OFF_MAX = 2;

const isFull = (percent: number): boolean => percent >= 100;

/** Lowercase words of an id or a label: `seven_day_opus` → seven, day, opus. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !/^\d+$/.test(word));
}

function optionWords(option: ControlOption): Set<string> {
  return new Set([...words(option.id), ...words(option.label)]);
}

/** When every full window of the tool has reset: the latest of their resets and the notice's. */
export function resetOf(notice: Notice, limits: ProviderLimits | undefined): number | null {
  const resets = (limits?.windows ?? [])
    .filter((window) => isFull(window.usedPercent) && window.resetsAt !== null)
    .map((window) => window.resetsAt as number);
  if (notice.resetsAt !== null) resets.push(notice.resetsAt);
  return resets.length === 0 ? null : Math.max(...resets);
}

/** Whether the tool is still at its limit, as far as anyone can tell. */
export function stillReached(
  notice: Notice,
  limits: ProviderLimits | undefined,
  now: number,
): boolean {
  const reset = resetOf(notice, limits);
  if (reset !== null) return reset > now;
  return (
    limits !== undefined &&
    (limits.state === 'reached' || limits.windows.some((w) => isFull(w.usedPercent)))
  );
}

/** A model outside the families whose windows are full, or `null`. */
export function otherModel(
  limits: ProviderLimits | undefined,
  model: SessionControl | null,
): ControlOption | null {
  if (model === null || limits === undefined) return null;
  const full = limits.windows.filter((window) => isFull(window.usedPercent));
  if (full.length === 0) return null;
  const options = model.options.filter((option) => option.unavailable === null);
  const named = new Set(options.flatMap((option) => [...optionWords(option)]));
  // A family is a word of a full window that also names a model.
  const families: string[][] = full.map((window) =>
    [...words(window.id), ...words(window.label)].filter((word) => named.has(word)),
  );
  // A full window that names no model is the whole plan: another model would not help.
  if (families.some((family) => family.length === 0)) return null;
  const blocked = new Set(families.flat());
  const current = options.find((option) => option.id === model.value);
  if (current === undefined || ![...optionWords(current)].some((word) => blocked.has(word))) {
    return null;
  }
  return (
    options.find(
      (option) =>
        option.id !== model.value && ![...optionWords(option)].some((word) => blocked.has(word)),
    ) ?? null
  );
}

/** Another tool (or account) with room: signed in, and not at a limit of its own. */
export function hasRoom(limits: ProviderLimits | undefined): boolean {
  if (limits === undefined) return true;
  if (limits.state === 'reached') return false;
  return !limits.windows.some((window) => isFull(window.usedPercent));
}

export function limitChoices(input: LimitInput): readonly LimitChoice[] {
  const { notice, thread, now } = input;
  if (notice.code !== 'limitReached' || input.moved === true) return [];
  const own = input.limits.find((entry) => entry.providerId === thread.providerId);
  if (!stillReached(notice, own, now)) return [];
  const choices: LimitChoice[] = [];

  const reset = resetOf(notice, own);
  if (reset !== null) choices.push({ kind: 'continue', at: reset + CONTINUE_GRACE_MS });

  // The conversation goes on in place on another account, model or tool.
  const account = input.otherAccount ?? null;
  if (account !== null) choices.push({ kind: 'account', homeId: account });

  const other = otherModel(own, input.model);
  if (other !== null) choices.push({ kind: 'switch', modelId: other.id, model: other.label });

  const tools = input.providers.filter(
    (provider) =>
      provider.id !== thread.providerId &&
      provider.state === 'ready' &&
      hasRoom(input.limits.find((entry) => entry.providerId === provider.id)),
  );
  for (const provider of tools.slice(0, HAND_OFF_MAX)) {
    choices.push({ kind: 'handOff', providerId: provider.id, tool: provider.name });
  }
  return choices;
}
