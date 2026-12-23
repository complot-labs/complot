/** A merge that waits for the checks of a pull request: the person's word, given and taken back. */
import { useEffect, useState } from 'react';
import { getSetting } from '../../renderer/lib/settings';
import type { MergeMethod, PullRequestSummary } from '../../shared/hosting';
import type { PendingMerge } from '../../shared/ship';
import { host } from '../host';

/** The merge a thread's pull request waits for; undefined until it is known. */
export function usePendingMerge(threadId: string): PendingMerge | null | undefined {
  const [pending, setPending] = useState<PendingMerge | null>();
  useEffect(() => {
    let live = true;
    host
      .call('ship.pendingMerge', { threadId })
      .then((merge) => live && setPending(merge))
      .catch(() => undefined);
    const off = host.on('ship.pendingMergeChanged', (changed) => {
      if (changed.threadId === threadId) setPending(changed.merge);
    });
    return () => {
      live = false;
      off();
    };
  }, [threadId]);
  return pending;
}

export interface LaterMerge {
  readonly pull: PullRequestSummary;
  readonly method: MergeMethod;
}

/** How it can be merged there, read whole before the person is asked; null when it cannot. */
export async function readMerge(pull: PullRequestSummary): Promise<LaterMerge | null> {
  const detail = await host.call('hosting.pullRequest', { repo: pull.repo, number: pull.number });
  const wanted = getSetting('hosting.mergeMethod');
  const allowed = detail.allowedMergeMethods;
  const method = allowed.includes(wanted) ? wanted : allowed[0];
  return method === undefined ? null : { pull: detail, method };
}

export function mergeLater(threadId: string, { pull, method }: LaterMerge): Promise<unknown> {
  const { repo, number, headSha } = pull;
  return host.call(
    'ship.mergeWhenPassed',
    { threadId, repo, number, method, expectedHead: headSha },
    { timeoutMs: 60_000 },
  );
}

export const letMergeGo = (threadId: string): Promise<unknown> =>
  host.call('ship.dropPendingMerge', { threadId });
