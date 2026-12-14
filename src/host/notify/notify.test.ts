import { describe, expect, it } from 'vitest';
import type { AgentStatus } from '../../shared/agents';
import type { Attention, NotifyRequest, Presence } from '../../shared/notify';
import type { Item, Thread } from '../../shared/sessions';
import type { SessionsEvent } from '../sessions/engine/service';
import { AttentionBook } from './attention';
import { fromNotification } from './index';
import { decide, Pace, PER_MINUTE, type RuleInput, SAME_TARGET_MS, TYPING_MS } from './rules';
import { notifyStrings } from './strings';
import { namedNow, type WatchEvents, Watcher } from './watch';

const NOW = 1_800_000_000_000;

const away: Presence = {
  focused: false,
  visible: true,
  threadId: null,
  agentId: null,
  typedAt: null,
};

const request = (patch: Partial<NotifyRequest> = {}): NotifyRequest => ({
  kind: 'done',
  title: 'Fix the login form',
  body: 'Finished',
  target: { kind: 'thread', threadId: 't1' },
  ...patch,
});

const input = (patch: Partial<RuleInput> = {}): RuleInput => ({
  request: request(),
  choice: 'desktop',
  presence: away,
  sounds: true,
  taskbar: true,
  quiet: false,
  now: NOW,
  ...patch,
});

