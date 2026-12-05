/** A coding tool's controls, read once per tool and set of values. */
import { useEffect, useState } from 'react';
import type { ProviderId, SessionControl } from '../../../shared/sessions';
import { host } from '../../lib/host';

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
    pending = host.call('sessions.controls', { providerId, values });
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

export function useControls(
  providerId: ProviderId | null,
  values: Readonly<Record<string, string>>,
): ControlsReading {
  const key = providerId === null ? null : keyOf(providerId, values);
  const [read, setRead] = useState<{ key: string | null; reading: ControlsReading }>({
    key: null,
    reading: NOTHING,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the tool and its values
  useEffect(() => {
    if (providerId === null || key === null) return;
    let live = true;
    loadControls(providerId, values).then(
      (controls) => {
        if (live) setRead({ key, reading: { controls, error: null } });
      },
      (error: unknown) => {
        if (!live) return;
        const message = error instanceof Error ? error.message : String(error);
        setRead({ key, reading: { controls: null, error: message } });
      },
    );
    return () => {
      live = false;
    };
  }, [key]);
  // While new values are read, the controls of the values before stay on screen.
  return read.key === key || read.reading.controls !== null ? read.reading : NOTHING;
}

/** The option a control is set to, with its risk. */
export function chosenOption(control: SessionControl) {
  return control.options.find((option) => option.id === control.value) ?? null;
}
