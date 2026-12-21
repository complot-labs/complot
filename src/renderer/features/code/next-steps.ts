/**
 * What the new-thread screen offers besides starting something: up to three real next steps in
 * the chosen project, read from what the sidebar already knows and what the host adds (a pull
 * request whose checks failed, changes in the project's own folder). One of each kind, the one
 * that waits for the person first, and never the same thread twice. Pure.
 */
import type { Suggestion } from '../../../shared/code';
import type { Thread } from '../../../shared/sessions';
import { activityOf, projectIdOf } from './derive';
import type { CodeData } from './state';

export type NextStep =
  /** A thread of the project: its last turn failed, it asks something, its changes went nowhere yet, or it is the last one. */
  | { readonly kind: 'failed' | 'asks' | 'changed' | 'last'; readonly threadId: string }
  /** A thread's pull request has failing checks: sent to its agent in one press. */
  | { readonly kind: 'checks'; readonly threadId: string; readonly number: number }
  /** The project's folder has changes nobody committed. */
  | { readonly kind: 'review' };

export const MOST_STEPS = 3;

export function nextSteps(
  data: CodeData,
  projectId: string,
  suggested: readonly Suggestion[],
): readonly NextStep[] {
  const threads = [...data.threads.values()]
    .filter((thread) => {
      const workspace = data.workspaces.get(thread.id);
      return thread.archivedAt === null && projectIdOf(thread, workspace) === projectId;
    })
    .sort(
      (a, b) => activityOf(b, data.workspaces.get(b.id)) - activityOf(a, data.workspaces.get(a.id)),
    );
  const steps: NextStep[] = [];
  const used = new Set<string>();
  const add = (step: NextStep): void => {
    if (steps.length >= MOST_STEPS) return;
    if (step.kind !== 'review') {
      if (used.has(step.threadId)) return;
      used.add(step.threadId);
    }
    steps.push(step);
  };
  const latest = (test: (thread: Thread) => boolean): Thread | undefined =>
    threads.find((thread) => !used.has(thread.id) && test(thread));

  const waits = latest(
    (thread) =>
      thread.state === 'waiting' ||
      thread.state === 'failed' ||
      data.workspaces.get(thread.id)?.state === 'failed',
  );
  if (waits !== undefined) {
    add({ kind: waits.state === 'waiting' ? 'asks' : 'failed', threadId: waits.id });
  }
  const checks = suggested.find((entry) => entry.kind === 'checks');
  if (checks !== undefined) {
    add({ kind: 'checks', threadId: checks.threadId, number: checks.number });
  }
  const changed = latest(
    (thread) =>
      thread.state === 'idle' &&
      (data.workspaces.get(thread.id)?.changes?.files ?? 0) > 0 &&
      !data.pullRequests.has(thread.id),
  );
  if (changed !== undefined) add({ kind: 'changed', threadId: changed.id });
  const last = latest((thread) => thread.state === 'idle');
  if (last !== undefined) add({ kind: 'last', threadId: last.id });
  if (suggested.some((entry) => entry.kind === 'review')) add({ kind: 'review' });
  return steps;
}
