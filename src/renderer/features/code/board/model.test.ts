import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../../shared/code';
import type { RunGroup } from '../../../../shared/code-groups';
import type { PullRequestSummary } from '../../../../shared/hosting';
import type { Thread } from '../../../../shared/sessions';
import type { ThreadWork } from '../../../../shared/work';
import type { PullRequestGlyph } from '../state';
import { type Board, boardOf, cursorOf, keepLines, type Line, nextNeed, waysHome } from './model';

const NOW = new Date(2026, 5, 10, 15, 0).getTime();
const HOUR = 60 * 60_000;

interface Made {
  readonly thread?: Partial<Thread>;
  readonly workspace?: Partial<ThreadWorkspace>;
  readonly work?: Partial<ThreadWork>;
}

describe('files that only came with a thread’s copy', () => {
  const changes = { files: 24, added: 228, removed: 111 };
  const failed = {
    turnId: 't',
    state: 'done' as const,
    failed: ['types'],
    sentAt: null,
  };

  it('are no work to take home: the thread is on no list', () => {
    const { ready, needs } = board({
      theirs: { workspace: { changes: { ...changes, brought: true } } },
      // An agent started it, and it changed nothing.
      handed: {
        thread: { queued: [] },
        workspace: { changes: { ...changes, brought: true } },
        work: { handed: true },
      },
      checked: { workspace: { changes: { ...changes, brought: true } }, work: { checks: failed } },
    });
    expect([...ready, ...needs]).toEqual([]);
  });

  it('are with the thread’s own work once it has any', () => {
    const { ready, needs } = board({
      edited: { workspace: { changes } },
      committed: { workspace: { changes: { ...changes, brought: true } }, work: { ahead: 1 } },
      handed: { thread: { queued: [] }, workspace: { changes }, work: { handed: true } },
    });
    expect(ready.map((line) => line.thread.id).sort()).toEqual(['committed', 'edited']);
    expect(needs.map((line) => line.thread.id)).toEqual(['handed']);
  });
});

const pull = (change: Partial<PullRequestSummary> = {}): PullRequestSummary => ({
  repo: { host: 'github', owner: 'acme', name: 'shop' },
  number: 7,
  title: 'A change',
  url: 'https://example.invalid/7',
  state: 'open',
  draft: false,
  headBranch: 'work',
  headSha: 'head',
  baseBranch: 'main',
  author: 'me',
  createdAt: NOW - 5 * HOUR,
  updatedAt: NOW - HOUR,
  mergedAt: null,
  mergeable: true,
  mergeableState: 'clean',
  reviewDecision: null,
  checks: { state: 'passed', total: 1, passed: 1, failed: 0, pending: 0 },
  ...change,
});

function board(
  made: Readonly<Record<string, Made>>,
  rest: {
    groups?: RunGroup[];
    continuing?: string[];
    pullRequests?: Record<string, PullRequestGlyph>;
  } = {},
): Board {
  const threads = new Map<string, Thread>();
  const workspaces = new Map<string, ThreadWorkspace>();
  const works = new Map<string, ThreadWork>();
  for (const [id, { thread, workspace, work }] of Object.entries(made)) {
    threads.set(id, {
      id,
      scope: { kind: 'project', projectId: 'p' },
      title: id,
      state: 'idle',
      archivedAt: null,
      updatedAt: NOW - HOUR,
      pendingRequestId: null,
      ...thread,
    } as Thread);
    workspaces.set(id, {
      threadId: id,
      projectId: 'p',
      kind: 'worktree',
      state: 'ready',
      changes: null,
      activeAt: NOW - HOUR,
      ...workspace,
    } as ThreadWorkspace);
    works.set(id, {
      threadId: id,
      base: 'main',
      head: 'head',
      ahead: 0,
      unpushed: null,
      unfinished: false,
      pull: null,
      checks: null,
      merged: null,
      folder: null,
      ...work,
    });
  }
  return boardOf({
    threads,
    workspaces,
    works,
    groups: new Map((rest.groups ?? []).map((group) => [group.id, group])),
    pullRequests: new Map(Object.entries(rest.pullRequests ?? {})),
    continuing: new Set(rest.continuing ?? []),
    now: NOW,
  });
}

const ids = (lines: readonly { readonly thread: Thread }[]): string[] =>
  lines.map((line) => line.thread.id);
const changes = { files: 2, added: 5, removed: 1 };
const failing = { turnId: 't', state: 'done', failed: ['lint'], sentAt: null } as const;

