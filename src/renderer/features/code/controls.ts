import { useEffect, useState } from 'react';
import type { ProviderId, ProviderStatus, SessionControl, Thread } from '../../../shared/sessions';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';

/**
 * The controls of a tool, resolved by the tool for the values in use: what
 * effort levels exist depends on the model. Read again whenever a value
 * changes; until the answer arrives the last list is shown with the new value
 * already in place.
 */

const NONE: readonly SessionControl[] = [];
const KEPT = 40;
const cache = new Map<string, readonly SessionControl[]>();

const keyOf = (
  providerId: ProviderId,
  values: Readonly<Record<string, string>>,
  mark: string,
): string =>
  JSON.stringify([providerId, mark, Object.entries(values).sort(([a], [b]) => a.localeCompare(b))]);

/** A list with the chosen values shown, for the moment before the tool answers. */
function overlay(
  list: readonly SessionControl[],
  values: Readonly<Record<string, string>>,
): readonly SessionControl[] {
  let changed = false;
  const next = list.map((control) => {
    const value = values[control.id];
    if (value === undefined || value === control.value) return control;
    if (!control.options.some((option) => option.id === value)) return control;
    changed = true;
    return { ...control, value };
  });
  return changed ? next : list;
}

/**
 * `mark` changes when the tool's answer may have changed for the same values
 * (its state or version).
 */
export function useControls(
  providerId: ProviderId | null,
  values: Readonly<Record<string, string>>,
  mark: string,
): readonly SessionControl[] {
  const key = providerId === null ? null : keyOf(providerId, values, mark);
  const [last, setLast] = useState<{
    readonly providerId: ProviderId;
    readonly list: readonly SessionControl[];
  } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the provider and its values
  useEffect(() => {
    if (key === null || providerId === null) return;
    let live = true;
    host.call('sessions.controls', { providerId, values }).then(
      (list) => {
        cache.delete(key);
        cache.set(key, list);
        if (cache.size > KEPT) {
          const oldest = cache.keys().next();
          if (oldest.done !== true) cache.delete(oldest.value);
        }
        if (live) setLast({ providerId, list });
      },
      (error: unknown) => reportError('error', error),
    );
    return () => {
      live = false;
    };
  }, [key]);

  if (key === null || providerId === null) return NONE;
  const exact = cache.get(key);
  if (exact !== undefined) return exact;
  return last !== null && last.providerId === providerId ? overlay(last.list, values) : NONE;
}

/**
 * What may change a tool's answer for a thread's same values: the tool's state and version,
 * and the thread's own state. A session that opens tells the tool's names (a model read
 * as an id alone gets its own name), so its turn starting, asking or ending reads again.
 */
export function controlsMark(
  provider: ProviderStatus | null | undefined,
  thread?: Thread | undefined,
): string {
  return `${provider?.state ?? ''}:${provider?.version ?? ''}:${thread?.state ?? ''}`;
}

/** The controls a tool starts with, for the model picker's list of another tool. */
export function loadControls(providerId: ProviderId): Promise<readonly SessionControl[]> {
  return host.call('sessions.controls', { providerId, values: {} });
}
