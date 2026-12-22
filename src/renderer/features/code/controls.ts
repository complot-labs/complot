import { useEffect, useState } from 'react';
import type { ProviderId, ProviderStatus, SessionControl, Thread } from '../../../shared/sessions';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { createKeptControls } from '../../lib/kept-controls';
import { quietly } from '../../lib/retry';

/**
 * The controls of a tool, resolved by the tool for the values in use: what
 * effort levels exist depends on the model. Read again whenever a value
 * changes; until the answer arrives the last list is shown with the new value
 * already in place.
 */

const NONE: readonly SessionControl[] = [];
const KEPT = 40;
const cache = new Map<string, readonly SessionControl[]>();
/** From the last run: the composer's row is whole in the window's first picture. */
const snapshots = createKeptControls('complot.code.lastControls');

/**
 * The values that are a mode of their control (`ControlOption.mode`), as the tools' lists have
 * shown them: tool, control, value. A value is only ever picked from a list read here, so a mode
 * that was picked is known.
 */
const modes = new Set<string>();
const modeKey = (providerId: ProviderId, controlId: string, value: string): string =>
  JSON.stringify([providerId, controlId, value]);

function noteModes(providerId: ProviderId, list: readonly SessionControl[]): void {
  for (const control of list) {
    for (const option of control.options) {
      if (option.mode === true) modes.add(modeKey(providerId, control.id, option.id));
    }
  }
}

/**
 * The values without the ones that are a mode. A mode stays with the thread it was set in: it
 * is left out of what the next new thread starts with.
 */
export function withoutModes(
  providerId: ProviderId,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter(([id, value]) => !modes.has(modeKey(providerId, id, value))),
  );
}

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
    // A tool's first start on a busy computer can outlast one wait: asked again until it answers,
    // or the box would stand without a model for as long as it is open.
    quietly(async () =>
      live ? await host.call('sessions.controls', { providerId, values }) : null,
    ).then(
      (answer) => {
        if (answer === null) return;
        // Asked again at each opening, the tool nearly always answers the same: then nothing is
        // new, and nothing is drawn for it.
        const known = cache.get(key);
        const same = known !== undefined && JSON.stringify(known) === JSON.stringify(answer);
        const list = same ? known : answer;
        noteModes(providerId, list);
        cache.delete(key);
        cache.set(key, list);
        if (cache.size > KEPT) {
          const oldest = cache.keys().next();
          if (oldest.done !== true) cache.delete(oldest.value);
        }
        if (list.length > 0) snapshots.keep(keyOf(providerId, values, ''), list);
        if (live) {
          setLast((before) =>
            before?.providerId === providerId && before.list === list
              ? before
              : { providerId, list },
          );
        }
      },
      (error: unknown) => {
        if (live) reportError('error', error);
      },
    );
    return () => {
      live = false;
    };
  }, [key]);

  if (key === null || providerId === null) return NONE;
  const exact = cache.get(key);
  if (exact !== undefined) return exact;
  if (last !== null && last.providerId === providerId) return overlay(last.list, values);
  return snapshots.get(keyOf(providerId, values, '')) ?? NONE;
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
export async function loadControls(providerId: ProviderId): Promise<readonly SessionControl[]> {
  const list = await quietly(() => host.call('sessions.controls', { providerId, values: {} }));
  noteModes(providerId, list);
  return list;
}