describe('what an agent started and is done with', () => {
  const thread = { queued: [], lapsed: null } as Partial<Thread>;
  const ids = (lines: Board['needs']): string[] => lines.map((line) => line.thread.id);

  it('needs the person until it is home, with the words and acts of work that is ready', () => {
    const made = board({
      theirs: { thread, work: { ahead: 2, handed: true } },
      own: { thread, work: { ahead: 2 } },
      pull: { thread, work: { ahead: 1, handed: true, unpushed: 0, pull: pull() } },
      review: {
        thread,
        work: {
          ahead: 1,
          handed: true,
          unpushed: 0,
          pull: pull({ mergeableState: 'blocked', reviewDecision: 'reviewRequired' }),
        },
      },
      nothing: { thread, work: { handed: true } },
      home: {
        thread,
        work: {
          handed: true,
          merged: { id: 'm', threadId: 'home', base: 'main', at: NOW - HOUR, files: 1 },
        },
      },
      again: { thread: { ...thread, state: 'running' }, work: { ahead: 2, handed: true } },
    });
    expect(ids(made.needs).sort()).toEqual(['pull', 'theirs']);
    expect(made.needs.map((line) => line.need)).toEqual([null, null]);
    // The person was in their own: it is ready, and nothing asks for them.
    expect(ids(made.ready)).toEqual(['own']);
    expect(ids(made.pull)).toEqual(['review']);
    expect(ids(made.working)).toEqual(['again']);
    expect(ids(made.merged)).toEqual(['home']);
  });

  it('comes after what stands still until the person acts', () => {
    const made = board({
      done: { thread, work: { ahead: 2, handed: true }, workspace: { activeAt: NOW - 9 * HOUR } },
      asks: { thread: { ...thread, state: 'waiting', pendingRequestId: 'r' } },
    });
    expect(ids(made.needs)).toEqual(['asks', 'done']);
    expect(nextNeed(made.needs, 'asks', cursorOf(made.needs[0] as never))?.thread.id).toBe('done');
  });
});

