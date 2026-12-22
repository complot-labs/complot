/** A plan's tasks as records: fresh, started again, stopped, and what is said of them. */
import type { TaskOwner, TaskTry } from '../../shared/goals';
import type { ResultForModel } from './framing';
import type { TaskRecord } from './store';

/** A task as the chief's `plan` tool names it. */
export interface TaskDraft {
  readonly title: string;
  readonly task: string;
  readonly done: string;
  readonly owner: TaskOwner;
  readonly others: readonly TaskOwner[];
  readonly after: readonly number[];
  readonly readAtEnd: boolean;
  readonly pullRequest: boolean;
}

export function sameOwner(a: TaskOwner, b: TaskOwner): boolean {
  if (a.kind === 'agent') return b.kind === 'agent' && a.agentId === b.agentId;
  return b.kind === 'code' && a.projectId === b.projectId;
}

export const ownerWords = (owner: TaskOwner): string =>
  owner.kind === 'code' ? `Code in ${owner.name}` : owner.name;

export function freshTask(draft: TaskDraft, number: number): TaskRecord {
  return {
    number,
    title: draft.title,
    task: draft.task,
    done: draft.done,
    after: [...new Set(draft.after)].sort((a, b) => a - b),
    owner: draft.owner,
    others: draft.others.filter((other) => !sameOwner(other, draft.owner)),
    readAtEnd: draft.readAtEnd,
    pullRequest: draft.pullRequest,
    state: 'waiting',
    result: null,
    code: null,
    error: null,
    threadId: null,
    turnId: null,
    words: [],
    unheard: [],
    skipped: false,
    tries: [],
    startedAt: null,
    endedAt: null,
    delegationId: null,
    workId: null,
    failures: 0,
    sentBack: 0,
    again: null,
    goesOn: false,
    byPerson: false,
    told: false,
  };
}

/** Stopped, and the chief needs no telling: whoever stopped it said so. */
export function stopped(task: TaskRecord, now: number): TaskRecord {
  return {
    ...task,
    state: 'stopped',
    skipped: false,
    delegationId: null,
    workId: null,
    unheard: [],
    endedAt: now,
    told: true,
  };
}

/**
 * Ready to start once more, with what to do differently: in the conversation that did it before
 * (`goesOn`), or afresh, with nothing behind it.
 */
export function restarted(
  task: TaskRecord,
  again: TaskRecord['again'],
  goesOn: boolean,
): TaskRecord {
  return {
    ...task,
    state: 'waiting',
    skipped: false,
    again,
    goesOn,
    ...(goesOn ? {} : { delegationId: null, workId: null }),
    error: null,
    failures: 0,
    startedAt: null,
    endedAt: null,
    told: false,
  };
}

export const tried = (
  task: TaskRecord,
  how: TaskTry['how'],
  why: string | null,
  at: number,
): TaskTry => ({
  owner: task.owner,
  how,
  why: why === null || why.trim() === '' ? null : why.trim().slice(0, 400),
  at,
});

export function resultOf(task: TaskRecord): ResultForModel {
  return {
    number: task.number,
    title: task.title,
    by: ownerWords(task.owner),
    result: task.result,
    code: task.code,
  };
}

/** What a person reads of a task where its owner works: what to do, and what was added to it. */
export function saidOf(task: TaskRecord): string {
  const { again } = task;
  if (task.goesOn && again !== null && again.by !== 'app') return again.why;
  return [task.task, ...task.words].join('\n\n');
}

/** A name for a task the person wrote: its first line, cut between words. */
export function firstWords(text: string, limit = 60): string {
  const line = (text.split(/\r?\n/).find((entry) => entry.trim() !== '') ?? '').trim();
  if (line.length <= limit) return line.replace(/[.,;:]+$/, '');
  const cut = line.slice(0, limit);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > limit / 2 ? space : limit).replace(/[.,;:]+$/, '')}…`;
}
