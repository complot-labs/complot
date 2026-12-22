/**
 * The usage popover shows one tool at a time: the tool of the chat it is in,
 * and the others through a row of their marks, in the order of the composer's
 * tool selector. The ring speaks for that same tool. A tool with nothing to
 * show (it reports no usage, or it is not ready) is not there at all: no ring
 * in its conversations, no mark in the row. Its one reason is said in
 * Settings › Accounts, on its own card. The box is as tall as the tool it
 * shows, and the row stands at the edge the box hangs from.
 */
import type { ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import { clampPercent, mostConstrained, reported, toneOf, type UsageTone } from './model';

/** What one tool's usage reads as. */
export type ToolUsage =
  /** Its windows. */
  | { readonly kind: 'figure'; readonly limits: ProviderLimits }
  /** It reports, but no figure is here yet; `failed` says why the last ask brought none. */
  | { readonly kind: 'reading'; readonly failed: string | null }
  /** Nothing to show: it reports no usage, or it is not ready. It is not on these surfaces. */
  | { readonly kind: 'nothing' };

export function toolUsage(
  providerId: string,
  providers: readonly ProviderStatus[] | undefined,
  limits: readonly ProviderLimits[] | undefined,
): ToolUsage {
  const provider = providers?.find((entry) => entry.id === providerId);
  if (provider !== undefined && provider.state !== 'ready') return { kind: 'nothing' };
  const entry = limits?.find((candidate) => candidate.providerId === providerId);
  if (entry === undefined) {
    // Before the host has answered: a tool known not to report has nothing coming.
    const reports = provider === undefined || provider.capabilities.includes('limits');
    return reports ? { kind: 'reading', failed: null } : { kind: 'nothing' };
  }
  if (entry.unavailable !== null) return { kind: 'nothing' };
  if (entry.windows.length > 0) return { kind: 'figure', limits: entry };
  return { kind: 'reading', failed: entry.error ?? null };
}

/** Whether a tool is on the usage surfaces: it has a figure, or one is being read. */
export function hasUsage(
  providerId: string,
  providers: readonly ProviderStatus[] | undefined,
  limits: readonly ProviderLimits[] | undefined,
): boolean {
  return toolUsage(providerId, providers, limits).kind !== 'nothing';
}

/**
 * The tool the popover opens on, and the ring speaks for: the one the place
 * names (an agent's, a thread's), else the most constrained tool with a figure.
 */
export function openOn(
  wanted: string | null | undefined,
  providers: readonly ProviderStatus[] | undefined,
  limits: readonly ProviderLimits[] | undefined,
): string | null {
  if (
    wanted != null &&
    (providers?.some((entry) => entry.id === wanted) === true ||
      limits?.some((entry) => entry.providerId === wanted) === true)
  ) {
    return wanted;
  }
  return mostConstrained(limits ?? [])?.providerId ?? null;
}

/**
 * The tools to choose between, as the selector's rail lists them: those with
 * something to show. None when one tool or none has: there is nothing to choose.
 */
export function toolRow(
  providers: readonly ProviderStatus[] | undefined,
  limits: readonly ProviderLimits[] | undefined,
): readonly ProviderStatus[] {
  const row = (providers ?? []).filter((entry) => hasUsage(entry.id, providers, limits));
  return row.length > 1 ? row : [];
}

export type RingForm =
  | { readonly kind: 'figure'; readonly percent: number; readonly tone: UsageTone }
  /** Its tool reports, its figure is not here yet: a form that cannot be read as 0 %. */
  | { readonly kind: 'reading' };

/**
 * The ring of one tool: its fullest window, or "being read". No ring for a
 * tool with nothing to show, and none while no tool has a figure: then it
 * would open on nothing to see. A tool with more than one account (`several`)
 * always has something to show, its accounts: its ring speaks for the account
 * in use, and reads "not known" while that account's figure is not here,
 * whatever the other tools have, as long as the tool reports usage at all.
 */
export function ringOf(
  home: string | null,
  providers: readonly ProviderStatus[] | undefined,
  limits: readonly ProviderLimits[] | undefined,
  warnAt: number,
  several = false,
): RingForm | null {
  if (home === null || limits === undefined) return null;
  if (several) {
    const provider = providers?.find((entry) => entry.id === home);
    if (provider === undefined || provider.state !== 'ready') return null;
    if (!provider.capabilities.includes('limits')) return null;
  } else if (!limits.some(reported) || !hasUsage(home, providers, limits)) {
    return null;
  }
  const top = mostConstrained(limits.filter((entry) => entry.providerId === home));
  if (top === null) return { kind: 'reading' };
  return {
    kind: 'figure',
    percent: clampPercent(top.window.usedPercent),
    tone: toneOf(top.window.usedPercent, warnAt),
  };
}

/** What Base UI hands the ring's popover with a change it asks for. */
export interface RingChange {
  readonly reason: string;
  cancel(): void;
}

/**
 * What the last press on the ring asked for: `open` keeps the box while the pointer goes
 * elsewhere, `shut` keeps it closed under the pointer that closed it, `free` leaves it to the
 * pointer and the keyboard.
 */
export type RingHold = 'free' | 'open' | 'shut';

/**
 * The ring's answer to a change its popover asks for. Hovering and the keyboard show it. A press
 * is the ring's own (`pressed`) and is refused here outright, not merely ignored: a press that is
 * let through is kept by the popover as the way it was opened, and a popover opened by a press
 * never opens on hover after it. One click on the ring left its hover dead until the window was
 * reloaded. A hover that would change nothing (the pointer leaving a ring a press already closed)
 * is refused for the same reason: let through, the next box, opened with Tab, is taken for one the
 * pointer opened, and Tab never walks into it.
 */
export function ringOpenChange(
  open: boolean,
  show: () => void,
  hide: () => void,
  hold: () => RingHold,
): (next: boolean, change: RingChange) => void {
  return (next, change) => {
    const byHover = change.reason === 'trigger-hover';
    const refused =
      change.reason === 'trigger-press' ||
      (byHover && next === open) ||
      (byHover && next && hold() === 'shut') ||
      (byHover && !next && hold() === 'open');
    if (refused) {
      change.cancel();
      return;
    }
    if (next) show();
    else hide();
  };
}

/** What a press on the ring makes of its box: opened or kept, and closed by the next one. */
export function pressed(open: boolean, hold: RingHold): RingHold {
  return open && hold === 'open' ? 'shut' : 'open';
}

/** Where the row of marks stands in the box, and where a mark's name opens. */
export interface RowPlace {
  readonly edge: 'top' | 'bottom';
  readonly tip: 'top' | 'bottom';
}

/**
 * The box is as tall as what the chosen tool shows, and it hangs from its ring: the edge
 * beside the ring stays where it is, the far edge moves when another tool is chosen. The
 * row of marks stands at the edge that stays, so the mark under the pointer is still under
 * it after the box changed height; at the far edge it would leave the pointer outside the
 * box, which then closes. A mark's name opens away from the box, over nothing being read.
 */
export function rowPlace(side: string): RowPlace {
  // Above its ring, the foot of the box is the edge that stays.
  return side === 'top' ? { edge: 'bottom', tip: 'bottom' } : { edge: 'top', tip: 'top' };
}

/**
 * A tool's line under its own name, the panel's title: the rest of it once, from a capital.
 * A tool's words usually start with its name ("Claude did not answer in time"); under
 * "Claude" they read "Did not answer in time". A line that does not start with the name is
 * kept as it is.
 */
export function underName(line: string, name: string): string {
  if (!line.startsWith(`${name} `)) return line;
  const rest = line.slice(name.length + 1).replace(/^is /, '');
  return rest.charAt(0).toLocaleUpperCase() + rest.slice(1);
}
