import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalInfo } from '../../../../shared/terminal';
import {
  dismissAddress,
  endedByPerson,
  getSessions,
  markEnded,
  putSession,
  reduce,
  refreshSessions,
  type SessionEvent,
  type SessionSource,
  type Sessions,
  sessionsListed,
  setSessionSource,
  watchSessions,
} from './sessions';

// The window's own plumbing does not exist in a test: the sessions come from the stand-in below.
vi.mock('../../../lib/host', () => ({ host: {} }));
vi.mock('../../../lib/errors', () => ({ reportError: () => undefined }));

function session(id: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id,
    title: 'PowerShell',
    shellId: 'pwsh',
    kind: 'shell',
    task: null,
    owner: 't1',
    cwd: 'C:/repo',
    currentCwd: 'C:/repo',
    pid: 4000,
    cols: 80,
    rows: 24,
    status: 'running',
    exitCode: null,
    integration: true,
    command: null,
    lastCommand: null,
    urls: [],
    createdAt: 1,
    ...over,
  };
}

type Live = Exclude<SessionEvent, { type: 'listed' }>;

/** A host that answers a listing only when told to, and says what the test makes it say. */
function standIn() {
  const listeners = new Set<(event: Live) => void>();
  const restarts = new Set<() => void>();
  const pending: ((infos: readonly TerminalInfo[] | Error) => void)[] = [];
  const source: SessionSource = {
    list: () =>
      new Promise((resolve, reject) => {
        pending.push((answer) => (answer instanceof Error ? reject(answer) : resolve(answer)));
      }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onRestart(listener) {
      restarts.add(listener);
      return () => restarts.delete(listener);
    },
  };
  return {
    source,
    listings: () => pending.length,
    listeners: () => listeners.size,
    emit: (event: Live) => {
      for (const listener of [...listeners]) listener(event);
    },
    restart: () => {
      for (const listener of [...restarts]) listener();
    },
    async answer(infos: readonly TerminalInfo[] | Error): Promise<void> {
      pending.shift()?.(infos);
      // The answer, then the store's own steps after it.
      for (let turn = 0; turn < 4; turn++) await Promise.resolve();
    },
  };
}

const ids = (sessions: Sessions): string[] => [...sessions.keys()].sort();

describe('reduce', () => {
  const two: Sessions = new Map([
    ['a', session('a')],
    ['b', session('b', { command: { text: 'npm run dev', startedAt: 5 } })],
  ]);

  it('follows what the host says of each session', () => {
    const renamed = reduce(two, { type: 'changed', info: session('a', { title: 'build' }) });
    expect(renamed.get('a')?.title).toBe('build');
    expect(renamed.get('b')).toBe(two.get('b'));

    const exited = reduce(two, { type: 'exited', id: 'b', exitCode: 1 });
    expect(exited.get('b')).toMatchObject({ status: 'exited', exitCode: 1, command: null });
    // Said twice, or of a session never heard of: nothing changes.
    expect(reduce(exited, { type: 'exited', id: 'b', exitCode: 1 })).toBe(exited);
    expect(reduce(two, { type: 'exited', id: 'zz', exitCode: 0 })).toBe(two);

    expect(ids(reduce(two, { type: 'removed', id: 'a' }))).toEqual(['b']);
    expect(reduce(two, { type: 'removed', id: 'zz' })).toBe(two);
  });

  it('takes a listing as the whole truth, except where an event was newer', () => {
    const listed = reduce(two, {
      type: 'listed',
      infos: [session('b'), session('c')],
      touched: new Set(),
    });
    // `a` is gone with the host that held it; `c` was started elsewhere.
    expect(ids(listed)).toEqual(['b', 'c']);
    expect(listed.get('b')?.command).toBeNull();

    // While the listing was on its way, `b` changed and `c` was removed: the events stand.
    const raced = reduce(two, {
      type: 'listed',
      infos: [session('a'), session('b'), session('c')],
      touched: new Set(['b', 'c']),
    });
    expect(ids(raced)).toEqual(['a', 'b']);
    expect(raced.get('b')).toBe(two.get('b'));
  });
});

describe('the sessions this window knows', () => {
  let host: ReturnType<typeof standIn>;
  let undo: () => void;

  beforeEach(() => {
    host = standIn();
    undo = setSessionSource(host.source);
  });
  afterEach(() => undo());

  it('lists once on first use, then follows the events', async () => {
    expect(sessionsListed()).toBe(false);
    expect(host.listings()).toBe(0);
    watchSessions();
    watchSessions();
    expect(host.listings()).toBe(1);
    expect(host.listeners()).toBe(1);
    await host.answer([session('a')]);
    expect(sessionsListed()).toBe(true);
    expect(ids(getSessions())).toEqual(['a']);

    host.emit({ type: 'changed', info: session('b', { kind: 'task', task: 'dev' }) });
    host.emit({ type: 'exited', id: 'a', exitCode: 0 });
    expect(getSessions().get('a')?.status).toBe('exited');
    expect(getSessions().get('b')?.task).toBe('dev');
    host.emit({ type: 'removed', id: 'a' });
    expect(ids(getSessions())).toEqual(['b']);
    // Nothing asked the host again.
    expect(host.listings()).toBe(0);
  });

  it('keeps what happened while a listing was on its way', async () => {
    watchSessions();
    // Started here, and one the listing still names closed, before the answer.
    putSession(session('new'));
    host.emit({ type: 'removed', id: 'old' });
    await host.answer([session('old'), session('kept')]);
    expect(ids(getSessions())).toEqual(['kept', 'new']);
  });

  it('asks again when the host came back, and trusts only that answer', async () => {
    watchSessions();
    await host.answer([session('a'), session('b')]);
    host.restart();
    // Until the new host answers, whether a shell lives is not known.
    expect(sessionsListed()).toBe(false);
    expect(host.listings()).toBe(1);
    await host.answer([]);
    expect(sessionsListed()).toBe(true);
    expect(ids(getSessions())).toEqual([]);
  });

  it('stays unknown when a listing fails, and can be asked again', async () => {
    watchSessions();
    await host.answer(new Error('host is gone'));
    expect(sessionsListed()).toBe(false);
    const again = refreshSessions();
    expect(refreshSessions()).toBe(again);
    expect(host.listings()).toBe(1);
    await host.answer([session('a')]);
    expect(sessionsListed()).toBe(true);
    expect(ids(getSessions())).toEqual(['a']);
  });

  it('forgets what the person did to a session once the session is gone', async () => {
    watchSessions();
    await host.answer([session('a')]);
    markEnded('a');
    dismissAddress('a', 'http://127.0.0.1:5173');
    expect(endedByPerson('a')).toBe(true);
    host.emit({ type: 'removed', id: 'a' });
    expect(endedByPerson('a')).toBe(false);
  });
});
