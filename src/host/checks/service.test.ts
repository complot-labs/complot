import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CheckSpec, ChecksDomain } from '../../shared/checks';
import { readChecksMessage } from '../../shared/checks-message/message';
import type { CodeTurnEvent } from '../code/service';
import { silent } from '../git/testing/sandbox';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import type { SessionsEvent } from '../sessions/engine/service';
import type { Detected } from './detect';
import { type CheckEnd, type CheckProcess, HeadTail } from './runner';
import { ChecksService } from './service';
import { ChecksStore, checksMigrations } from './store';

const spec = (name: string, tests = false): CheckSpec => ({
  id: `script:${name}`,
  name,
  command: `pnpm run ${name}`,
  kind: tests ? 'test' : name === 'lint' ? 'lint' : 'types',
  found: true,
  tests,
});

/** A check that ends when the test says so. */
interface Started {
  readonly command: string;
  readonly cwd: string;
  finish(end: Partial<CheckEnd>, printed?: string): void;
  stopped: boolean;
}

function harness(folder: string, found: readonly CheckSpec[]) {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'checks', migrations: checksMigrations }], silent);
  const store = new ChecksStore(db);
  const emitted: { event: string; payload: unknown }[] = [];
  const sent: { threadId: string; text: string; whenBusy: string }[] = [];
  const started: Started[] = [];
  let codeListener: ((event: CodeTurnEvent) => void) | null = null;
  let sessionsListener: ((event: SessionsEvent) => void) | null = null;
  const threadState = { state: 'idle' as 'idle' | 'running', archivedAt: null as number | null };
  let clock = 1000;

  const service = new ChecksService({
    store,
    log: silent,
    emit: <E extends keyof ChecksDomain['events'] & string>(
      event: E,
      payload: ChecksDomain['events'][E],
    ) => {
      emitted.push({ event, payload });
    },
    language: () => 'en',
    sessions: () => ({
      subscribe: (listener: (event: SessionsEvent) => void) => {
        sessionsListener = listener;
        return () => {
          sessionsListener = null;
        };
      },
      thread: () => ({ ...threadState }) as never,
      send: async (params: { threadId: string; text: string; whenBusy: string }) => {
        sent.push(params);
        return { turnId: null, queuedId: null };
      },
    }),
    code: () => ({
      onTurn: (listener) => {
        codeListener = listener;
        return () => {
          codeListener = null;
        };
      },
      workspace: () => ({ projectId: 'p1' }) as never,
      startThread: async () => undefined as never,
      carry: async () => null,
      turns: () => [],
      leaveWorktree: async () => false,
    }),
    projectPath: async () => folder,
    detect: async (): Promise<Detected> => ({ found, unready: [] }),
    start: (command, options) => {
      const output = new HeadTail();
      let resolve: (end: CheckEnd) => void = () => undefined;
      const ended = new Promise<CheckEnd>((done) => {
        resolve = done;
      });
      const entry: Started = {
        command,
        cwd: options.cwd,
        stopped: false,
        finish: (end, printed = '') => {
          output.push(printed);
          resolve({ how: 'exit', code: 0, ms: 50, error: null, ...end });
        },
      };
      started.push(entry);
      const process: CheckProcess = {
        pid: 1,
        ended,
        output,
        stop: async () => {
          entry.stopped = true;
          resolve({ how: 'stopped', code: null, ms: 10, error: null });
        },
      };
      return process;
    },
    now: () => clock++,
  });
  service.start();

  const closeTurn = (turnId: string, files = 2, tree = `tree-${turnId}`): void =>
    codeListener?.({
      type: 'closed',
      threadId: 't1',
      turnId,
      projectId: 'p1',
      folder,
      tree,
      files,
    });
  const undo = (turnId: string, since: boolean): void =>
    codeListener?.({ type: 'undone', threadId: 't1', turnId, since });
  const turnEnded = (turnId: string, status: string): void =>
    sessionsListener?.({
      type: 'turnEnded',
      outcome: { threadId: 't1', turnId, status, text: '', error: null },
    } as SessionsEvent);
  const message = (text: string, turnId: string | null = 'next'): void =>
    sessionsListener?.({
      type: 'itemsChanged',
      threadId: 't1',
      ops: [{ op: 'add', item: { kind: 'user', text, turnId, origin: null } }],
    } as unknown as SessionsEvent);
  const settle = async (): Promise<void> => {
    for (let index = 0; index < 10; index++) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    service,
    store,
    emitted,
    sent,
    started,
    closeTurn,
    undo,
    turnEnded,
    message,
    settle,
    threadState,
  };
}

