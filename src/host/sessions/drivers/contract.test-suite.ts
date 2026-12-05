import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PersonRequest, RequestAnswer } from '../../../shared/sessions';
import type {
  DriverContext,
  DriverEvent,
  DriverSession,
  ProviderDriver,
  SessionOptions,
} from '../driver';
import { DISPOSE_LIMIT_MS } from './lifecycle';

/**
 * What every driver must do, run against each of them: the demo driver
 * always, real tools from recorded fixtures. A driver passes when a session
 * opens, a tiny turn completes, a running turn stops on interrupt, and a
 * conversation comes back by its id — and when `dispose` keeps its contract:
 * idempotent, every process stopped and gone within the bound, every entry
 * point refused afterwards with nothing started.
 */

export type Scenario = 'tiny' | 'interrupt' | 'resume';

/** What a driver's tool processes are doing, as its fakes (or real harmless stand-ins) see them. */
export interface ProcessCount {
  /** Processes the driver started so far. */
  readonly started: number;
  /** Of those, the ones still running. */
  readonly running: number;
}

export interface ContractTarget {
  readonly name: string;
  /** A fresh driver for one scenario (recorded tools replay that scenario). */
  create(context: DriverContext, scenario: Scenario): ProviderDriver;
  readonly cwd: string;
  readonly controls?: Readonly<Record<string, string>>;
  readonly prompts: { readonly tiny: string; readonly long: string; readonly resume: string };
  /** The tool processes of a driver `create` made, for the dispose contract. */
  processes(driver: ProviderDriver): ProcessCount;
}

/**
 * The longest `dispose` may take: past it the engine logs the driver as not
 * stopped (its error path). A dispose that resolves sooner has seen its
 * processes exit: the tests check that by PID.
 */
export const DISPOSE_BOUND_MS = DISPOSE_LIMIT_MS;

/** Whether a process with this PID is still running. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Harmless stand-ins for a tool's process: each one writes its PID to a file
 * of its own and then idles until it is stopped. Tests start them in place of
 * a real tool and check by PID that a driver stopped them.
 */
export function harmlessTool(): {
  readonly command: string;
  /** Arguments for one stand-in. */
  args(): string[];
  /** The PIDs of every stand-in started so far (once each has written its file). */
  pids(): number[];
  /** Stops any stand-in still running, by its PID, and removes the folder. */
  cleanup(): void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'complot-harmless-'));
  let count = 0;
  const script =
    "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);";
  const pids = () =>
    readdirSync(dir)
      .filter((name) => name.endsWith('.pid'))
      .map((name) => Number(readFileSync(join(dir, name), 'utf8')))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  return {
    command: process.execPath,
    args: () => ['-e', script, join(dir, `${++count}.pid`)],
    pids,
    cleanup: () => {
      for (const pid of pids()) {
        if (isRunning(pid)) process.kill(pid);
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const silentLog: DriverContext['log'] = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export interface Recorder {
  readonly events: DriverEvent[];
  readonly requests: PersonRequest[];
  options(extra?: Partial<SessionOptions>): SessionOptions;
  /** Resolves with the first event of this type after `from`. */
  next<T extends DriverEvent['type']>(
    type: T,
    from?: number,
  ): Promise<Extract<DriverEvent, { type: T }>>;
}

export function recorder(cwd: string, controls: Readonly<Record<string, string>> = {}): Recorder {
  const events: DriverEvent[] = [];
  const requests: PersonRequest[] = [];
  const waiters = new Set<() => void>();
  return {
    events,
    requests,
    options: (extra = {}) => ({
      cwd,
      env: {},
      controls,
      resume: null,
      instructions: null,
      toolServers: [],
      additionalDirectories: [],
      onEvent: (event) => {
        events.push(event);
        for (const wake of [...waiters]) wake();
      },
      onRequest: async (request): Promise<RequestAnswer> => {
        requests.push(request);
        const allow = request.choices.find((choice) => choice.role === 'allow');
        return { choiceId: allow?.id ?? null, text: null, picks: {} };
      },
      ...extra,
    }),
    next: (type, from = 0) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`no ${type} event in time`));
        }, 10_000);
        const check = () => {
          const found = events.slice(from).find((event) => event.type === type);
          if (found === undefined) return;
          clearTimeout(timer);
          waiters.delete(check);
          resolve(found as never);
        };
        waiters.add(check);
        check();
      }),
  };
}

