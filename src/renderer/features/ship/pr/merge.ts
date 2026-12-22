import { useEffect } from 'react';
import type { MergeMethod, PullRequestDetail } from '../../../../shared/hosting';
import type { PendingMerge } from '../../../../shared/ship';
import { host } from '../../../lib/host';
import { getSetting } from '../../../lib/settings';
import { createStore, useStore } from '../../../lib/store';
import { confirm, toast } from '../../../ui';
import type { ShipWords } from '../strings';
import { hostFailure, methodWord } from './model';

/** Merging a pull request from the app, now or when its checks pass: the one ask before either. */

/** Asks before a merge, saying how and into what. The method, or null when the person did not agree. */
export async function askMerge(
  detail: PullRequestDetail,
  s: ShipWords,
  later: boolean,
): Promise<MergeMethod | null> {
  const wanted = getSetting('hosting.mergeMethod');
  const method = detail.allowedMergeMethods.includes(wanted)
    ? wanted
    : detail.allowedMergeMethods[0];
  if (method === undefined) return null;
  const body = (later ? s.mergeWhenBody : s.mergeBody)(
    methodWord(method, s),
    detail.baseBranch,
    detail.headBranch,
    getSetting('hosting.deleteBranchOnMerge'),
  );
  const yes = await confirm({
    title: later ? s.mergeWhenTitle(detail.number) : s.mergeTitle(detail.number),
    body,
    confirmLabel: later ? s.mergeWhenPassed : s.merge,
  });
  return yes ? method : null;
}

// ----------------------------------------------------- when its checks pass

const pending = createStore<ReadonlyMap<string, PendingMerge | null>>(new Map());
let wired = false;

const put = (threadId: string, merge: PendingMerge | null): void =>
  pending.set((map) => new Map(map).set(threadId, merge));

/** The merge the thread's pull request waits for, kept current by the host's events. */
export function usePendingMerge(threadId: string | null): PendingMerge | null {
  useEffect(() => {
    if (!wired) {
      wired = true;
      host.on('ship.pendingMergeChanged', (next) => put(next.threadId, next.merge));
    }
    if (threadId === null || pending.get().has(threadId)) return;
    void host
      .call('ship.pendingMerge', { threadId })
      .then((merge) => put(threadId, merge))
      .catch(() => undefined);
  }, [threadId]);
  const all = useStore(pending);
  return threadId === null ? null : (all.get(threadId) ?? null);
}

/** Merges the thread's pull request when its checks pass, once the person agreed to it. */
export async function mergeWhenPassed(
  threadId: string,
  detail: PullRequestDetail,
  s: ShipWords,
): Promise<void> {
  const method = await askMerge(detail, s, true);
  if (method === null) return;
  try {
    put(
      threadId,
      await host.call(
        'ship.mergeWhenPassed',
        {
          threadId,
          repo: detail.repo,
          number: detail.number,
          method,
          expectedHead: detail.headSha,
        },
        { timeoutMs: 60_000 },
      ),
    );
  } catch (error) {
    toast({ text: hostFailure(error, s), tone: 'error' });
  }
}

export async function dropPendingMerge(threadId: string): Promise<void> {
  await host.call('ship.dropPendingMerge', { threadId }).catch(() => undefined);
}
