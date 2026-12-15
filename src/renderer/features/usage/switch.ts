/**
 * The usage popover shows one tool at a time: the tool of the chat it is in,
 * and the others through a row of their marks, in the order of the composer's
 * tool selector. The ring speaks for that same tool. A tool with nothing to
 * show (it reports no usage, or it is not ready) is not there at all: no ring
 * in its conversations, no mark in the row. Its one reason is said in
 * Settings › Accounts, on its own card.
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
 * would open on nothing to see.
 */
export function ringOf(
  home: string | null,
  providers: readonly ProviderStatus[] | undefined,
  limits: readonly ProviderLimits[] | undefined,
  warnAt: number,
): RingForm | null {
  if (home === null || limits === undefined || !limits.some(reported)) return null;
  if (!hasUsage(home, providers, limits)) return null;
  const top = mostConstrained(limits.filter((entry) => entry.providerId === home));
  if (top === null) return { kind: 'reading' };
  return {
    kind: 'figure',
    percent: clampPercent(top.window.usedPercent),
    tone: toneOf(top.window.usedPercent, warnAt),
  };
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