describe('everything in progress', () => {
  it('counts what was asked when the app closed as an ask, before anything it left behind', () => {
    const lapsed = { requestId: 'r', itemId: 'i', turnId: 't', title: 'Run it?', at: 1 };
    const all = board({
      asked: { thread: { lapsed: { ...lapsed, type: 'approval' } }, workspace: { changes } },
    });
    expect(all.needs.map((line) => line.need)).toEqual(['ask']);
    expect(all.ready).toEqual([]);
  });

  it('puts each thread where its next step is, and leaves out one with nothing to do', () => {
    const all = board({
      asks: { thread: { state: 'waiting' } },
      broke: { thread: { state: 'failed' } },
      lint: { workspace: { changes }, work: { checks: failing } },
      done: { workspace: { changes } },
      committed: { work: { ahead: 2 } },
      open: { work: { ahead: 2, pull: pull() } },
      runs: { thread: { state: 'running' } },
      copying: { workspace: { state: 'preparing' } },
      talk: {},
      away: { thread: { archivedAt: NOW, state: 'failed' } },
    });
    expect(ids(all.needs)).toEqual(['asks', 'broke', 'lint']);
    expect(ids(all.ready).sort()).toEqual(['committed', 'done']);
    expect(ids(all.pull)).toEqual(['open']);
    expect(ids(all.working).sort()).toEqual(['copying', 'runs']);
    expect(all.merged).toEqual([]);
  });

  it('counts what a pull request asks for, until its answer waits to be sent', () => {
    const states: Record<string, Partial<PullRequestSummary>> = {
      conflicts: { mergeable: false },
      checks: { checks: { state: 'failed', total: 1, passed: 0, failed: 1, pending: 0 } },
      review: { reviewDecision: 'changesRequested' },
    };
    const asked = board(
      Object.fromEntries(
        Object.entries(states).map(([id, change]) => [id, { work: { pull: pull(change) } }]),
      ),
    );
    expect(asked.needs.map((line) => line.need).sort()).toEqual([
      'pullChecks',
      'pullConflicts',
      'pullReview',
    ]);
    // The agent fixed it: what is new here is to be looked at and pushed.
    const fixed = board({
      changed: { workspace: { changes }, work: { pull: pull(states.checks) } },
      committed: { work: { head: 'newer', pull: pull(states.checks) } },
    });
    expect(fixed.needs).toEqual([]);
    expect(ids(fixed.ready).sort()).toEqual(['changed', 'committed']);
    expect(waysHome(fixed.ready[0] as Board['ready'][number], true)).toEqual(['push']);
  });

  it('offers nothing of a pull request while the agent is at work on it', () => {
    const failed = pull({
      checks: { state: 'failed', total: 1, passed: 0, failed: 1, pending: 0 },
    });
    const all = board({ a: { thread: { state: 'running' }, work: { pull: failed } } });
    expect(ids(all.working)).toEqual(['a']);
    expect(all.working[0]?.step).toBeNull();
  });

  it('knows of a pull request nobody has read yet, and never offers to open another', () => {
    const all = board(
      {
        unsent: { workspace: { changes } },
        sent: { work: { ahead: 2 } },
        over: { work: { ahead: 2 } },
      },
      { pullRequests: { unsent: 'open', sent: 'open', over: 'closed' } },
    );
    expect(ids(all.pull)).toEqual(['sent']);
    expect(ids(all.ready).sort()).toEqual(['over', 'unsent']);
    const unsent = all.ready.find((line) => line.thread.id === 'unsent');
    expect(waysHome(unsent as Board['ready'][number], true)).toEqual(['push']);
  });

  it('does not ask again about a failure that was sent, or a limit that lifts by itself', () => {
    const all = board(
      {
        sent: { workspace: { changes }, work: { checks: { ...failing, sentAt: 1 } } },
        limit: { thread: { state: 'failed' } },
      },
      { continuing: ['limit'] },
    );
    expect(all.needs).toEqual([]);
    expect(ids(all.ready)).toEqual(['sent']);
    expect(ids(all.working)).toEqual(['limit']);
  });

  it('shows what was merged today, here or on the code host, archived or not', () => {
    const merged = { id: 'm', threadId: 'here', base: 'main', at: NOW - HOUR, files: 1 };
    const all = board({
      here: { work: { merged } },
      host: {
        thread: { archivedAt: NOW },
        // Squashed: the branch's own commits are not in the base, and it is home all the same.
        work: { ahead: 3, pull: pull({ state: 'merged', mergedAt: NOW - 2 * HOUR }) },
      },
      before: { work: { merged: { ...merged, at: NOW - 24 * HOUR } } },
      wentOn: { workspace: { changes }, work: { merged } },
    });
    expect(ids(all.merged)).toEqual(['here', 'host']);
    expect(ids(all.ready)).toEqual(['wentOn']);
  });

  it('tells the project folder’s own work of the thread that did it', () => {
    const all = board({
      did: { workspace: { kind: 'root' }, work: { base: null, folder: changes } },
      read: { workspace: { kind: 'root' }, work: { base: null } },
    });
    expect(ids(all.ready)).toEqual(['did']);
    // It is home already: committing it is the thread's own git action.
    expect(waysHome(all.ready[0] as Board['ready'][number], true)).toEqual([]);
  });

  it('makes one line of one request on several tools once every run rests', () => {
    const run = (id: string) => ({ id, threadId: id, kept: false }) as RunGroup['runs'][number];
    const group = { id: 'g', projectId: 'p', runs: [run('a'), run('b')] } as unknown as RunGroup;
    const resting = board(
      { a: { workspace: { changes } }, b: { thread: { state: 'failed' } } },
      {
        groups: [group],
      },
    );
    expect(resting.compare.map((line) => line.group.id)).toEqual(['g']);
    expect([...resting.ready, ...resting.needs]).toEqual([]);
    const busy = board(
      { a: { workspace: { changes } }, b: { thread: { state: 'waiting' } } },
      {
        groups: [group],
      },
    );
    expect(busy.compare).toEqual([]);
    expect(ids(busy.needs)).toEqual(['b']);
  });

  it('offers the way home the project has', () => {
    const [line] = board({ a: { workspace: { changes } } }).ready;
    const [homeless] = board({ a: { workspace: { changes }, work: { base: null } } }).ready;
    expect(waysHome(line as Board['ready'][number], true)).toEqual(['open', 'merge']);
    expect(waysHome(line as Board['ready'][number], false)).toEqual(['merge']);
    expect(waysHome(homeless as Board['ready'][number], false)).toEqual([]);
  });

  it('takes a pull request’s next step from the rules of its card', () => {
    const checks = (state: 'pending' | 'failed' | 'none'): Partial<PullRequestSummary> => ({
      checks: { state, total: 2, passed: 0, failed: state === 'failed' ? 2 : 0, pending: 0 },
    });
    const stepOf = (change: Partial<PullRequestSummary>, work: Partial<ThreadWork> = {}) => {
      const all = board({ a: { work: { pull: pull(change), ...work } } });
      const [line] = [...all.needs, ...all.ready, ...all.pull];
      return [line?.stage, line?.step?.kind];
    };
    expect(stepOf({})).toEqual(['pull', 'merge']);
    expect(stepOf({ draft: true })).toEqual(['pull', 'ready']);
    expect(stepOf({ mergeableState: 'behind' })).toEqual(['pull', 'update']);
    expect(stepOf(checks('pending'))).toEqual(['pull', 'whenPassed']);
    expect(stepOf({ mergeable: null })).toEqual(['pull', 'settling']);
    expect(stepOf({ mergeableState: 'blocked', reviewDecision: 'reviewRequired' })).toEqual([
      'pull',
      'elsewhere',
    ]);
    expect(stepOf(checks('failed'))).toEqual(['needs', 'fix']);
    expect(stepOf(checks('failed'), { head: 'newer' })).toEqual(['ready', 'ship']);
    // Updated on the code host: the thread is behind its own pull request, with nothing to push.
    expect(stepOf({ headSha: 'updated' }, { unpushed: 0 })).toEqual(['pull', 'merge']);
    expect(stepOf({ headSha: 'updated' }, { unpushed: 1 })).toEqual(['ready', 'ship']);
  });
});

