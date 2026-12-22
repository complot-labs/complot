/**
 * What the new-thread screen offers besides starting something: up to three real next steps in
 * the chosen project, read from what the sidebar already knows, so they stand there with the
 * screen. Who waits for an answer comes first, then all that is broken, then what is ready; what is
 * only newer fills a place that is left. A thread is offered once. Changes in the
 * project's own folder are read by the host and take the last place, so nothing moves when they
 * arrive. Pure.
 */
import type { Suggestion } from '../../../shared/code';
import { type Thread, waitsForPerson } from '../../../shared/sessions';
import { activityOf, projectIdOf } from './derive';
import { pullOnLine } from './pull-news';
import type { CodeData, PullRequestGlyph } from './state';

/** A pull request that has something left for the person to do. */
export type PullToDo = Extract<PullRequestGlyph, 'conflicts' | 'failed' | 'changes' | 'ready'>;

export type NextStep =
  /** Its last turn failed, it asks something, its changes went nowhere yet, or it is the last one. */
  | { readonly kind: 'failed' | 'asks' | 'changed' | 'last'; readonly threadId: string }
  /** Its pull request can be moved on. */
  | { readonly kind: 'pull'; readonly threadId: string; readonly pull: PullToDo }
  /** The project's folder has changes nobody committed. */
  | { readonly kind: 'review' };

export const MOST_STEPS = 3;
/** Threads with changes that went nowhere: two, so other kinds of step keep a place. */
const MOST_CHANGED = 2;

/** A pull request that does not go on until somebody mends it. */
const BROKEN: readonly PullToDo[] = ['conflicts', 'failed', 'changes'];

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
    if (step.kind !== 'review') used.add(step.threadId);
    steps.push(step);
  };
  const free = (): Thread[] => threads.filter((thread) => !used.has(thread.id));
  const rests = (thread: Thread): boolean =>
    thread.state === 'idle' &&
    !waitsForPerson(thread) &&
    data.workspaces.get(thread.id)?.state !== 'failed';
  const pullOf = (thread: Thread): PullRequestGlyph | undefined =>
    rests(thread)
      ? pullOnLine(data.pullRequests.get(thread.id), data.workspaces.get(thread.id))
      : undefined;

  for (const thread of free()) {
    if (waitsForPerson(thread)) add({ kind: 'asks', threadId: thread.id });
  }
  for (const thread of free()) {
    if (thread.state !== 'running' && !waitsForPerson(thread) && !rests(thread)) {
      add({ kind: 'failed', threadId: thread.id });
    }
  }
  for (const thread of free()) {
    const pull = BROKEN.find((state) => state === pullOf(thread));
    if (pull !== undefined) add({ kind: 'pull', threadId: thread.id, pull });
  }
  for (const thread of free()) {
    if (pullOf(thread) === 'ready') add({ kind: 'pull', threadId: thread.id, pull: 'ready' });
  }
  const changed = free().filter(
    (thread) =>
      rests(thread) &&
      (data.workspaces.get(thread.id)?.changes?.files ?? 0) > 0 &&
      !data.pullRequests.has(thread.id),
  );
  for (const thread of changed.slice(0, MOST_CHANGED))
    add({ kind: 'changed', threadId: thread.id });
  // Only the thread that really is the last one is called so.
  const last = threads[0];
  if (last !== undefined && rests(last) && !used.has(last.id)) {
    add({ kind: 'last', threadId: last.id });
  }
  if (suggested.some((entry) => entry.kind === 'review')) add({ kind: 'review' });
  return steps;
}