export function driverContract(target: ContractTarget): void {
  describe(`driver contract: ${target.name}`, () => {
    const cleanup: (() => Promise<void> | void)[] = [];
    afterEach(async () => {
      for (const task of cleanup.splice(0).reverse()) await task();
    });

    function make(scenario: Scenario): ProviderDriver {
      const cacheDir = mkdtempSync(join(tmpdir(), 'complot-contract-'));
      const driver = target.create(
        { cacheDir, log: silentLog, executableOverride: null, language: 'en' },
        scenario,
      );
      cleanup.push(async () => {
        await driver.dispose();
        rmSync(cacheDir, { recursive: true, force: true });
      });
      return driver;
    }

    async function open(
      driver: ProviderDriver,
      rec: Recorder,
      extra?: Partial<SessionOptions>,
    ): Promise<DriverSession> {
      const session = await driver.open(rec.options(extra));
      cleanup.push(() => session.close());
      return session;
    }

    it('reports itself ready with the basic capabilities', async () => {
      const probe = await make('tiny').probe();
      expect(probe.state).toBe('ready');
      expect(probe.version).not.toBeNull();
      expect(probe.capabilities).toEqual(expect.arrayContaining(['interrupt', 'resume']));
    });

    it('opens a session and runs a tiny turn', async () => {
      const driver = make('tiny');
      await driver.probe();
      const rec = recorder(target.cwd, target.controls);
      const session = await open(driver, rec);
      await session.send({ text: target.prompts.tiny, attachments: [] });
      const ended = await rec.next('turnEnded');
      expect(ended.status).toBe('completed');
      expect(ended.error).toBeNull();
      const types = rec.events.map((event) => event.type);
      expect(types).toContain('session');
      expect(types.indexOf('turnStarted')).toBeLessThan(types.indexOf('turnEnded'));
      const done = rec.events.filter((event) => event.type === 'textDone');
      expect(done.length).toBeGreaterThan(0);
      expect(done.every((event) => event.text.trim() !== '')).toBe(true);
      // Every text delta belongs to a block that is closed by the end of the turn.
      const opened = new Set(rec.events.flatMap((e) => (e.type === 'text' ? [e.id] : [])));
      const closed = new Set(done.map((event) => event.id));
      expect([...opened].filter((id) => !closed.has(id))).toEqual([]);
      expect(types.filter((type) => type === 'turnEnded')).toHaveLength(1);
      await session.close();
      await session.close();
    });

    it('stops a running turn on interrupt and stays usable', async () => {
      const driver = make('interrupt');
      await driver.probe();
      const rec = recorder(target.cwd, target.controls);
      const session = await open(driver, rec);
      await session.send({ text: target.prompts.long, attachments: [] });
      await rec.next('text');
      await session.interrupt();
      const ended = await rec.next('turnEnded');
      expect(ended.status).toBe('interrupted');
      expect(rec.events.filter((event) => event.type === 'turnEnded')).toHaveLength(1);
      expect(rec.events.some((event) => event.type === 'closed')).toBe(false);
    });

    it('resumes a conversation by its id', async () => {
      const driver = make('resume');
      await driver.probe();
      const first = recorder(target.cwd, target.controls);
      const session = await open(driver, first);
      await session.send({ text: target.prompts.tiny, attachments: [] });
      await first.next('turnEnded');
      const id = (await first.next('session')).providerSessionId;
      await session.close();

      const second = recorder(target.cwd, target.controls);
      const resumed = await open(driver, second, { resume: id });
      await resumed.send({ text: target.prompts.resume, attachments: [] });
      const ended = await second.next('turnEnded');
      expect(ended.status).toBe('completed');
      expect((await second.next('session')).providerSessionId).toBe(id);
    });
  });
  disposeContract(target);
}

