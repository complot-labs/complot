import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import type { Item, MessageOrigin, Thread } from '../../shared/sessions';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import type { SessionsEvent } from '../sessions/engine/service';
import { buildBrief } from './brief';
import { Continuations, READY_WAIT_MS, type Timers } from './continuations';
import { limitsMigrations, sqliteStore } from './index';
import { limitsStrings } from './strings';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const log: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => log,
};

function thread(patch: Partial<Thread> = {}): Thread {
  return {
    id: 't1',
    scope: { kind: 'project', projectId: 'p1' },
    title: 'Fix the login form',
    titleSource: 'person',
    providerId: 'demo',
    controls: {},
    cwd: 'C:/work',
    state: 'failed',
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

/** Timers driven by hand: `advance` runs what came due. */
function clock() {
  let now = NOW;
  let next = 1;
  const pending = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    setTimeout: (run, ms) => {
      const id = next++;
      pending.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout: (handle) => {
      pending.delete(handle as number);
    },
  };
  return {
    timers,
    now: () => now,
    pending: () => pending.size,
    async advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at <= now) {
          pending.delete(id);
          timer.run();
        }
      }
      // Let the sends settle.
      for (let i = 0; i < 5; i++) await Promise.resolve();
    },
  };
}

const dirs: string[] = [];
const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) {
    if (db.isOpen) db.close();
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function database(dir?: string): { db: Database; dir: string } {
  const folder = dir ?? mkdtempSync(join(tmpdir(), 'complot-limits-'));
  if (dir === undefined) dirs.push(folder);
  const db = openDatabase(join(folder, 'complot.db'));
  open.push(db);
  runMigrations(db, [{ domain: 'limits', migrations: limitsMigrations }], log);
  return { db, dir: folder };
}

function sessions(current: Thread, ready = true) {
  const sent: string[] = [];
  /** The conversation, as the thread's items are read. */
  const items: Item[] = [];
  const listeners = new Set<(event: SessionsEvent) => void>();
  let isReady = ready;
  return {
    sent,
    items,
    setReady(value: boolean) {
      isReady = value;
      for (const listener of listeners) {
        listener({ type: 'providersChanged', providers: [] });
      }
    },
    api: {
      thread: ({ id }: { id: string }) => (id === current.id ? current : null),
      items: (params: { beforeSeq: number | null; limit: number }) => {
        const before = items.filter((item) => item.seq < (params.beforeSeq ?? Infinity));
        return { items: before.slice(-params.limit), hasMore: before.length > params.limit };
      },
      send: async (params: { threadId: string; text: string }) => {
        sent.push(`send ${params.threadId} ${params.text}`);
        return { turnId: 'turn', queuedId: null };
      },
      sendQueued: async (params: { threadId: string; queuedId: string }) => {
        sent.push(`queued ${params.threadId} ${params.queuedId}`);
        return { turnId: 'turn', queuedId: null };
      },
      isReady: () => isReady,
      subscribe: (listener: (event: SessionsEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      note: () => 'note',
    },
  };
}

function continuations(
  db: Database,
  api: ReturnType<typeof sessions>['api'],
  time: ReturnType<typeof clock>,
) {
  const ran: unknown[] = [];
  const unit = new Continuations({
    store: sqliteStore(db),
    sessions: api as never,
    text: () => limitsStrings.en.continueText,
    words: () => limitsStrings.en,
    onChange: () => undefined,
    onRan: (run) => ran.push(run),
    log,
    now: time.now,
    timers: time.timers,
  });
  return { unit, ran };
}

describe('continue at the reset', () => {
  it('holds no timer while nothing is scheduled', () => {
    const time = clock();
    const { db } = database();
    const { unit } = continuations(db, sessions(thread()).api, time);
    unit.start();
    expect(time.pending()).toBe(0);
    unit.schedule('t1', NOW + HOUR);
    expect(time.pending()).toBe(1);
    unit.cancel('t1');
    expect(time.pending()).toBe(0);
    expect(unit.list()).toEqual([]);
  });

  it('sends the queued message at the reset, once', async () => {
    const time = clock();
    const { db } = database();
    const rig = sessions(
      thread({ queued: [{ id: 'q1', text: 'Now the tests', attachments: [] }] }),
    );
    const { unit, ran } = continuations(db, rig.api, time);
    unit.start();
    unit.schedule('t1', NOW + HOUR);
    await time.advance(HOUR - 1000);
    expect(rig.sent).toEqual([]);
    await time.advance(1000);
    expect(rig.sent).toEqual(['queued t1 q1']);
    expect(ran).toEqual([{ threadId: 't1', ok: true, error: null }]);
    expect(unit.list()).toEqual([]);
    await time.advance(HOUR);
    expect(rig.sent).toHaveLength(1);
  });

  it('sends a short "continue" when nothing is queued', async () => {
    const time = clock();
    const { db } = database();
    const rig = sessions(thread());
    const { unit } = continuations(db, rig.api, time);
    unit.start();
    unit.schedule('t1', NOW + 10_000);
    await time.advance(10_000);
    expect(rig.sent).toEqual([`send t1 ${limitsStrings.en.continueText}`]);
  });

  it('sends what the person queued after scheduling, and nothing when they came back first', async () => {
    const time = clock();
    const { db } = database();
    const later = thread();
    const rig = sessions(later);
    const { unit, ran } = continuations(db, rig.api, time);
    unit.start();
    unit.schedule('t1', NOW + 1000);
    // Queued once the continuation was already scheduled.
    (later as { queued: Thread['queued'] }).queued = [
      { id: 'q2', text: 'Then the docs', attachments: [] },
    ];
    await time.advance(1000);
    expect(rig.sent).toEqual(['queued t1 q2']);

    const busy = sessions(thread({ state: 'running' }));
    const second = continuations(database().db, busy.api, time);
    second.unit.start();
    second.unit.schedule('t1', time.now() + 1000);
    await time.advance(1000);
    expect(busy.sent).toEqual([]);
    expect(second.ran).toEqual([{ threadId: 't1', ok: true, error: null }]);
    expect(ran).toHaveLength(1);
  });

  it('survives a restart, and a time that passed while closed sends on the next start', async () => {
    const first = clock();
    const { db, dir } = database();
    const before = continuations(db, sessions(thread()).api, first);
    before.unit.start();
    before.unit.schedule('t1', NOW + HOUR);
    before.unit.stop();
    db.close();

    // The app was closed past the reset.
    const second = clock();
    await second.advance(2 * HOUR);
    const reopened = database(dir);
    const rig = sessions(thread());
    const after = continuations(reopened.db, rig.api, second);
    expect(after.unit.list().map((entry) => entry.at)).toEqual([NOW + HOUR]);
    after.unit.start();
    await second.advance(0);
    expect(rig.sent).toEqual([`send t1 ${limitsStrings.en.continueText}`]);
    expect(after.unit.list()).toEqual([]);
    reopened.db.close();
  });

  it('waits for its tool to be ready after a start', async () => {
    const time = clock();
    const { db } = database();
    const rig = sessions(thread(), false);
    const { unit } = continuations(db, rig.api, time);
    unit.start();
    unit.schedule('t1', NOW + 1000);
    await time.advance(1000);
    expect(rig.sent).toEqual([]);
    rig.setReady(true);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(rig.sent).toHaveLength(1);
    expect(READY_WAIT_MS).toBeGreaterThan(0);
  });

  /** A message and the end of the turn it ran in, after everything the thread holds. */
  function turn(
    items: Item[],
    at: number,
    status: 'completed' | 'failed' | 'interrupted',
    options: { origin?: MessageOrigin; steps?: number } = {},
  ): void {
    const turnId = `turn-${items.length}`;
    const base = () => ({ id: `i${items.length + 1}`, seq: items.length + 1, turnId, at });
    items.push({
      ...base(),
      kind: 'user',
      text: 'Go on',
      attachments: [],
      origin: options.origin ?? null,
    });
    for (let step = 0; step < (options.steps ?? 0); step++) {
      items.push({ ...base(), kind: 'text', text: 'Working', streaming: false });
    }
    items.push({ ...base(), kind: 'turnEnd', summary: { status } } as Item);
  }

  it('is off once the person went on by hand and the turn finished', async () => {
    const time = clock();
    const { db } = database();
    const rig = sessions(thread());
    const { unit } = continuations(db, rig.api, time);
    unit.start();
    // The turn that met the limit is not one of them.
    turn(rig.items, NOW - 1000, 'failed');
    unit.schedule('t1', NOW + HOUR);
    unit.turnEnded('t1');
    expect(unit.list()).toHaveLength(1);

    // Tried again before the reset, and the limit said no again: it still waits for the reset.
    turn(rig.items, NOW + 1000, 'failed');
    unit.turnEnded('t1');
    expect(unit.list()).toHaveLength(1);
    // A routine's turn is not the person's.
    turn(rig.items, NOW + 2000, 'completed', {
      origin: { kind: 'routine', routineId: 'r1', name: 'Check' },
    });
    unit.turnEnded('t1');
    expect(unit.list()).toHaveLength(1);

    // A long turn: its message is far above its end.
    turn(rig.items, NOW + 3000, 'completed', { steps: 450 });
    unit.turnEnded('t1');
    expect(unit.list()).toEqual([]);
    await time.advance(HOUR);
    expect(rig.sent).toEqual([]);
  });

  it('sends nothing when the person went on while nobody was looking, or put the thread away', async () => {
    const time = clock();
    const { db } = database();
    const rig = sessions(thread());
    const { unit, ran } = continuations(db, rig.api, time);
    unit.start();
    unit.schedule('t1', NOW + HOUR);
    turn(rig.items, NOW + 1000, 'interrupted');
    await time.advance(HOUR);
    expect(rig.sent).toEqual([]);
    expect(ran).toEqual([{ threadId: 't1', ok: true, error: null }]);
    expect(unit.list()).toEqual([]);

    const away = sessions(thread({ archivedAt: NOW }));
    const second = continuations(database().db, away.api, time);
    second.unit.start();
    second.unit.schedule('t1', time.now() + 1000);
    await time.advance(1000);
    expect(away.sent).toEqual([]);
    expect(second.unit.list()).toEqual([]);
  });

  it('cancelled while it waits for its tool, it does not send', async () => {
    const time = clock();
    const { db } = database();
    const rig = sessions(thread(), false);
    const { unit } = continuations(db, rig.api, time);
    unit.start();
    unit.schedule('t1', NOW + 1000);
    await time.advance(1000);
    unit.cancel('t1');
    rig.setReady(true);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(rig.sent).toEqual([]);
  });

  it('refuses a time that is not a reset', () => {
    const time = clock();
    const { db } = database();
    const { unit } = continuations(db, sessions(thread()).api, time);
    expect(() => unit.schedule('t1', NOW - HOUR)).toThrow();
    expect(() => unit.schedule('t1', NOW + 30 * 24 * HOUR)).toThrow();
    expect(() => unit.schedule('nope', NOW + HOUR)).toThrow();
  });

  it('stays silent after stop', async () => {
    const time = clock();
    const { db } = database();
    const rig = sessions(thread());
    const { unit, ran } = continuations(db, rig.api, time);
    unit.start();
    unit.schedule('t1', NOW + 1000);
    unit.stop();
    await time.advance(5000);
    expect(rig.sent).toEqual([]);
    expect(ran).toEqual([]);
  });
});

describe('the hand-off brief', () => {
  const at = (seq: number) => ({ id: `i${seq}`, seq, turnId: 'turn', at: NOW });
  const items: Item[] = [
    { ...at(1), kind: 'user', text: 'Make the login form validate emails', attachments: [] },
    {
      ...at(2),
      kind: 'tool',
      tool: {
        name: 'Edit',
        category: 'edit',
        title: 'src/login.ts',
        status: 'done',
        detail: { type: 'edit', path: 'src/login.ts', added: 12, removed: 3, patch: null },
        startedAt: NOW,
        endedAt: NOW,
        parentItemId: null,
      },
    },
    {
      ...at(3),
      kind: 'tool',
      tool: {
        name: 'Bash',
        category: 'command',
        title: 'npm test',
        status: 'done',
        detail: {
          type: 'command',
          command: 'npm test',
          cwd: null,
          output: '',
          truncated: false,
          exitCode: 0,
        },
        startedAt: NOW,
        endedAt: NOW,
        parentItemId: null,
      },
    },
    { ...at(4), kind: 'text', text: 'The validation is in place.', streaming: false },
    { ...at(5), kind: 'user', text: 'Now add a test for empty input', attachments: [] },
  ];

  it('says the task, what was done and what is left, from the thread only', () => {
    const brief = buildBrief({
      thread: thread(),
      items,
      from: 'Demo',
      words: limitsStrings.en,
    });
    expect(brief).toContain('I am taking over a task from Demo');
    expect(brief).toContain('Make the login form validate emails');
    expect(brief).toContain('Edited src/login.ts (+12 −3)');
    expect(brief).toContain('Ran 1 command');
    expect(brief).toContain('The validation is in place.');
    expect(brief).toContain('## What is left\n\nNow add a test for empty input');
  });

  it('says plainly when nothing was changed', () => {
    const brief = buildBrief({
      thread: thread(),
      items: items.slice(0, 1),
      from: 'Demo',
      words: limitsStrings.es,
    });
    expect(brief).toContain('Todavía no se cambió nada.');
    expect(brief).not.toContain('Lo que falta');
  });
});
