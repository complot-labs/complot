/**
 * What the window knows of many threads at once, mirrored from the host's `work` domain: each
 * one's work, and the tasks that wait their turn. The board, the sidebar's count and the key to
 * the next thread all read `board`, worked out once per change.
 */
import { useEffect, useMemo } from 'react';
import type { PersonRequest } from '../../../../shared/sessions';
import type { TaskList, ThreadWork } from '../../../../shared/work';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';
import { continuationsNow, useContinuations } from '../../limits';
import { groupsStore, useGroups } from '../compare/store';
import { type CodeData, codeData, useCodeData, view } from '../state';
import { type Board, boardOf, keepLines } from './model';

const works = createStore<ReadonlyMap<string, ThreadWork>>(new Map());
/** What was said of threads since the last drawing: a hundred read one after another draw a few times. */
const said = new Map<string, ThreadWork>();
const SAID_MS = 50;

function hear(work: ThreadWork): void {
  if (said.size === 0) setTimeout(putSaid, SAID_MS);
  said.set(work.threadId, work);
}

function putSaid(): void {
  if (said.size === 0) return;
  const news = [...said];
  said.clear();
  works.set((previous) => new Map([...previous, ...news]));
}
const tasks = createStore<TaskList>({ waiting: [], hold: null });

export function putTasks(list: TaskList): void {
  tasks.set(list);
}

export function useTasks(): TaskList {
  return useStore(tasks);
}

export function useWork(threadId: string | null): ThreadWork | null {
  const all = useStore(works);
  return threadId === null ? null : (all.get(threadId) ?? null);
}

export const workOf = (threadId: string): ThreadWork | null =>
  said.get(threadId) ?? works.get().get(threadId) ?? null;

let following = false;
let loads = 0;

/** Starts mirroring the host. Safe to call more than once. */
export function followWork(): void {
  if (following) return;
  following = true;
  const load = (): void => {
    const run = ++loads;
    host.call('work.overview').then(
      (list) => {
        if (run !== loads) return;
        // What was said before the whole list came is in it.
        said.clear();
        works.set(new Map(list.map((work) => [work.threadId, work])));
      },
      (error: unknown) => reportError('error', error),
    );
    host.call('work.tasks').then(putTasks, () => undefined);
  };
  host.on('work.changed', hear);
  host.on('work.tasksChanged', putTasks);
  host.on('sessions.threadRemoved', ({ id }) => {
    said.delete(id);
    if (!works.get().has(id)) return;
    works.set((previous) => {
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  });
  host.onStatus((status) => {
    if (status === 'connected') load();
  });
  if (host.status === 'connected') load();
}

let last: { readonly key: readonly unknown[]; readonly board: Board } | null = null;

/** The board for these readings; the same object while none of them changed. */
function boardFor(
  data: CodeData,
  known: ReadonlyMap<string, ThreadWork>,
  groups: ReturnType<typeof useGroups>,
  continuations: ReturnType<typeof useContinuations>,
): Board {
  // The day is part of it: what was merged yesterday leaves at midnight.
  const day = new Date().toDateString();
  const { threads, workspaces, pullRequests } = data;
  const key = [threads, workspaces, pullRequests, known, groups, continuations, day];
  if (last !== null && key.every((part, index) => part === last?.key[index])) return last.board;
  const board = keepLines(
    last?.board ?? null,
    boardOf({
      threads: data.threads,
      workspaces: data.workspaces,
      works: known,
      groups,
      pullRequests: data.pullRequests,
      continuing: new Set(continuations.map((entry) => entry.threadId)),
      now: Date.now(),
    }),
  );
  last = { key, board };
  return board;
}

export function useBoard(): Board {
  followWork();
  const data = useCodeData();
  const known = useStore(works);
  const groups = useGroups();
  const continuations = useContinuations();
  return boardFor(data, known, groups, continuations);
}

/** The board as it stands now, outside a component. */
export function boardNow(): Board {
  putSaid();
  return boardFor(codeData.get(), works.get(), groupsStore.get(), continuationsNow());
}

const SETTLE_MS = 300;

/**
 * While the board is on screen: git is asked where the worktrees stand when it opens, and again
 * for the threads whose turn ended, whose files changed or whose branch was renamed since.
 */
export function useFreshWork(on: boolean): void {
  const data = useCodeData();
  const marks = useMemo(() => {
    const next = new Map<string, string>();
    for (const thread of data.threads.values()) {
      const workspace = data.workspaces.get(thread.id);
      if (thread.archivedAt !== null || workspace === undefined || !workspace.repository) continue;
      if (thread.state === 'running' || workspace.state !== 'ready') continue;
      const { changes, branch } = workspace;
      next.set(thread.id, `${branch}|${changes?.files}|${changes?.added}|${changes?.removed}`);
    }
    return next;
  }, [data.threads, data.workspaces]);
  const seen = useMemo(() => new Map<string, string>(), []);
  useEffect(() => {
    if (!on) {
      // Closed: everything is read again the next time.
      seen.clear();
      return;
    }
    const timer = setTimeout(() => {
      const ids: string[] = [];
      for (const [id, mark] of marks) if (seen.get(id) !== mark) ids.push(id);
      for (const id of seen.keys()) if (!marks.has(id)) seen.delete(id);
      for (const id of ids) seen.set(id, marks.get(id) as string);
      for (let at = 0; at < ids.length; at += 500) {
        host.call('work.read', { threadIds: ids.slice(at, at + 500) }).catch(() => undefined);
      }
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [on, marks, seen]);
}

// ---------------------------------------------------------------------- asks

const asks = createStore<ReadonlyMap<string, PersonRequest>>(new Map());

/** What a waiting thread asks, read once per request; null while it is read. */
export function useAsk(threadId: string, requestId: string | null): PersonRequest | null {
  const known = useStore(asks);
  const ask = requestId === null ? undefined : known.get(requestId);
  useEffect(() => {
    if (requestId === null || asks.get().has(requestId)) return;
    host.call('work.ask', { threadId }).then(
      (request) => {
        if (request === null) return;
        asks.set((previous) => new Map([...previous, [request.id, request] as const].slice(-60)));
      },
      () => undefined,
    );
  }, [threadId, requestId]);
  return ask ?? null;
}

/** The board was opened to see what was just started: no question stands open over it. */
export const boardAim = createStore(false);

/** Shows everything in progress in the main area; `started`: at what works. */
export function openBoard(started = false): void {
  boardAim.set(started);
  if (view.get().kind !== 'board') view.set({ kind: 'board' });
}