/** What the dispose contract needs of a driver: a fresh one on the `tiny` scenario, and its processes. */
export type DisposeTarget = Pick<
  ContractTarget,
  'name' | 'create' | 'cwd' | 'controls' | 'processes'
>;

/**
 * The words of `dispose` in ../driver.ts, proven for one driver against its
 * fakes: idempotent, every process gone within the bound, every entry point
 * refused afterwards with nothing started, calls in flight ended.
 */
export function disposeContract(target: DisposeTarget): void {
  describe(`dispose contract: ${target.name}`, () => {
    const cleanup: (() => Promise<void> | void)[] = [];
    afterEach(async () => {
      for (const task of cleanup.splice(0).reverse()) await task();
    });

    function make(scenario: Scenario): ProviderDriver {
      const cacheDir = mkdtempSync(join(tmpdir(), 'complot-contract-'));
      const driver = target.create(
        { cacheDir, log: silentLog, executableOverride: null, language: 'en' },
        scenario,
      );
      cleanup.push(async () => {
        await driver.dispose();
        rmSync(cacheDir, { recursive: true, force: true });
      });
      return driver;
    }

    async function open(driver: ProviderDriver, rec: Recorder): Promise<DriverSession> {
      const session = await driver.open(rec.options());
      cleanup.push(() => session.close());
      return session;
    }

    it('dispose stops the open session and every process, within the bound, and twice', async () => {
      const driver = make('tiny');
      await driver.probe();
      const rec = recorder(target.cwd, target.controls);
      const session = await open(driver, rec);
      // Real stand-ins write their PID a moment after they start.
      await expect.poll(() => target.processes(driver).running).toBeGreaterThan(0);
      const started = performance.now();
      await driver.dispose();
      expect(performance.now() - started).toBeLessThan(DISPOSE_BOUND_MS);
      expect(target.processes(driver).running).toBe(0);
      await driver.dispose();
      await session.close();
      expect(target.processes(driver).running).toBe(0);
    });

    it('refuses every entry point after dispose and starts nothing', async () => {
      const driver = make('tiny');
      await driver.dispose();
      const before = target.processes(driver).started;
      const rec = recorder(target.cwd, target.controls);
      await expect(driver.probe()).rejects.toThrow();
      await expect(driver.controls({})).rejects.toThrow();
      await expect(driver.open(rec.options())).rejects.toThrow();
      if (driver.limits) await expect(driver.limits()).rejects.toThrow();
      if (driver.generate) {
        await expect(
          driver.generate({ purpose: 'threadTitle', input: 'Hello', cwd: null }),
        ).rejects.toThrow();
      }
      expect(target.processes(driver).started).toBe(before);
      expect(target.processes(driver).running).toBe(0);
      expect(rec.events).toEqual([]);
    });

    it('ends calls in flight when dispose begins, and leaves nothing running', async () => {
      const driver = make('tiny');
      const rec = recorder(target.cwd, target.controls);
      const probing = driver.probe();
      const opening = driver.open(rec.options());
      const started = performance.now();
      await driver.dispose();
      const [, opened] = await Promise.allSettled([probing, opening]);
      expect(performance.now() - started).toBeLessThan(DISPOSE_BOUND_MS);
      // An open that won the race is closed with the rest; one that lost was refused.
      if (opened?.status === 'fulfilled') cleanup.push(() => opened.value.close());
      expect(target.processes(driver).running).toBe(0);
      const count = target.processes(driver).started;
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(target.processes(driver).started).toBe(count);
      expect(target.processes(driver).running).toBe(0);
    });
  });
}
