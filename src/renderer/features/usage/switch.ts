/**
 * The usage popover shows one tool at a time: the tool of the chat it is in,
 * and the others through a row of their marks, the same tools in the same
 * order as the composer's tool selector. The ring speaks for that same tool.
 */
import type { ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import { clampPercent, mostConstrained, reported, toneOf, type UsageTone } from './model';

/** What one tool's usage reads as. */
export type ToolUsage =
  /** Its windows. */
  | { readonly kind: 'figure'; readonly limits: ProviderLimits }
  /** It reports nothing: its own line (the same words Settings › Accounts writes). */
  | { readonly kind: 'none'; readonly line: string }
  /** It reports, but no figure is here yet; `failed` says why the last ask brought none. */
  | { readonly kind: 'reading'; readonly failed: string | null }
  /** Not installed, signed out or broken: said as the composer says it. */
  | { readonly kind: 'notReady' };

export function toolUsage(
  providerId: string,
  providers: readonly ProviderStatus[] | undefined,
  limits: readonly ProviderLimits[] | undefined,
): ToolUsage {
  const provider = providers?.find((entry) => entry.id === providerId);
  if (provider !== undefined && provider.state !== 'ready') return { kind: 'notReady' };
  const entry = limits?.find((candidate) => candidate.providerId === providerId);
  if (entry === undefined) return { kind: 'reading', failed: null };
  if (entry.unavailable !== null) return { kind: 'none', line: entry.unavailable };
  if (entry.windows.length > 0) return { kind: 'figure', limits: entry };
  return { kind: 'reading', failed: entry.error ?? null };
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

/** The tools to choose between, as the selector's rail lists them; none for one tool. */
export function toolRow(
  providers: readonly ProviderStatus[] | undefined,
): readonly ProviderStatus[] {
  return providers !== undefined && providers.length > 1 ? providers : [];
}

export type RingForm =
  | { readonly kind: 'figure'; readonly percent: number; readonly tone: UsageTone }
  /** Its tool has no figure, another has: a form that cannot be read as 0 %. */
  | { readonly kind: 'none' };

/**
 * The ring of one tool: its fullest window, or "no figure". No ring at all
 * while no tool has a figure: then it would open on nothing to see.
 */
export function ringOf(
  home: string | null,
  limits: readonly ProviderLimits[] | undefined,
  warnAt: number,
): RingForm | null {
  if (home === null || limits === undefined || !limits.some(reported)) return null;
  const top = mostConstrained(limits.filter((entry) => entry.providerId === home));
  if (top === null) return { kind: 'none' };
  return {
    kind: 'figure',
    percent: clampPercent(top.window.usedPercent),
    tone: toneOf(top.window.usedPercent, warnAt),
  };
}

/**
 * A tool's line under its own name, the panel's title: the rest of it once, from a capital.
 * A tool's words usually start with its name ("Cursor does not report its usage", "Grok is
 * signed out"); under "Cursor" they read "Does not report its usage", "Signed out". A line
 * that does not start with the name is kept as it is.
 */
export function underName(line: string, name: string): string {
  if (!line.startsWith(`${name} `)) return line;
  const rest = line.slice(name.length + 1).replace(/^is /, '');
  return rest.charAt(0).toLocaleUpperCase() + rest.slice(1);
}
