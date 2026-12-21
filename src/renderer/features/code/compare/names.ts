import { useMemo } from 'react';
import type { GroupRun } from '../../../../shared/code-groups';
import type { ProviderStatus, SessionControl, Thread } from '../../../../shared/sessions';
import { modelName } from '../../composer';
import { controlsMark, useControls } from '../controls';

/**
 * What a run's model is called on its card, in the side-by-side picker and on its line in
 * the sidebar: the name its own thread's model chip shows, read from the same controls and
 * named by the same function, so it follows the tool when a session tells the model's own
 * name. A run without a thread (it never started), or whose controls are not read yet,
 * keeps the name it started with.
 */

/** Runs a group can hold, one slot each: the hooks run in the same order every time. */
export const RUN_SLOTS = 4;

const NO_VALUES: Readonly<Record<string, string>> = {};

/** Each run's model name by run id; a run absent from the map is named by its tool. */
export function runModelNames(
  runs: readonly GroupRun[],
  controls: readonly (readonly SessionControl[])[],
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  runs.forEach((run, index) => {
    const read = controls[index] ?? [];
    const name = read.length === 0 ? run.model : modelName(read);
    if (name !== null) names.set(run.id, name);
  });
  return names;
}

function useRunControls(
  run: GroupRun | undefined,
  threads: ReadonlyMap<string, Thread>,
  providers: readonly ProviderStatus[],
): readonly SessionControl[] {
  const thread = run?.threadId == null ? undefined : threads.get(run.threadId);
  const provider =
    thread === undefined ? undefined : providers.find((entry) => entry.id === thread.providerId);
  return useControls(
    thread?.providerId ?? null,
    thread?.controls ?? NO_VALUES,
    controlsMark(provider, thread),
  );
}

export function useRunModelNames(
  runs: readonly GroupRun[],
  threads: ReadonlyMap<string, Thread>,
  providers: readonly ProviderStatus[],
): ReadonlyMap<string, string> {
  const first = useRunControls(runs[0], threads, providers);
  const second = useRunControls(runs[1], threads, providers);
  const third = useRunControls(runs[2], threads, providers);
  const fourth = useRunControls(runs[3], threads, providers);
  return useMemo(
    () => runModelNames(runs, [first, second, third, fourth]),
    [runs, first, second, third, fourth],
  );
}
