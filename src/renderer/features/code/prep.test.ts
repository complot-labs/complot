import { describe, expect, it } from 'vitest';
import type { ThreadWorkspace, WorkspaceStep } from '../../../shared/code';
import type { Item } from '../../../shared/sessions';
import { copyName, copyTitle } from './place';
import {
  firstMessage,
  HANDOVER_MS,
  handingOver,
  itemsShown,
  keepFirst,
  pendingTurn,
  type StartLog,
  startingItems,
  startLines,
  unanswered,
  waitingMessages,
  withWorkspace,
} from './prep';

const workspace = (patch: Partial<ThreadWorkspace> = {}): ThreadWorkspace => ({
  threadId: 't1',
  projectId: 'p1',
  kind: 'worktree',
  folder: null,
  repository: true,
  branch: null,
  baseRef: null,
  state: 'preparing',
  step: 'worktree',
  failure: null,
  pending: { text: 'Hello', attachments: [] },
  pinned: false,
  changes: null,
  activeAt: 1000,
  ...patch,
});

const user = (id: string, turnId: string | null): Item => ({
  id,
  seq: 0,
  turnId,
  at: 1000,
  kind: 'user',
  text: 'Hello',
  attachments: [],
});

/** The log after a run of reports, each a tick later. */
function logAfter(reports: readonly Partial<ThreadWorkspace>[]): StartLog | null {
  let log: StartLog | null = null;
  reports.forEach((patch, index) => {
    log = withWorkspace(log, workspace(patch), 2000 + index);
  });
  return log;
}

const steps = (log: StartLog | null): readonly WorkspaceStep[] =>
  (log?.steps ?? []).map((entry) => entry.step);

describe('the steps of a start', () => {
  it('hands over when the tool has the message, before git is done with the branch', () => {
    const handed = { folder: 'C:/w', step: null, pending: null } as const;
    const log = logAfter([{ step: 'worktree' }, handed, { ...handed, state: 'ready' }]);
    expect(steps(log)).toEqual(['worktree']);
    // Counted from the hand-over: being ready a moment later does not start the clock again.
    expect(log?.readyAt).toBe(2001);
    expect(startLines(log, workspace(handed), true, 1000).at(-1)).toMatchObject({
      step: 'tool',
      state: 'running',
    });
    expect(waitingMessages(workspace(handed))).toEqual([]);
  });

  it('keeps every step in the order it was reported, once', () => {
    const log = logAfter([
      { step: 'worktree' },
      { step: 'worktree' },
      { step: 'files' },
      { step: 'changes' },
      { step: 'changes', branch: 'work' },
    ]);
    expect(steps(log)).toEqual(['worktree', 'files', 'changes']);
    expect(log?.readyAt).toBeNull();
  });

  it('marks the copy ready and keeps its steps for the tool starting', () => {
    const log = logAfter([{ step: 'worktree' }, { step: 'files' }, { state: 'ready', step: null }]);
    expect(steps(log)).toEqual(['worktree', 'files']);
    expect(log?.readyAt).toBe(2002);
    // A later report of the ready thread changes nothing.
    expect(withWorkspace(log, workspace({ state: 'ready', step: null }), 9000)).toBe(log);
  });

  it('keeps nothing for a thread that was not seen being made, or runs in a folder', () => {
    expect(withWorkspace(null, workspace({ state: 'ready', step: null }), 1)).toBeNull();
    expect(withWorkspace(null, workspace({ kind: 'root', state: 'ready', step: null }), 1)).toBe(
      null,
    );
  });

  it('forgets a failed start and lists a new try from its first step', () => {
    const failed = logAfter([{ step: 'fetch' }, { state: 'failed', step: null }]);
    expect(failed).toBeNull();
    const again = logAfter([
      { step: 'worktree' },
      { state: 'ready', step: null },
      { state: 'preparing', step: 'fetch' },
    ]);
    expect(steps(again)).toEqual(['fetch']);
  });
});

describe('the lines under the first message', () => {
  it('lists the steps done above the one running while the copy is made', () => {
    const log = logAfter([{ step: 'worktree' }, { step: 'files' }]);
    expect(startLines(log, workspace({ step: 'files' }), false, 1000)).toEqual([
      { step: 'worktree', state: 'done', since: 2000 },
      { step: 'files', state: 'running', since: 2001 },
    ]);
  });

  it('says the copy is being made before the first report arrives', () => {
    expect(startLines(null, workspace(), false, 1000)).toEqual([
      { step: 'worktree', state: 'running', since: 1000 },
    ]);
  });

  it('ends with the tool starting, every step of the copy done', () => {
    const log = logAfter([
      { step: 'worktree' },
      { step: 'changes' },
      { state: 'ready', step: null },
    ]);
    const lines = startLines(log, workspace({ state: 'ready', step: null }), true, 1000);
    expect(lines.map((line) => [line.step, line.state])).toEqual([
      ['worktree', 'done'],
      ['changes', 'done'],
      ['tool', 'running'],
    ]);
    expect(lines.at(-1)?.since).toBe(2002);
  });

  it('stays through the moment between the copy being ready and its turn being reported', () => {
    const log = logAfter([{ step: 'worktree' }, { state: 'ready', step: null }]);
    const ready = workspace({ state: 'ready', step: null });
    expect(handingOver(log, false, 2001 + 30)).toBe(true);
    expect(handingOver(log, false, 2001 + HANDOVER_MS)).toBe(false);
    expect(handingOver(log, true, 2001 + 30)).toBe(false);
    expect(handingOver(null, false, 0)).toBe(false);
    expect(startLines(log, ready, false, 1000)).toEqual([]);
    expect(startLines(log, ready, false, 1000, true).map((line) => line.step)).toEqual([
      'worktree',
      'tool',
    ]);
  });

  it('is one line in the project folder, and nothing once nothing runs', () => {
    const root = workspace({ kind: 'root', state: 'ready', step: null });
    expect(startLines(null, root, true, 1000)).toEqual([
      { step: 'tool', state: 'running', since: 1000 },
    ]);
    expect(startLines(null, root, false, 1000)).toEqual([]);
    expect(startLines(null, undefined, false, 1000)).toEqual([]);
  });
});

