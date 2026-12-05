import { mkdtempSync, rmSync } from 'node:fs';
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

/**
 * What every driver must do, run against each of them: the demo driver
 * always, real tools from recorded fixtures. A driver passes when a session
 * opens, a tiny turn completes, a running turn stops on interrupt, and a
 * conversation comes back by its id.
 */

export type Scenario = 'tiny' | 'interrupt' | 'resume';

export interface ContractTarget {
  readonly name: string;
  /** A fresh driver for one scenario (recorded tools replay that scenario). */
  create(context: DriverContext, scenario: Scenario): ProviderDriver;
  readonly cwd: string;
  readonly controls?: Readonly<Record<string, string>>;
  readonly prompts: { readonly tiny: string; readonly long: string; readonly resume: string };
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
        { cacheDir, log: silentLog, executableOverride: null, language: () => 'en' },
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
}
