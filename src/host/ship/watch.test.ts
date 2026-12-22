import { afterEach, describe, expect, it } from 'vitest';
import type { RepoInfo } from '../../shared/git';
import type {
  PullRequestLink,
  PullRequestSummary,
  RepoRef,
  WatchEvent,
  WatchNotice,
} from '../../shared/hosting';
import type { Item, Notice, Thread } from '../../shared/sessions';
import type { ThreadWatch, WatchAction, WatchMode } from '../../shared/ship';
import { silent } from '../git/testing/sandbox';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { pullRequestNumbers } from './links';
import { ShipWatch, shipMigrations } from './watch';

const repo: RepoRef = { host: 'github', owner: 'acme', name: 'widgets' };

const pullRequest: PullRequestSummary = {
  repo,
  number: 7,
  title: 'Add retries',
  url: 'https://github.com/acme/widgets/pull/7',
  state: 'open',
  draft: false,
  headBranch: 'retries',
  headSha: 'a'.repeat(40),
  baseBranch: 'main',
  author: 'pat',
  createdAt: 1,
  updatedAt: 1,
  mergedAt: null,
  mergeable: true,
  mergeableState: 'clean',
  reviewDecision: null,
  checks: { state: 'failed', total: 1, passed: 0, failed: 1, pending: 0 },
};

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 't1',
    scope: { kind: 'scratch' },
    title: 'Retries',
    titleSource: 'person',
    providerId: 'demo',
    controls: {},
    cwd: 'C:/work/widgets',
    state: 'idle',
    pendingRequestId: null,
    unread: false,
    preview: null,
    queued: [],
    context: null,
    createdAt: 1,
    updatedAt: 1,
    archivedAt: null,
    ...overrides,
  };
}

interface World {
  watch: ShipWatch;
  db: Database;
  settings: { watch: WatchMode; maxWakes: number; archiveOnMerge: boolean };
  threads: Map<string, Thread>;
  sent: { threadId: string; text: string }[];
  notes: { threadId: string; notice: Notice }[];
  updates: { id: string; archived: boolean | null; unread: boolean | null }[];
  links: PullRequestLink[];
  unlinked: string[];
  cleaned: { threadId: string; mergedHead: string }[];
  /** Whether the thread's worktree goes when it is asked to. */
  leaves: boolean;
  acted: WatchAction[];
  changed: ThreadWatch[];
  clock: { now: number };
  failSend: boolean;
  /** A message from the person (or `origin` for one that is not theirs). */
  userMessage(text: string, origin?: Extract<Item, { kind: 'user' }>['origin']): void;
  notice(event: WatchEvent): void;
}

const worlds: World[] = [];
afterEach(() => {
  for (const world of worlds.splice(0)) {
    world.watch.stop();
    world.db.close();
  }
});

