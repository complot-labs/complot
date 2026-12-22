import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../../shared/code';
import type { CompareFile, RunGroup, RunResult } from '../../../../shared/code-groups';
import type { ProviderStatus, Thread } from '../../../../shared/sessions';
import {
  answerLines,
  canKeep,
  groupTitle,
  pairFor,
  runnableTools,
  runState,
  sidebarEntries,
} from './model';

const group: RunGroup = {
  id: 'g',
  projectId: 'p',
  title: 'Add a health check',
  baseCommit: 'c'.repeat(40),
  baseRef: 'origin/main',
  createdAt: 0,
  settledAt: null,
  runs: [
    { id: 'a', threadId: 'a', providerId: 'claude', model: 'Opus', failure: null, kept: false },
    { id: 'b', threadId: 'b', providerId: 'codex', model: 'gpt', failure: null, kept: false },
    {
      id: 'x',
      threadId: null,
      providerId: 'grok',
      model: null,
      failure: { code: 'limit', message: '' },
      kept: false,
    },
  ],
};

const thread = (id: string, patch: Partial<Thread> = {}): Thread =>
  ({
    id,
    title: '',
    titleSource: 'placeholder',
    state: 'idle',
    archivedAt: null,
    ...patch,
  }) as Thread;

describe('keeping a run', () => {
  const result = (files: number, answer: string | null): RunResult =>
    ({ totals: { files, added: files, removed: 0 }, answer }) as unknown as RunResult;

  it('is offered once there is something to keep, and never while its copy is made', () => {
    expect(canKeep('working', undefined)).toBe(false);
    expect(canKeep('working', result(0, null))).toBe(false);
    expect(canKeep('done', result(0, null))).toBe(false);
    expect(canKeep('working', result(1, null))).toBe(true);
    expect(canKeep('failed', result(2, null))).toBe(true);
    expect(canKeep('done', result(0, 'It works already.'))).toBe(true);
    expect(canKeep('preparing', result(1, 'x'))).toBe(false);
    expect(canKeep('archived', result(1, 'x'))).toBe(false);
  });
});

describe('a run’s state', () => {
  it('reads the thread and its worktree', () => {
    const [a, , x] = group.runs;
    if (a === undefined || x === undefined) throw new Error('runs');
    expect(runState(x, undefined, undefined)).toBe('notStarted');
    expect(runState(a, undefined, undefined)).toBe('gone');
    expect(runState(a, thread('a', { state: 'running' }), undefined)).toBe('working');
    expect(runState(a, thread('a', { state: 'waiting' }), undefined)).toBe('needs');
    expect(runState(a, thread('a'), undefined)).toBe('done');
    expect(runState(a, thread('a', { archivedAt: 1 }), undefined)).toBe('archived');
    const preparing = { state: 'preparing', failure: null } as unknown as ThreadWorkspace;
    expect(runState(a, thread('a'), preparing)).toBe('preparing');
    const stopped = {
      state: 'failed',
      failure: { code: 'code.cancelled', message: '' },
    } as unknown as ThreadWorkspace;
    expect(runState(a, thread('a'), stopped)).toBe('stopped');
  });

  it('names the group by a run’s written title, else by the request', () => {
    expect(groupTitle(group, new Map(), 'New thread')).toBe('Add a health check');
    const named = new Map([
      ['b', thread('b', { title: 'Health check', titleSource: 'generated' })],
    ]);
    expect(groupTitle(group, named, 'New thread')).toBe('Health check');
    expect(groupTitle({ ...group, title: '' }, new Map(), 'New thread')).toBe('New thread');
  });
});

describe('a card’s answer', () => {
  it('shows the first lines as words, without their Markdown marks', () => {
    expect(
      answerLines(
        '## Done\n\nHere is **bold** text with `code`.\n- First point\n```ts\nconst a = 1;\n```\nMore',
        4,
      ),
    ).toBe('Done\nHere is bold text with code.\n• First point\nconst a = 1;');
    expect(answerLines('\n  \n')).toBeNull();
  });
});

describe('the sidebar', () => {
  it('puts the runs of a group together where its first run stands', () => {
    const member = { group };
    const entries = sidebarEntries(
      [{ id: 't1' }, { id: 'b' }, { id: 't2' }, { id: 'a' }],
      new Map([
        ['a', member],
        ['b', member],
      ]),
    );
    expect(entries.map((entry) => (entry.kind === 'thread' ? entry.thread.id : 'group'))).toEqual([
      't1',
      'group',
      't2',
    ]);
    const listed = entries[1];
    // In the order the runs were chosen, not the order of activity.
    expect(listed?.kind === 'group' ? listed.threads.map((entry) => entry.id) : []).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('the tools a run may use', () => {
  it('leaves out a tool that is not ready or at its limit', () => {
    const providers = [
      { id: 'claude', state: 'ready' },
      { id: 'codex', state: 'signedOut' },
      { id: 'opencode', state: 'ready' },
    ] as ProviderStatus[];
    const limits = [
      {
        providerId: 'opencode',
        account: null,
        state: 'unknown' as const,
        windows: [],
        updatedAt: null,
        unavailable: null,
        refusal: { text: 'Free usage limit reached.', at: 1 },
      },
    ];
    expect(runnableTools(providers, limits).map((provider) => provider.id)).toEqual(['claude']);
    expect(runnableTools(providers, undefined).map((provider) => provider.id)).toEqual([
      'claude',
      'opencode',
    ]);
  });
});

describe('side by side', () => {
  const file = (ids: string[]): CompareFile => ({
    path: 'a.ts',
    byRun: Object.fromEntries(
      ids.map((id) => [
        id,
        { path: 'a.ts', oldPath: null, status: 'modified', added: 1, removed: 0, binary: false },
      ]),
    ),
  });

  it('shows the runs that touched the file first, and the pair the person picked', () => {
    expect(pairFor(['a', 'b', 'c'], file(['c']), null)).toEqual(['c', 'a']);
    expect(pairFor(['a', 'b', 'c'], file(['b', 'c']), null)).toEqual(['b', 'c']);
    expect(pairFor(['a', 'b', 'c'], file(['b']), ['a', 'c'])).toEqual(['a', 'c']);
    expect(pairFor(['a', 'b'], file([]), ['a', 'z'])).toEqual(['a', 'b']);
    expect(pairFor(['a'], file(['a']), null)).toBeNull();
  });
});