describe('notification rules', () => {
  it('says nothing when the kind is off', () => {
    expect(decide(input({ choice: 'off' }), new Pace())).toMatchObject({
      reason: 'off',
      delivery: null,
      sound: false,
    });
  });

  it('says nothing about a target on screen in the focused window', () => {
    const presence = { ...away, focused: true, threadId: 't1' };
    expect(decide(input({ presence }), new Pace()).reason).toBe('onScreen');
    const agent = { ...away, focused: true, agentId: 'ada' };
    const agentRequest = request({ target: { kind: 'agent', agentId: 'ada', threadId: null } });
    expect(decide(input({ presence: agent, request: agentRequest }), new Pace()).reason).toBe(
      'onScreen',
    );
  });

  it('says nothing about an answer arriving in the room on screen, and speaks elsewhere', () => {
    const inRoom = { ...away, focused: true, roomId: 'launch' };
    const answer = request({
      target: { kind: 'agent', agentId: 'ada', threadId: 'r1', roomId: 'launch' },
    });
    expect(decide(input({ presence: inRoom, request: answer }), new Pace()).reason).toBe(
      'onScreen',
    );
    const otherRoom = { ...inRoom, roomId: 'design' };
    expect(decide(input({ presence: otherRoom, request: answer }), new Pace()).reason).not.toBe(
      'onScreen',
    );
    // The room on screen says nothing about the agent's own conversation.
    const own = request({ target: { kind: 'agent', agentId: 'ada', threadId: 'a1' } });
    expect(decide(input({ presence: inRoom, request: own }), new Pace()).reason).not.toBe(
      'onScreen',
    );
  });

  it('says nothing about an agent on the chief’s task while the chief’s room is on screen', () => {
    // The task's card in the chief's conversation says it, with the action on it.
    const chiefsRoom = { ...away, focused: true, agentId: 'vera' };
    const asks = request({
      kind: 'needsYou',
      target: { kind: 'agent', agentId: 'ada', threadId: 'a1', chiefId: 'vera' },
    });
    expect(decide(input({ presence: chiefsRoom, request: asks }), new Pace()).reason).toBe(
      'onScreen',
    );
    // Elsewhere, or with the window behind others, it speaks.
    const elsewhere = { ...chiefsRoom, agentId: 'bo' };
    expect(decide(input({ presence: elsewhere, request: asks }), new Pace()).reason).not.toBe(
      'onScreen',
    );
    const behind = { ...chiefsRoom, focused: false };
    expect(decide(input({ presence: behind, request: asks }), new Pace()).reason).not.toBe(
      'onScreen',
    );
  });

  it('speaks on the desktop when the window with the target is not focused', () => {
    const presence = { ...away, focused: false, threadId: 't1' };
    expect(decide(input({ presence }), new Pace())).toMatchObject({
      reason: 'desktop',
      delivery: 'desktop',
      sound: true,
    });
  });

  it('speaks on the desktop when the window is in the tray', () => {
    const presence = { ...away, visible: false, focused: false, threadId: 't1' };
    expect(decide(input({ presence }), new Pace()).delivery).toBe('desktop');
  });

  it('uses one line in the window when it is in front and the target is elsewhere', () => {
    const presence = { ...away, focused: true, threadId: 'other' };
    expect(decide(input({ presence }), new Pace())).toMatchObject({
      reason: 'inApp',
      delivery: 'inApp',
      sound: true,
    });
  });

  it('keeps to the window when the person chose "in app"', () => {
    expect(decide(input({ choice: 'inApp' }), new Pace()).delivery).toBe('inApp');
  });

  it('says nothing while the person types in that target', () => {
    const presence = { ...away, focused: false, threadId: 't1', typedAt: NOW - 1000 };
    expect(decide(input({ presence }), new Pace()).reason).toBe('typing');
    const later = { ...presence, typedAt: NOW - TYPING_MS - 1 };
    expect(decide(input({ presence: later }), new Pace()).reason).toBe('desktop');
  });

  it('speaks when the window went to the tray right after the message was typed', () => {
    // Seen in the real app: a message sent, the window closed at once, the turn over in
    // under six seconds — and no notification, because the last key still counted as typing.
    const presence = {
      ...away,
      visible: false,
      focused: false,
      threadId: 't1',
      typedAt: NOW - 1000,
    };
    expect(decide(input({ presence }), new Pace())).toMatchObject({
      reason: 'desktop',
      delivery: 'desktop',
    });
  });

  it('keeps quiet while the person types elsewhere in the window', () => {
    const presence = { ...away, focused: true, threadId: 'other', typedAt: NOW - 500 };
    expect(decide(input({ presence }), new Pace())).toMatchObject({
      delivery: 'inApp',
      sound: false,
    });
  });

  it('lets one notification per target through in a short time, unless it is more urgent', () => {
    const pace = new Pace();
    expect(decide(input(), pace).delivery).toBe('desktop');
    expect(decide(input({ now: NOW + 1000 }), pace).reason).toBe('rateLimited');
    const urgent = request({ kind: 'needsYou' });
    expect(decide(input({ request: urgent, now: NOW + 2000 }), pace).delivery).toBe('desktop');
    expect(decide(input({ now: NOW + 2000 + SAME_TARGET_MS }), pace).delivery).toBe('desktop');
  });

  it('lets at most a few through in a minute', () => {
    const pace = new Pace();
    for (let index = 0; index < PER_MINUTE; index++) {
      const one = request({ target: { kind: 'thread', threadId: `t${index}` } });
      expect(decide(input({ request: one, now: NOW + index }), pace).delivery).toBe('desktop');
    }
    const more = request({ target: { kind: 'thread', threadId: 'late' } });
    expect(decide(input({ request: more, now: NOW + 100 }), pace).reason).toBe('rateLimited');
    expect(decide(input({ request: more, now: NOW + 61_000 }), pace).delivery).toBe('desktop');
  });

  it('plays a sound at most every few seconds, never for info, never while Windows is quiet', () => {
    const pace = new Pace();
    const one = (id: string, now: number, patch: Partial<RuleInput> = {}) =>
      decide(
        input({ request: request({ target: { kind: 'thread', threadId: id } }), now, ...patch }),
        pace,
      );
    expect(one('a', NOW).sound).toBe(true);
    expect(one('b', NOW + 1000).sound).toBe(false);
    expect(one('c', NOW + 4000).sound).toBe(true);
    expect(
      one('d', NOW + 9000, {
        request: request({ kind: 'info', target: { kind: 'thread', threadId: 'd' } }),
      }).sound,
    ).toBe(false);
    expect(one('e', NOW + 20_000, { quiet: true }).sound).toBe(false);
    expect(one('f', NOW + 40_000, { sounds: false }).sound).toBe(false);
  });

  it('flashes the taskbar once for "needs you" on the desktop, not when quiet or off', () => {
    const needs = request({ kind: 'needsYou' });
    expect(decide(input({ request: needs }), new Pace()).flash).toBe(true);
    expect(decide(input({ request: needs, quiet: true }), new Pace()).flash).toBe(false);
    expect(decide(input({ request: needs, taskbar: false }), new Pace()).flash).toBe(false);
    expect(decide(input(), new Pace()).flash).toBe(false);
  });

  it('reads the older shape the agents domain sends', () => {
    expect(
      fromNotification({
        title: 'Ada',
        body: 'Routine paused',
        agentId: 'ada',
        threadId: 't9',
        urgency: 'high',
      }),
    ).toEqual({
      kind: 'needsYou',
      title: 'Ada',
      body: 'Routine paused',
      target: { kind: 'agent', agentId: 'ada', threadId: 't9' },
    });
  });

  it('names a thread as it is named when the notification goes out', () => {
    // A quick first turn ends, then its generated name arrives before the notification leaves.
    const names: Record<string, string> = { t1: 'Demo: Fix the login form', t2: '' };
    const titleOf = (threadId: string): string | null => names[threadId] ?? null;
    expect(namedNow(request(), titleOf).title).toBe('Demo: Fix the login form');
    // No name yet, or no such thread: the name it was raised with stays.
    expect(namedNow(request({ target: { kind: 'thread', threadId: 't2' } }), titleOf).title).toBe(
      'Fix the login form',
    );
    expect(namedNow(request({ target: { kind: 'thread', threadId: 't3' } }), titleOf).title).toBe(
      'Fix the login form',
    );
    // What is not named after a thread keeps its own words.
    const pull = request({
      title: '#12 Fix the login form',
      target: { kind: 'pullRequest', threadId: 't1', number: 12 },
    });
    expect(namedNow(pull, titleOf)).toBe(pull);
    const agent = request({
      title: 'Ada',
      target: { kind: 'agent', agentId: 'ada', threadId: 't1' },
    });
    expect(namedNow(agent, titleOf)).toBe(agent);
  });
});