describe('the message that waits for its copy', () => {
  it('takes a turn of its own so the list has a place under it', () => {
    const pending = user('pending:t1', null);
    const shown = startingItems([pending], 't1');
    expect(shown[0]?.turnId).toBe(pendingTurn('t1'));
    // Sent messages are left as they are, the list itself too.
    const sent = [user('m1', 'turn-1')];
    expect(startingItems(sent, 't1')).toBe(sent);
  });

  it('knows a thread its tool has not answered', () => {
    expect(unanswered([user('m1', 'turn-1')])).toBe(true);
    expect(unanswered([])).toBe(false);
    const answer: Item = {
      id: 'a1',
      seq: 1,
      turnId: 'turn-1',
      at: 1001,
      kind: 'notice',
      notice: { level: 'info', code: 'x', text: 'x', resetsAt: null },
    };
    expect(unanswered([user('m1', 'turn-1'), answer])).toBe(false);
  });

  it('lists what was written meanwhile only while the copy is made', () => {
    const next = [{ id: 'w1', text: 'And then this', attachments: [] }];
    const pending = { text: 'Hello', attachments: [], next };
    expect(waitingMessages(workspace({ pending }))).toEqual(next);
    expect(waitingMessages(workspace({ pending, state: 'ready' }))).toEqual([]);
    expect(waitingMessages(workspace())).toEqual([]);
    expect(waitingMessages(undefined)).toEqual([]);
  });
});

describe('the name of a copy', () => {
  const projects = [{ id: 'p1', name: 'shop-app' }] as never;
  it('is the project and the branch, never the folder', () => {
    const copy = copyName(workspace({ folder: 'D:/data/worktrees/shop/shop-1a2b3c' }), projects);
    expect(copy).toEqual({ name: 'shop-app', branch: null });
    expect(copyTitle({ name: 'shop-app', branch: null })).toBe('shop-app');
    expect(copyTitle({ name: 'shop-app', branch: 'fix-login' })).toBe('shop-app · fix-login');
  });
  it('leaves a folder the person knows under its own name', () => {
    expect(copyName(workspace({ kind: 'root' }), projects)).toBeNull();
    expect(copyName(workspace({ projectId: 'gone' }), projects)).toBeNull();
    expect(copyName(undefined, projects)).toBeNull();
  });
});

describe('the first message before the conversation has it', () => {
  const ids = { itemId: 'drawn-item', turnId: 'drawn-turn' };
  const begun = { ids, text: 'Hello', attachments: [], at: 900, threadId: 't1' };
  const thread = { id: 't1', createdAt: 950 };

  it('is the one it was just started with, and only in its own thread', () => {
    const root = workspace({ kind: 'root', state: 'ready', pending: null });
    expect(firstMessage(thread, root, begun)).toMatchObject({ id: 'drawn-item', text: 'Hello' });
    expect(firstMessage({ id: 't2', createdAt: 1 }, root, begun)).toBeNull();
    // Refused, or drawn no more: nothing is left of it.
    expect(firstMessage(thread, root, null)).toBeNull();
  });

  it('keeps its ids while it waits for the copy, so it is the same row all the way', () => {
    const waits = workspace({ pending: { text: 'Hello', attachments: [], drawn: ids } });
    expect(firstMessage(thread, waits, null)).toMatchObject({
      id: 'drawn-item',
      turnId: 'drawn-turn',
    });
    expect(firstMessage(thread, workspace(), null)).toMatchObject({ id: 'pending:t1' });
  });

  it('stays drawn when nothing waits any more and the conversation does not have it yet', () => {
    const waits = workspace({ pending: { text: 'Hello', attachments: [], drawn: ids } });
    const drawn = keepFirst(null, 't1', [], firstMessage(thread, waits, null));
    // A window that did not send it itself knows it only from what waited.
    const given = workspace({ pending: null, step: null, folder: 'C:/w' });
    const after = keepFirst(drawn, 't1', [], firstMessage(thread, given, null));
    expect(after?.item.id).toBe('drawn-item');
    expect(keepFirst(after, 't2', [], null)).toBeNull();
    expect(keepFirst(after, 't1', [user('drawn-item', 'drawn-turn')], null)).toBeNull();
  });

  it('never shows beside the conversation that has it', () => {
    const first = firstMessage(thread, undefined, begun);
    expect(itemsShown([], first)).toEqual([first]);
    const real = [user('drawn-item', 'drawn-turn')];
    expect(itemsShown(real, first)).toBe(real);
  });
});