describe('a board made again', () => {
  it('keeps the line of every thread that says what it said', () => {
    const dirty = { workspace: { changes: { files: 1, added: 1, removed: 0 } } };
    const before = board({ still: dirty, moved: dirty });
    const [still, moved] = ['still', 'moved'].map((id) =>
      before.ready.find((line) => line.thread.id === id),
    ) as [Line, Line];
    // The one thread spoke; everything known of the other is what it was.
    const again: Board = {
      ...before,
      ready: [{ ...still }, { ...moved, thread: { ...moved.thread, updatedAt: NOW } }],
    };
    const after = keepLines(before, again);
    expect(after.ready[0]).toBe(still);
    expect(after.ready[1]).toBe(again.ready[1]);
    expect(after.ready[1]).not.toBe(moved);
    // A pull request seen since, or a step that time alone changed, is news of the line too.
    const news: Board = {
      ...before,
      ready: [
        { ...still, linked: !still.linked },
        { ...moved, step: { kind: 'waiting' } },
      ],
    };
    expect(keepLines(before, news).ready).toEqual(news.ready);
  });
});

describe('the next one that waits', () => {
  const waiting = (at: number): Made => ({ thread: { state: 'waiting', updatedAt: at } });
  const { needs } = board({
    late: waiting(NOW - HOUR),
    early: waiting(NOW - 3 * HOUR),
    middle: waiting(NOW - 2 * HOUR),
    broke: { thread: { state: 'failed', updatedAt: NOW - 9 * HOUR } },
  });
  const next = (onScreen: string | null, after: string | null, list = needs): string | null => {
    const line = needs.find((entry) => entry.thread.id === after);
    return nextNeed(list, onScreen, line === undefined ? null : cursorOf(line))?.thread.id ?? null;
  };

  it('is what holds an agent up, the longest first, then the rest', () => {
    expect(ids(needs)).toEqual(['early', 'middle', 'late', 'broke']);
    expect(next(null, null)).toBe('early');
  });

  it('keeps its order and its hours after the app was closed and opened', () => {
    const lapsed = (at: number): Made => ({
      thread: {
        state: 'idle',
        updatedAt: NOW,
        lapsed: {
          requestId: 'r',
          itemId: 'i',
          turnId: 't',
          title: 'Run it?',
          at,
          type: 'approval',
        },
      },
    });
    const after = board({ late: lapsed(NOW - HOUR), early: lapsed(NOW - 9 * HOUR) }).needs;
    expect(ids(after)).toEqual(['early', 'late']);
    expect(after.map((line) => line.at)).toEqual([NOW - 9 * HOUR, NOW - HOUR]);
  });

  it('goes on from the last one, answered or passed over, and round to the beginning', () => {
    expect(next('early', 'early')).toBe('middle');
    const answered = needs.filter((line) => line.thread.id !== 'middle');
    expect(next('middle', 'middle', answered)).toBe('late');
    expect(next('broke', 'broke')).toBe('early');
  });

  it('passes over the one on screen, and says so when nothing else waits', () => {
    expect(next('early', null)).toBe('middle');
    expect(next('early', null, needs.slice(0, 1))).toBeNull();
    expect(next('talk', 'early', needs.slice(0, 1))).toBe('early');
  });
});
