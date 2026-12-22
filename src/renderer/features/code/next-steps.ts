/**
 * What the new-thread screen offers besides starting something: up to three real next steps in
 * the chosen project, read from what the sidebar already knows, so they stand there with the
 * screen. What waits for the person comes first, and a thread is offered once. Changes in the
 * project's own folder are read by the host and take the last place, so nothing moves when they
 * arrive. Pure.
 */
import type { Suggestion } from '../../../shared/code';
import { type Thread, waitsForPerson } from '../../../shared/sessions';
import { activityOf, projectIdOf, pullOnLine } from './derive';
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

const TO_DO = new Set<PullRequestGlyph>(['conflicts', 'failed', 'changes', 'ready']);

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
  const latest = (test: (thread: Thread) => boolean): Thread | undefined =>
    threads.find((thread) => !used.has(thread.id) && test(thread));
  const rests = (thread: Thread): boolean =>
    thread.state === 'idle' &&
    !waitsForPerson(thread) &&
    data.workspaces.get(thread.id)?.state !== 'failed';

  const waits = latest((thread) => thread.state !== 'running' && !rests(thread));
  if (waits !== undefined) {
    add({ kind: waitsForPerson(waits) ? 'asks' : 'failed', threadId: waits.id });
  }
  const standing = (id: string): PullRequestGlyph | undefined =>
    pullOnLine(data.pullRequests.get(id), data.workspaces.get(id));
  const sent = latest((thread) => {
    const pull = standing(thread.id);
    return rests(thread) && pull !== undefined && TO_DO.has(pull);
  });
  if (sent !== undefined) {
    add({ kind: 'pull', threadId: sent.id, pull: standing(sent.id) as PullToDo });
  }
  for (let count = 0; count < MOST_CHANGED; count++) {
    const changed = latest(
      (thread) =>
        rests(thread) &&
        (data.workspaces.get(thread.id)?.changes?.files ?? 0) > 0 &&
        !data.pullRequests.has(thread.id),
    );
    if (changed === undefined) break;
    add({ kind: 'changed', threadId: changed.id });
  }
  // Only the thread that really is the last one is called so.
  const last = threads[0];
  if (last !== undefined && rests(last) && !used.has(last.id)) {
    add({ kind: 'last', threadId: last.id });
  }
  if (suggested.some((entry) => entry.kind === 'review')) add({ kind: 'review' });
  return steps;
}