// ------------------------------------------------------------------ watcher

function thread(patch: Partial<Thread> = {}): Thread {
  return {
    id: 't1',
    scope: { kind: 'project', projectId: 'p1' },
    title: 'Fix the login form',
    titleSource: 'person',
    providerId: 'demo',
    controls: {},
    cwd: 'C:/work',
    state: 'idle',
    pendingRequestId: null,
    unread: false,
    preview: null,
    queued: [],
    context: null,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    ...patch,
  };
}

function status(patch: Partial<AgentStatus> = {}): AgentStatus {
  return {
    agentId: 'ada',
    state: 'idle',
    activity: null,
    activityKind: null,
    waitingFor: null,
    threadId: 'a1',
    questionId: null,
    tabId: null,
    failed: false,
    error: null,
    resetsAt: null,
    browserInUse: false,
    running: 0,
    abilities: [],
    ...patch,
  };
}

function rig(items: Item[] = []) {
  const sessionListeners = new Set<(event: SessionsEvent) => void>();
  const threads = new Map<string, Thread>();
  const raised: NotifyRequest[] = [];
  const attention: Attention[] = [];
  const listeners: Record<string, Set<(payload: never) => void>> = {};
  const on =
    (name: string) =>
    (listener: (payload: never) => void): (() => void) => {
      listeners[name] ??= new Set();
      listeners[name].add(listener);
      return () => listeners[name]?.delete(listener);
    };
  const events = {
    statusChanged: on('status'),
    agentChanged: on('agent'),
    agentRemoved: on('removed'),
    routineChanged: on('routine'),
    runChanged: on('run'),
    pullRequestWatch: on('pr'),
  } as unknown as WatchEvents;
  const fire = (name: string, payload: unknown): void => {
    for (const listener of listeners[name] ?? []) listener(payload as never);
  };
  const book = new AttentionBook((next) => attention.push(next));
  const watcher = new Watcher({
    sessions: {
      subscribe: (listener) => {
        sessionListeners.add(listener);
        return () => sessionListeners.delete(listener);
      },
      threads: () => [...threads.values()],
      thread: ({ id }) => threads.get(id) ?? null,
      items: () => ({ items, hasMore: false }),
    },
    agents: () => ({
      list: () => [],
      get: (id) => (id === 'ada' ? ({ id: 'ada', name: 'Ada', order: 0 } as never) : null),
      status: () => null,
      roomOfThread: (threadId) => (threadId === 'room-thread' ? 'launch' : null),
      chiefOfThread: (threadId) => (threadId === 'task-thread' ? 'vera' : null),
    }),
    events,
    words: () => notifyStrings.en,
    notify: (next) => raised.push(next),
    attention: book,
  });
  const session = (event: SessionsEvent): void => {
    if (event.type === 'threadChanged') threads.set(event.thread.id, event.thread);
    for (const listener of sessionListeners) listener(event);
  };
  return { watcher, raised, attention, session, fire, threads };
}

