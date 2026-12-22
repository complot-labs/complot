/** A coding tool's controls, read once per tool and set of values. */
import { useEffect, useState } from 'react';
import type { ProviderId, SessionControl } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { createKeptControls } from '../../lib/kept-controls';
import { quietly } from '../../lib/retry';
import { startValues } from './new-agent-start';

const cache = new Map<string, Promise<readonly SessionControl[]>>();

host.on('sessions.providersChanged', () => cache.clear());

const keyOf = (providerId: ProviderId, values: Readonly<Record<string, string>>): string =>
  `${providerId}\n${JSON.stringify(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)))}`;

/** The controls a tool reports for some values (the effort depends on the model). */
export function loadControls(
  providerId: ProviderId,
  values: Readonly<Record<string, string>> = {},
): Promise<readonly SessionControl[]> {
  const key = keyOf(providerId, values);
  let pending = cache.get(key);
  if (pending === undefined) {
    pending = quietly(() => host.call('sessions.controls', { providerId, values }));
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
  }
  return pending;
}

export interface ControlsReading {
  /** `null` until they are read, or when the tool could not say. */
  readonly controls: readonly SessionControl[] | null;
  /** Why the tool could not say, in its words. */
  readonly error: string | null;
}

const NOTHING: ControlsReading = { controls: null, error: null };

/**
 * The controls last read per tool and values, kept across restarts: an agent
 * shows its tool, model and effort from its first frame, by the names the tool
 * gave them last, while the tool's lists are read again. The model's list is
 * kept to its chosen row (the fresh list brings the rest).
 */
const snapshots = createKeptControls('complot.agents.lastControls');

export function useControls(
  providerId: ProviderId | null,
  values: Readonly<Record<string, string>>,
  /** The tool can be asked now (ready). Until then only what was read last is shown. */
  live = true,
): ControlsReading {
  const key = providerId === null ? null : keyOf(providerId, values);
  const [read, setRead] = useState<{ key: string | null; reading: ControlsReading }>({
    key: null,
    reading: NOTHING,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the tool and its values
  useEffect(() => {
    if (!live || providerId === null || key === null) return;
    let current = true;
    loadControls(providerId, values).then(
      (controls) => {
        if (!current) return;
        snapshots.keep(key, controls);
        setRead({ key, reading: { controls, error: null } });
      },
      (error: unknown) => {
        if (!current) return;
        const message = error instanceof Error ? error.message : String(error);
        setRead({ key, reading: { controls: null, error: message } });
      },
    );
    return () => {
      current = false;
    };
  }, [key, live]);
  if (read.key === key) return read.reading;
  // Not read yet: what was read last for these values, from the first frame.
  const last = key === null ? undefined : snapshots.get(key);
  if (last !== undefined) return { controls: last, error: null };
  // While new values are read, the controls of the values before stay on screen.
  return read.reading.controls !== null ? read.reading : NOTHING;
}

/**
 * What a new agent of a tool starts with, of the values kept for it. The model is read first: which
 * other controls there are (its effort, its variant) depends on it. Without `access`, what says how
 * much it may do is left out.
 */
export function useStartValues(
  providerId: ProviderId | null,
  kept: Readonly<Record<string, string>> | undefined,
  live: boolean,
  access = true,
): Readonly<Record<string, string>> {
  const plain = useControls(providerId, {}, live);
  const model = startValues(
    kept,
    (plain.controls ?? []).filter((control) => control.role === 'model'),
  );
  const reading = useControls(providerId, model, live);
  return startValues(
    kept,
    (reading.controls ?? []).filter((control) => access || control.role !== 'access'),
  );
}

/** The option a control is set to, with its risk. */
export function chosenOption(control: SessionControl) {
  return control.options.find((option) => option.id === control.value) ?? null;
}