function world(options: { typingQuietMs?: number } = {}): World {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'ship', migrations: shipMigrations }], silent);
  const state: Omit<World, 'watch' | 'userMessage' | 'notice'> = {
    db,
    settings: { watch: 'notify', maxWakes: 3, archiveOnMerge: false },
    threads: new Map([['t1', thread()]]),
    sent: [],
    notes: [],
    updates: [],
    links: [],
    unlinked: [],
    cleaned: [],
    leaves: true,
    acted: [],
    changed: [],
    clock: { now: 1_000_000 },
    failSend: false,
  };
  let seq = 0;
  const watch: ShipWatch = new ShipWatch({
    db,
    log: silent,
    emit: (event, payload) => {
      if (event === 'acted') state.acted.push(payload as WatchAction);
      if (event === 'watchChanged') state.changed.push(payload as ThreadWatch);
    },
    settings: {
      watch: () => state.settings.watch,
      maxWakes: () => state.settings.maxWakes,
      archiveOnMerge: () => state.settings.archiveOnMerge,
      language: () => 'en',
    },
    sessions: {
      thread: ({ id }) => state.threads.get(id) ?? null,
      send: async ({ threadId, text }) => {
        if (state.failSend) throw new Error('The tool is signed out');
        state.sent.push({ threadId, text });
        // The engine publishes the message as an item of the thread.
        user(threadId, text, null);
      },
      note: (threadId, notice, replace) => {
        const at = replace == null ? -1 : Number(replace.slice('note-'.length)) - 1;
        if (state.notes[at] !== undefined) {
          state.notes[at] = { threadId, notice };
          return `note-${at + 1}`;
        }
        state.notes.push({ threadId, notice });
        return `note-${state.notes.length}`;
      },
      updateThread: async ({ id, archived, unread }) => {
        state.updates.push({ id, archived, unread });
      },
    },
    hosting: {
      link: (threadId, linkRepo, number) => {
        const link: PullRequestLink = {
          threadId,
          repo: linkRepo,
          number,
          createdAt: 1,
          state: 'watching',
        };
        state.links.push(link);
        return link;
      },
      unlink: (threadId) => {
        state.unlinked.push(threadId);
      },
      links: (threadId) => state.links.filter((link) => link.threadId === threadId),
    },
    git: () => ({
      inspect: async (folder) => ({ folder, repo }) as unknown as RepoInfo,
    }),
    leaveWorktree: async (threadId, mergedHead) => {
      state.cleaned.push({ threadId, mergedHead });
      return made.leaves;
    },
    typingQuietMs: options.typingQuietMs ?? 60,
    now: () => state.clock.now,
  });
  const user = (
    threadId: string,
    text: string,
    origin: Extract<Item, { kind: 'user' }>['origin'],
  ): void => {
    const item: Item = {
      id: `u${++seq}`,
      seq,
      turnId: null,
      at: state.clock.now,
      kind: 'user',
      text,
      attachments: [],
      origin,
    };
    watch.onSessions({ type: 'itemsChanged', threadId, ops: [{ op: 'add', item }] });
  };
  const made: World = {
    ...state,
    watch,
    userMessage: (text, origin = null) => user('t1', text, origin),
    notice: (event) => {
      const notice: WatchNotice = {
        threadId: 't1',
        repo,
        number: 7,
        pullRequest,
        event,
        at: state.clock.now,
      };
      watch.onNotice(notice);
    },
  };
  // The object spread copied the primitives: keep the live ones reachable.
  Object.defineProperty(made, 'failSend', {
    get: () => state.failSend,
    set: (value: boolean) => {
      state.failSend = value;
    },
  });
  worlds.push(made);
  return made;
}