describe('ChecksService', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'complot-checks-svc-'));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('runs the static checks one at a time after a turn that changed files', async () => {
    const h = harness(folder, [spec('typecheck'), spec('lint'), spec('test', true)]);
    h.closeTurn('turn-1');
    await h.settle();
    expect(h.started.map((entry) => [entry.command, entry.cwd])).toEqual([
      ['pnpm run typecheck', folder],
    ]);
    const [running] = h.service.turns('t1');
    expect(running).toMatchObject({ state: 'running', testsLeft: 1 });
    expect(running?.results.map((r) => r.status)).toEqual(['running', 'waiting']);

    h.started[0]?.finish({ code: 0 });
    await h.settle();
    expect(h.started.map((entry) => entry.command)).toEqual([
      'pnpm run typecheck',
      'pnpm run lint',
    ]);
    h.started[1]?.finish({ code: 1 }, 'src/a.ts:1:1 error no-unused-vars');
    await h.settle();
    const [done] = h.service.turns('t1');
    expect(done?.state).toBe('done');
    expect(done?.results.map((r) => r.status)).toEqual(['passed', 'failed']);
    expect(h.service.output('t1', 'turn-1')['script:lint']).toContain('no-unused-vars');
    // Nothing went to the agent by itself.
    expect(h.sent).toEqual([]);
  });

  it('checks nothing after a turn that changed nothing, or one the person stopped', async () => {
    const h = harness(folder, [spec('typecheck')]);
    h.closeTurn('turn-1', 0);
    h.turnEnded('turn-2', 'cancelled');
    h.closeTurn('turn-2');
    await h.settle();
    expect(h.started).toEqual([]);
    expect(h.service.turns('t1')).toEqual([]);
  });

  it('shows nothing for a project with no checks', async () => {
    const h = harness(folder, []);
    h.closeTurn('turn-1');
    await h.settle();
    expect(h.service.turns('t1')).toEqual([]);
  });

  it("stops when the thread's next turn starts", async () => {
    const h = harness(folder, [spec('typecheck'), spec('lint')]);
    h.closeTurn('turn-1');
    await h.settle();
    h.message('fix the header');
    await h.settle();
    expect(h.started[0]?.stopped).toBe(true);
    expect(h.started.length).toBe(1);
    const [stopped] = h.service.turns('t1');
    expect(stopped?.state).toBe('stopped');
    expect(stopped?.results.map((r) => r.status)).toEqual(['stopped', 'stopped']);
  });

  it('does not check the same content twice', async () => {
    const h = harness(folder, [spec('typecheck')]);
    h.closeTurn('turn-1', 2, 'same');
    await h.settle();
    h.started[0]?.finish({ code: 2 }, 'error TS2322');
    await h.settle();
    h.closeTurn('turn-2', 1, 'same');
    await h.settle();
    expect(h.started.length).toBe(1);
    const second = h.service.turns('t1').find((turn) => turn.turnId === 'turn-2');
    expect(second?.state).toBe('done');
    expect(second?.results[0]).toMatchObject({ status: 'failed', reused: true });
    expect(h.service.output('t1', 'turn-2')['script:typecheck']).toContain('TS2322');
  });

  it('runs the tests on a press, and everything again on another', async () => {
    const h = harness(folder, [spec('typecheck'), spec('test', true)]);
    h.closeTurn('turn-1');
    await h.settle();
    h.started[0]?.finish({ code: 0 });
    await h.settle();
    await h.service.run('t1', 'turn-1', 'tests');
    await h.settle();
    expect(h.started.map((entry) => entry.command)).toEqual([
      'pnpm run typecheck',
      'pnpm run test',
    ]);
    h.started[1]?.finish({ how: 'slow', code: null });
    await h.settle();
    const [turn] = h.service.turns('t1');
    expect(turn).toMatchObject({ state: 'done', testsLeft: 0 });
    expect(turn?.results.map((r) => r.status)).toEqual(['passed', 'slow']);

    await h.service.run('t1', 'turn-1', 'again');
    await h.settle();
    expect(h.started.length).toBe(3);
  });

  it('sends a failure to the agent on a press, queued by the composer rule', async () => {
    const h = harness(folder, [spec('typecheck')]);
    h.closeTurn('turn-1');
    await h.settle();
    h.started[0]?.finish(
      { code: 2 },
      "src/a.ts(1,7): error TS2322: Type 'string' is not assignable",
    );
    await h.settle();
    await h.service.send('t1', 'turn-1');
    expect(h.sent.length).toBe(1);
    expect(h.sent[0]?.whenBusy).toBe('auto');
    expect(h.sent[0]?.text).toContain('`pnpm run typecheck` failed (exit code 2)');
    expect(h.sent[0]?.text).toContain('TS2322');
    // The thread reads it back to draw it as a card.
    expect(
      readChecksMessage(h.sent[0]?.text ?? '')?.map((check) => [check.name, check.exitCode]),
    ).toEqual([['typecheck', 2]]);
    expect(h.service.turns('t1')[0]?.sentAt).not.toBeNull();
  });

  it('with the switch on, sends by itself at most twice per message of the person', async () => {
    const h = harness(folder, [spec('typecheck')]);
    await h.service.setProject('p1', { sendFailures: true });
    const failTurn = async (turnId: string): Promise<void> => {
      h.closeTurn(turnId);
      await h.settle();
      h.started[h.started.length - 1]?.finish({ code: 1 }, 'error');
      await h.settle();
    };
    await failTurn('turn-1');
    // The agent's turn starts with the app's own message: it does not reset the count.
    h.message(h.sent[0]?.text ?? '', 'turn-2');
    await failTurn('turn-2');
    h.message(h.sent[1]?.text ?? '', 'turn-3');
    await failTurn('turn-3');
    expect(h.sent.length).toBe(2);
    // The person writes: the count starts again.
    h.message('try another way', 'turn-4');
    await failTurn('turn-4');
    expect(h.sent.length).toBe(3);
  });

  it('forgets the checks of a turn that was undone, and stops what runs', async () => {
    const h = harness(folder, [spec('typecheck')]);
    h.closeTurn('turn-1');
    await h.settle();
    h.started[0]?.finish({ code: 0 });
    await h.settle();
    h.closeTurn('turn-2');
    await h.settle();
    expect(h.started.length).toBe(2);
    h.undo('turn-2', false);
    await h.settle();
    expect(h.started[1]?.stopped).toBe(true);
    expect(h.service.turns('t1').map((turn) => turn.turnId)).toEqual(['turn-1']);
    h.undo('turn-1', true);
    expect(h.service.turns('t1')).toEqual([]);
  });

  it('keeps project choices', async () => {
    const h = harness(folder, [spec('typecheck'), spec('lint')]);
    const view = await h.service.setProject('p1', {
      removed: ['script:lint'],
      own: [{ name: 'schema', command: 'node check-schema.js' }],
      testsAfterTurn: true,
    });
    expect(view.checks.map((check) => check.id)).toEqual(['script:typecheck', 'own:0']);
    expect(view.removed.map((check) => check.id)).toEqual(['script:lint']);
    expect(view.config.testsAfterTurn).toBe(true);
    expect(h.emitted.some((entry) => entry.event === 'projectChanged')).toBe(true);
  });
});
