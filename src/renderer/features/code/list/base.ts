import { useCallback, useEffect, useState } from 'react';
import type { BaseState } from '../../../../shared/work';
import { host } from '../../../lib/host';
import { currentStrings, useStrings } from '../../../lib/i18n';
import { toast } from '../../../ui/Toast';
import type { ContextStripProps } from '../../composer';
import { explainBase } from '../board/home';
import { readFolderHead } from '../folder-head';
import { listStrings } from './strings';

const known = new Map<string, BaseState | null>();

/**
 * How far the branch a new thread starts from is behind its copy on the remote, for the strip
 * under the message box: nothing while it is not, else the count, which one press brings to
 * nothing. Read when the screen shows the project, when the window comes back to the front and
 * when the remote was fetched.
 */
export function useBehind(
  project: { readonly id: string; readonly path: string } | null,
  baseRef: string | null,
  on: boolean,
): ContextStripProps['behind'] {
  const s = useStrings(listStrings);
  const [, draw] = useState(0);
  const projectId = project?.id ?? null;
  const path = project?.path ?? null;
  const key = `${projectId}|${baseRef ?? ''}`;

  const keep = useCallback(
    (state: BaseState | null) => {
      known.set(key, state);
      draw((count) => count + 1);
    },
    [key],
  );

  useEffect(() => {
    if (projectId === null || !on) return;
    let live = true;
    const read = (): void => {
      host.call('work.base', { projectId, baseRef }).then(
        (state) => {
          if (live) keep(state);
        },
        () => undefined,
      );
    };
    read();
    const off = host.on('git.fetched', read);
    window.addEventListener('focus', read);
    return () => {
      live = false;
      off();
      window.removeEventListener('focus', read);
    };
  }, [projectId, baseRef, on, keep]);

  const state = known.get(key) ?? null;
  if (projectId === null || state === null || state.behind === 0) return undefined;
  const { branch, upstream, ahead, behind } = state;
  if (ahead > 0) {
    return { label: s.diverged(ahead, behind), tip: s.divergedFrom(branch, upstream) };
  }
  return {
    label: s.behind(behind),
    tip: s.updateFrom(branch, upstream),
    onUpdate: async () => {
      try {
        keep(await host.call('work.updateBase', { projectId, baseRef }, { timeoutMs: 3 * 60_000 }));
        // The copy made ahead of the next thread is cut again from where the folder is now.
        if (path !== null) readFolderHead(path);
        toast({ text: currentStrings(listStrings).updated(branch), tone: 'ok' });
      } catch (error) {
        toast({ text: explainBase(error), tone: 'error' });
      }
    },
  };
}