const failed: WatchEvent = {
  kind: 'checksFailed',
  failed: [
    {
      id: 'run:1',
      name: 'unit tests',
      url: 'https://github.com/acme/widgets/runs/1',
      excerpt: 'expected 1 to be 2',
    },
  ],
};
const changes: WatchEvent = { kind: 'changesRequested', reviewer: 'sam', body: 'Rename it' };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the watch in a thread', () => {
  it('notifies by default: a notice, the thread unread, and nothing sent to the tool', async () => {
    const w = world();
    w.notice(failed);
    await settle();
    expect(w.sent).toEqual([]);
    expect(w.notes).toHaveLength(1);
    expect(w.notes[0]?.notice).toMatchObject({
      level: 'warn',
      code: 'pullRequest.checksFailed',
      text: 'Checks failed on pull request #7: unit tests',
      subject: { kind: 'pullRequest', id: 'acme/widgets#7' },
    });
    expect(w.updates).toEqual([{ id: 't1', archived: null, unread: true }]);
    expect(w.acted).toMatchObject([{ kind: 'checksFailed', did: 'notified', held: null }]);
  });

  it('says in its own place that what a notice told of is over', async () => {
    const w = world();
    w.notice(failed);
    w.notice({ kind: 'conflicts' });
    w.notice(changes);
    w.notice({ kind: 'conflictsGone' });
    w.notice({ kind: 'checksPassed' });
    await settle();
    expect(w.notes.map(({ notice }) => [notice.level, notice.code, notice.text])).toEqual([
      ['info', 'pullRequest.checksPassNow', 'Checks failed on pull request #7 and pass now'],
      [
        'info',
        'pullRequest.conflictsGone',
        'Pull request #7 had conflicts with main, resolved since',
      ],
      ['warn', 'pullRequest.changesRequested', 'sam requested changes on pull request #7'],
    ]);
    // Once: what comes next is said again, and a state nobody was told of ends in silence.
    w.notice({ kind: 'conflictsGone' });
    w.notice({ kind: 'conflicts' });
    expect(w.notes).toHaveLength(4);
    w.notice({ kind: 'merged' });
    expect(w.notes[3]?.notice.code).toBe('pullRequest.conflictsGone');
  });

  it('writes nothing when the watch is off, for the setting and for one thread', async () => {
    const w = world();
    w.settings.watch = 'off';
    w.notice(failed);
    w.notice(changes);
    w.notice({ kind: 'conflicts' });
    await settle();
    expect(w.notes).toEqual([]);
    expect(w.sent).toEqual([]);

    w.settings.watch = 'wake';
    expect(w.watch.setMode('t1', 'off')).toMatchObject({ mode: 'off', effective: 'off' });
    w.notice(failed);
    await settle();
    expect(w.notes).toEqual([]);
    expect(w.sent).toEqual([]);
    // Back to following the setting.
    expect(w.watch.setMode('t1', null)).toMatchObject({ mode: null, effective: 'wake' });
  });

  it('wakes the tool with the failing details, and with the review when changes are requested', async () => {
    const w = world();
    w.watch.setMode('t1', 'wake');
    w.notice(failed);
    await settle();
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]?.text).toContain('This is open on pull request #7');
    expect(w.sent[0]?.text).toContain('The check “unit tests” fails');
    expect(w.sent[0]?.text).toContain('expected 1 to be 2');
    expect(w.notes).toEqual([]);
    expect(w.acted).toMatchObject([{ kind: 'checksFailed', did: 'woke' }]);

    w.notice(changes);
    await settle();
    expect(w.sent[1]?.text).toContain('sam reviewed it');
    expect(w.sent[1]?.text).toContain('> Rename it');
    expect(w.watch.state('t1').wakes).toBe(2);
    // What it was last woken for is kept, and outlives a change of the mode.
    const last = { kind: 'changesRequested', what: 'sam', headSha: pullRequest.headSha };
    expect(w.changed.at(-1)).toMatchObject({ wakes: 2, lastWake: last });
    expect(w.watch.setMode('t1', null)).toMatchObject({ lastWake: last });
  });

  it('stops waking after the limit in a row and says so, until the person writes', async () => {
    const w = world();
    w.settings.maxWakes = 2;
    w.watch.setMode('t1', 'wake');
    w.notice(failed);
    w.notice(failed);
    await settle();
    expect(w.sent).toHaveLength(2);
    expect(w.watch.state('t1')).toMatchObject({ wakes: 2, limit: 2 });

    w.notice(failed);
    await settle();
    expect(w.sent).toHaveLength(2);
    expect(w.notes.at(-1)?.notice.text).toContain('The agent was not woken again');
    expect(w.acted.at(-1)).toMatchObject({ did: 'notified', held: 'limit' });

    // A message that is not the person's (another agent, a routine) changes nothing.
    w.userMessage('from a routine', { kind: 'routine', routineId: 'r1', name: 'Nightly' });
    expect(w.watch.state('t1').wakes).toBe(2);

    w.userMessage('I fixed the config, try again');
    expect(w.watch.state('t1').wakes).toBe(0);
    w.notice(failed);
    await settle();
    expect(w.sent).toHaveLength(3);
  });

  it('holds an automatic message while the person is writing in that thread', async () => {
    const w = world({ typingQuietMs: 80 });
    w.watch.setMode('t1', 'wake');
    w.watch.typing('t1');
    w.notice(failed);
    await settle();
    expect(w.sent).toEqual([]);

    // Still writing a moment later: it keeps waiting.
    w.clock.now += 60;
    w.watch.typing('t1');
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(w.sent).toEqual([]);

    // Quiet for long enough: it goes.
    w.clock.now += 200;
    await expect.poll(() => w.sent.length, { timeout: 2000 }).toBe(1);
  });

  it('never wakes an archived thread, and tells the person when the tool cannot be woken', async () => {
    const w = world();
    w.watch.setMode('t1', 'wake');
    w.threads.set('t1', thread({ archivedAt: 5 }));
    w.notice(failed);
    await settle();
    expect(w.sent).toEqual([]);
    expect(w.notes).toHaveLength(1);

    w.threads.set('t1', thread());
    w.failSend = true;
    w.notice(changes);
    await settle();
    await settle();
    expect(w.sent).toEqual([]);
    expect(w.notes.at(-1)?.notice.text).toBe('sam requested changes on pull request #7');
    expect(w.watch.state('t1').wakes).toBe(0);
  });

  it('tidies up after a merge: the worktree per the policy, the thread per the setting', async () => {
    const w = world();
    w.notice({ kind: 'merged' });
    await settle();
    expect(w.cleaned).toEqual([{ threadId: 't1', mergedHead: 'a'.repeat(40) }]);
    expect(w.notes.at(-1)?.notice).toMatchObject({
      level: 'info',
      code: 'pullRequest.merged',
      text: 'Pull request #7 was merged. Its worktree was removed.',
    });
    expect(w.updates).toEqual([]);

    w.settings.archiveOnMerge = true;
    w.notice({ kind: 'merged' });
    await settle();
    await settle();
    expect(w.updates).toEqual([{ id: 't1', archived: true, unread: null }]);
  });

  it('says only that it was merged when the thread keeps its worktree', async () => {
    const w = world();
    w.leaves = false;
    w.notice({ kind: 'merged' });
    await settle();
    expect(w.notes.at(-1)?.notice.text).toBe('Pull request #7 was merged');
  });

  it('links a pull request whose address the thread printed, once, and only for its repository', async () => {
    const w = world();
    const tool = (id: string, output: string, status: 'running' | 'done' = 'done'): void => {
      const item: Item = {
        id,
        seq: 1,
        turnId: 'turn-1',
        at: 1,
        kind: 'tool',
        tool: {
          name: 'Bash',
          category: 'command',
          title: 'gh pr create',
          status,
          detail: {
            type: 'command',
            command: 'gh pr create --fill',
            cwd: null,
            output,
            truncated: false,
            exitCode: status === 'done' ? 0 : null,
          },
          startedAt: 1,
          endedAt: status === 'done' ? 2 : null,
          parentItemId: null,
        },
      };
      w.watch.onSessions({ type: 'itemsChanged', threadId: 't1', ops: [{ op: 'replace', item }] });
    };
    tool('a', 'https://github.com/acme/widgets/pull/12', 'running');
    tool('b', 'see https://github.com/other/thing/pull/3 for context');
    await settle();
    expect(w.links).toEqual([]);

    tool('a', 'Creating pull request…\nhttps://github.com/acme/widgets/pull/12\n');
    tool('a', 'Creating pull request…\nhttps://github.com/acme/widgets/pull/12\n');
    await settle();
    await settle();
    expect(w.links.map((link) => link.number)).toEqual([12]);

    // Already linked: another command that prints it adds nothing.
    tool('c', 'https://github.com/acme/widgets/pull/12');
    await settle();
    await settle();
    expect(w.links).toHaveLength(1);
  });

  it('forgets a thread that was removed and stops watching its pull request', () => {
    const w = world();
    w.watch.setMode('t1', 'wake');
    w.watch.onSessions({ type: 'threadRemoved', threadId: 't1' });
    expect(w.unlinked).toEqual(['t1']);
    expect(w.watch.state('t1')).toMatchObject({ mode: null, wakes: 0 });
  });
});

describe('pull request addresses in output', () => {
  it('finds the numbers of this repository only', () => {
    const text = [
      'remote: Create a pull request for "x" on GitHub by visiting:',
      'remote:   https://github.com/acme/widgets/pull/new/x',
      'https://github.com/Acme/Widgets/pull/41',
      'https://github.com/acme/widgets/pull/41#issuecomment-1',
      'https://github.com/acme/widgets-old/pull/9',
      'https://github.com/acme/widgets/pull/42/files',
    ].join('\n');
    expect(pullRequestNumbers(text, repo)).toEqual([41, 42]);
    expect(pullRequestNumbers('nothing here', repo)).toEqual([]);
  });
});