describe('what the app tells the person about', () => {
  it('a Code thread that starts waiting, with the request in the tool words', () => {
    const request: Item = {
      id: 'i1',
      seq: 1,
      turnId: 'turn1',
      at: NOW,
      kind: 'request',
      request: {
        id: 'r1',
        type: 'approval',
        title: 'Run npm test?',
        detail: null,
        questions: [],
        choices: [],
        state: 'pending',
        answeredWith: null,
      },
    };
    const { watcher, raised, attention, session } = rig([request]);
    watcher.start();
    session({ type: 'threadChanged', thread: thread({ state: 'running' }) });
    session({
      type: 'threadChanged',
      thread: thread({ state: 'waiting', pendingRequestId: 'r1' }),
    });
    // The same request again is not news.
    session({
      type: 'threadChanged',
      thread: thread({ state: 'waiting', pendingRequestId: 'r1' }),
    });
    expect(raised).toEqual([
      {
        kind: 'needsYou',
        title: 'Fix the login form',
        body: 'Waiting for you: Run npm test?',
        target: { kind: 'thread', threadId: 't1' },
      },
    ]);
    expect(attention.at(-1)?.needsYou.map((entry) => entry.label)).toEqual(['Fix the login form']);
  });

  it('a turn that ends or fails, and not one the person stopped', () => {
    const { watcher, raised, session } = rig();
    watcher.start();
    session({ type: 'threadChanged', thread: thread() });
    const outcome = { threadId: 't1', turnId: 'x', text: 'All tests pass.', error: null };
    session({ type: 'turnEnded', outcome: { ...outcome, status: 'completed' } });
    session({ type: 'turnEnded', outcome: { ...outcome, status: 'interrupted' } });
    session({
      type: 'turnEnded',
      outcome: { ...outcome, status: 'failed', error: 'The tool exited.' },
    });
    expect(raised.map((entry) => [entry.kind, entry.body])).toEqual([
      ['done', 'All tests pass.'],
      ['failed', 'Failed · The tool exited'],
    ]);
  });

  it('a turn that stopped on the plan limit says so', () => {
    const notice: Item = {
      id: 'n1',
      seq: 2,
      turnId: 'x',
      at: NOW,
      kind: 'notice',
      notice: {
        level: 'error',
        code: 'limitReached',
        text: 'The usage limit was reached.',
        resetsAt: NOW + 3_600_000,
      },
    };
    const { watcher, raised, session } = rig([notice]);
    watcher.start();
    session({ type: 'threadChanged', thread: thread() });
    session({
      type: 'turnEnded',
      outcome: { threadId: 't1', turnId: 'x', text: '', error: 'limit', status: 'failed' },
    });
    expect(raised[0]?.body).toBe('Reached its plan limit');
  });

  it('agents through their state, once per change, and not a routine run twice', () => {
    const { watcher, raised, attention, fire } = rig();
    watcher.start();
    fire('status', status({ state: 'working' }));
    expect(attention.at(-1)?.working.map((entry) => entry.key)).toEqual(['agent:ada']);
    fire('status', status({ state: 'waiting', waitingFor: 'answer' }));
    fire('status', status({ state: 'waiting', waitingFor: 'answer' }));
    fire('routine', { id: 'r1', name: 'Morning digest' });
    fire('run', { routineId: 'r1', agentId: 'ada', threadId: 'a1', outcome: 'running' });
    fire('status', status({ state: 'doneUnread' }));
    fire('run', {
      routineId: 'r1',
      agentId: 'ada',
      threadId: 'a1',
      outcome: 'completed',
      error: null,
    });
    expect(raised.map((entry) => [entry.kind, entry.title, entry.body])).toEqual([
      ['needsYou', 'Ada', 'Asks you something'],
      ['routine', 'Ada', 'Morning digest ran'],
    ]);
  });

  it('leaves an agent’s ask to the one notification it raised itself', () => {
    // The agents domain announces each ask once, with what it asks (questions.ts): the state
    // change to waiting on that ask would be a second, vaguer line for the same thing.
    const { watcher, raised, fire } = rig();
    watcher.start();
    fire('status', status({ state: 'working' }));
    fire('status', status({ state: 'waiting', waitingFor: 'review', questionId: 'q1' }));
    fire('status', status({ state: 'working' }));
    fire('status', status({ state: 'waiting', waitingFor: 'review', questionId: 'q1' }));
    expect(raised).toEqual([]);
    // A request that is not an ask of the agent’s (a coding tool’s own) still says so.
    fire('status', status({ state: 'working' }));
    fire('status', status({ state: 'waiting', waitingFor: 'review' }));
    expect(raised.map((entry) => entry.kind)).toEqual(['needsYou']);
  });

  it('an agent that answered in a room, pointing at that room', () => {
    const { watcher, raised, fire } = rig();
    watcher.start();
    fire('status', status({ state: 'working', threadId: 'room-thread' }));
    fire('status', status({ state: 'doneUnread', threadId: 'room-thread' }));
    expect(raised.at(-1)?.target).toEqual({
      kind: 'agent',
      agentId: 'ada',
      threadId: 'room-thread',
      roomId: 'launch',
    });
    fire('status', status({ state: 'waiting', waitingFor: 'answer', threadId: 'a1' }));
    expect(raised.at(-1)?.target).toEqual({ kind: 'agent', agentId: 'ada', threadId: 'a1' });
  });

  it('an agent on the chief’s task, pointing at the chief whose card shows it', () => {
    const { watcher, raised, fire } = rig();
    watcher.start();
    fire('status', status({ state: 'waiting', waitingFor: 'review', threadId: 'task-thread' }));
    expect(raised.at(-1)?.target).toEqual({
      kind: 'agent',
      agentId: 'ada',
      threadId: 'task-thread',
      chiefId: 'vera',
    });
  });

  it('pull request news, to the thread it belongs to', () => {
    const { watcher, raised, fire } = rig();
    watcher.start();
    fire('pr', {
      threadId: 't1',
      number: 42,
      pullRequest: { title: 'Fix the login form' },
      event: {
        kind: 'checksFailed',
        failed: [{ id: 'c', name: 'test', url: null, excerpt: null }],
      },
      at: NOW,
    });
    expect(raised).toEqual([
      {
        kind: 'failed',
        title: '#42 Fix the login form',
        body: 'Checks failed: test',
        target: { kind: 'pullRequest', threadId: 't1', number: 42 },
      },
    ]);
  });

  it('goes quiet once stopped', () => {
    const { watcher, raised, session } = rig();
    watcher.start();
    watcher.stop();
    session({
      type: 'turnEnded',
      outcome: { threadId: 't1', turnId: 'x', text: '', error: null, status: 'completed' },
    });
    expect(raised).toEqual([]);
  });
});
