import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskTerminal } from '../../../shared/desk';

const calls: { readonly method: string; readonly params: unknown }[] = [];
const answers = new Map<string, () => unknown>();
let drawn: (() => void)[] | null = null;

vi.mock('../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../lib/host', () => ({
  host: {
    status: 'connected',
    onStatus: () => () => undefined,
    on: () => () => undefined,
    call: async (method: string, params: { id?: string }) => {
      calls.push({ method, params });
      const answer = answers.get(params.id ?? '') ?? (() => undefined);
      return answer();
    },
  },
}));
vi.mock('../shell/first-picture', () => ({
  afterFirstPicture: (run: () => void) => {
    if (drawn === null) run();
    else drawn.push(run);
    return () => {
      drawn = drawn?.filter((one) => one !== run) ?? null;
    };
  },
}));

const desk = await import('./state');
const { AT_ONCE, askBack, isComing, nextBack, resetReturning } = await import('./returning');
const { earlyOf, giveEarly, keepEarly, moveEarly } = await import('./early');
const { FIND_ABOVE, findResumable, resumables } = await import('./resumable');

const terminal = (id: string, more: Partial<DeskTerminal> = {}): DeskTerminal => ({
  id,
  projectId: 'a',
  tool: 'claude',
  title: id,
  state: 'asleep',
  terminalId: null,
  cwd: 'D:/a',
  branch: null,
  serves: null,
  resumes: true,
  chats: false,
  unread: false,
  returns: 'soon',
  createdAt: 1,
  activeAt: 1,
  ...more,
});
const settle = (): Promise<void> => new Promise((done) => setTimeout(done));
const back = (): string[] =>
  calls
    .filter((call) => call.method === 'desk.comeBack')
    .map((call) => (call.params as { id: string }).id);
const up = (id: string): void =>
  desk.putTerminal(terminal(id, { state: 'idle', terminalId: `s-${id}`, returns: undefined }));
const ask = (id: string, more: { keys?: boolean; ready?: () => boolean } = {}) =>
  askBack({
    id,
    ready: more.ready ?? (() => true),
    size: () => ({ cols: 90, rows: 20 }),
    keys: () => more.keys === true,
  });

beforeEach(() => {
  desk.resetDesk();
  resetReturning();
  calls.length = 0;
  answers.clear();
  drawn = null;
  for (const id of ['a', 'b', 'c', 'd']) {
    desk.putTerminal(terminal(id));
    answers.set(id, () => terminal(id, { state: 'starting', returns: undefined }));
  }
});

describe('what comes back by itself', () => {
  it('waits for the first picture, then two at a time, the one with the keys first', async () => {
    drawn = [];
    for (const id of ['a', 'b', 'c', 'd']) ask(id, { keys: id === 'c' });
    await settle();
    expect(back()).toEqual([]);
    const [run] = drawn;
    drawn = null;
    run?.();
    await settle();
    expect(back()).toEqual(['c', 'a']);
    expect(back()).toHaveLength(AT_ONCE);
    expect(calls[0]?.params).toEqual({ id: 'c', cols: 90, rows: 20 });
    up('a');
    await settle();
    expect(back()).toEqual(['c', 'a', 'b']);
    up('c');
    up('b');
    await settle();
    expect(back()).toEqual(['c', 'a', 'b', 'd']);
  });

  it('not one whose page left the screen, nor before its place has settled', async () => {
    let settled = false;
    ask('a', { ready: () => settled });
    ask('b')();
    const leave = ask('c');
    ask('d');
    await settle();
    // One turn is free: its place was still moving.
    expect(back()).toEqual(['b', 'c']);
    leave();
    settled = true;
    for (const id of back()) up(id);
    nextBack();
    await settle();
    expect(back()).toContain('a');
  });

  it('goes on when one is refused, has no room, or is closed on its way', async () => {
    answers.set('a', () => terminal('a', { returns: 'room' }));
    answers.set('b', () => {
      throw new Error('gone');
    });
    for (const id of ['a', 'b', 'c', 'd']) ask(id);
    await settle();
    await settle();
    expect(back()).toEqual(['a', 'b', 'c', 'd']);
    const now = desk.deskData.get().terminals;
    expect(['a', 'b'].map((id) => isComing(now.get(id) as DeskTerminal))).toEqual([false, false]);
    desk.gone('c');
    ask('a');
    await settle();
    expect(back().at(-1)).toBe('a');
  });
});

describe('what is typed on the way', () => {
  it('is one line, follows its place to its terminal, and is given once', async () => {
    keepEarly('new:1', 'fix\r\nthe  bug');
    moveEarly('new:1', 'a');
    expect([earlyOf('new:1'), earlyOf('a')]).toEqual(['', 'fix the  bug']);
    giveEarly('a', 's-a', true);
    giveEarly('a', 's-a', true);
    await settle();
    expect(calls).toEqual([{ method: 'desk.early', params: { id: 'a', text: 'fix the  bug' } }]);
  });

  it('reaches one that reads already, or began to that very instant', async () => {
    keepEarly('a', 'x');
    giveEarly('a', 's-a', false);
    answers.set('b', () => {
      throw new Error('not starting');
    });
    keepEarly('b', 'y');
    giveEarly('b', 's-b', true);
    await settle();
    expect(calls.map((call) => call.method)).toEqual([
      'terminal.write',
      'desk.early',
      'terminal.write',
    ]);
    expect(calls.at(-1)?.params).toEqual({ id: 's-b', data: 'y' });
  });
});

describe('what can go on in a place', () => {
  const all = resumables(
    [terminal('old', { title: 'Corrección', activeAt: 20 })],
    [
      { tool: 'codex', conversation: 'x', title: 'Checkout', updatedAt: 30 },
      { tool: 'grok', conversation: 'y', title: null, updatedAt: null },
    ],
  );

  it('is the closed ones and the tools’ own, newest first', () => {
    expect(all.map((one) => one.title)).toEqual(['Checkout', 'Corrección', null]);
    expect(all[0]?.ask).toEqual({
      kind: 'open',
      tool: 'codex',
      worktree: false,
      earlier: { conversation: 'x', title: 'Checkout' },
    });
    expect(all[1]?.ask.kind).toBe('reopen');
    expect(FIND_ABOVE).toBe(8);
  });

  it('is found by its name and its tool, whatever the accents', () => {
    const tools = [{ id: 'grok' as const, name: 'Grok', installed: true, install: null }];
    const find = (query: string) => findResumable(all, tools, query).map((one) => one.key);
    expect(find('correccion')).toEqual(['old']);
    expect(find('grok')).toEqual(['grok/y']);
    expect(find(' ')).toHaveLength(3);
    expect(find('nothing')).toEqual([]);
  });
});
