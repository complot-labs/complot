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

/**
 * The controls last read per tool and values, kept across restarts: an agent
 * shows its tool, model and effort from its first frame, by the names the tool
 * gave them last, while the tool's lists are read again. The model's list is
 * kept to its chosen row (the fresh list brings the rest).
 */
const SNAPSHOTS_KEY = 'complot.agents.lastControls';
const SNAPSHOTS_KEPT = 16;
let snapshots: Map<string, readonly SessionControl[]> | null = null;

function snapshotsNow(): Map<string, readonly SessionControl[]> {
  if (snapshots !== null) return snapshots;
  snapshots = new Map();
  try {
    const raw = window.localStorage.getItem(SNAPSHOTS_KEY);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Array.isArray(entry[1]))
          continue;
        const list = entry[1] as unknown[];
        const fine = list.every(
          (control) =>
            typeof control === 'object' &&
            control !== null &&
            typeof (control as SessionControl).id === 'string' &&
            Array.isArray((control as SessionControl).options),
        );
        if (fine) snapshots.set(entry[0], list as SessionControl[]);
      }
    }
  } catch {
    // Nothing kept: the first frame waits for the tool, as before.
  }
  return snapshots;
}

function keepSnapshot(key: string, controls: readonly SessionControl[]): void {
  const kept = snapshotsNow();
  kept.delete(key);
  kept.set(
    key,
    controls.map((control) =>
      control.role === 'model'
        ? { ...control, options: control.options.filter((option) => option.id === control.value) }
        : control,
    ),
  );
  while (kept.size > SNAPSHOTS_KEPT) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
  try {
    window.localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify([...kept]));
  } catch {
    // Without storage the names last as long as the window.
  }
}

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
        keepSnapshot(key, controls);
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
  const last = key === null ? undefined : snapshotsNow().get(key);
  if (last !== undefined) return { controls: last, error: null };
  // While new values are read, the controls of the values before stay on screen.
  return read.reading.controls !== null ? read.reading : NOTHING;
}

/** The option a control is set to, with its risk. */
export function chosenOption(control: SessionControl) {
  return control.options.find((option) => option.id === control.value) ?? null;
}
