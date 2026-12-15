import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderLimits } from '../../../shared/sessions';
import { type Database, openDatabase } from '../../kernel/database';
import { runMigrations } from '../../kernel/migrations';
import type { DriverContext, ProviderProbe } from '../driver';
import { sessionsMigrations } from '../migrations';
import { sessionStrings } from '../strings';
import { LimitsBook, stateOf } from './limits';
import { ProviderRegistry } from './providers';
import { SessionStore } from './store';
import { ManualDriver, silent } from './testing';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 13, 12, 0, 0);

/** A tool that reports usage for the account signed in, as a test sets it. */
class UsageDriver extends ManualDriver {
  account: { label: string | null; plan: string | null } | null = {
    label: 'ana@example.test',
    plan: 'Max',
  };
  answer: (() => Promise<ProviderLimits | null>) | null = null;
  reads = 0;

  constructor() {
    super('usage', 'Usage tool');
    this.capabilities = [...this.capabilities, 'limits'];
  }

  override async probe(): Promise<ProviderProbe> {
    return { ...(await super.probe()), account: this.account };
  }

  async limits(): Promise<ProviderLimits | null> {
    this.reads++;
    return this.answer === null ? null : this.answer();
  }
}

/** A tool that reports nothing. */
class QuietDriver extends ManualDriver {
  constructor() {
    super('quiet', 'Quiet tool');
  }
}

const figure = (patch: Partial<ProviderLimits> = {}): ProviderLimits => ({
  providerId: 'usage',
  account: null,
  state: 'ok',
  windows: [
    { id: 'five_hour', label: '', usedPercent: 40, resetsAt: T0 + 2 * HOUR, durationMs: 5 * HOUR },
    { id: 'seven_day', label: '', usedPercent: 13.7, resetsAt: T0 + 70 * HOUR },
  ],
  updatedAt: T0,
  unavailable: null,
  ...patch,
});

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const task of cleanup.splice(0).reverse()) task();
});

async function setup(options: { dir?: string } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'complot-limits-'));
  const db: Database = openDatabase(join(dir, 'complot.db'));
  runMigrations(db, [{ domain: 'sessions', migrations: sessionsMigrations }], silent);
  const store = new SessionStore(db);
  const driver = new UsageDriver();
  const quiet = new QuietDriver();
  let book: LimitsBook | null = null;
  const providers = new ProviderRegistry({
    loaders: {
      usage: async () => ({ default: () => driver }),
      quiet: async () => ({ default: () => quiet }),
    },
    context: (id): DriverContext => ({
      cacheDir: join(dir, 'cache', id),
      log: silent,
      executableOverride: null,
    }),
    log: silent,
    strings: () => sessionStrings.en,
    onChange: () => book?.providersChanged(),
    retryDelaysMs: [],
  });
  await providers.load();
  await providers.probe();
  const clock = { now: T0 };
  const changes: (readonly ProviderLimits[])[] = [];
  book = new LimitsBook({
    store,
    providers,
    strings: () => sessionStrings.en,
    log: silent,
    onChange: (snapshot) => changes.push(snapshot),
    now: () => clock.now,
    warnAt: () => 90,
  });
  const made = book;
  cleanup.push(() => {
    made.stop();
    db.close();
    if (options.dir === undefined) rmSync(dir, { recursive: true, force: true });
  });
  const of = (id: string) => made.snapshot().find((entry) => entry.providerId === id);
  return { book: made, driver, providers, clock, changes, of, dir, db };
}

describe('the state the windows say', () => {
  it('is at the limit when a window is full, close to it from the warning share', () => {
    const w = (usedPercent: number) => ({ id: 'x', label: '', usedPercent, resetsAt: null });
    expect(stateOf([w(40)], T0, 90)).toBe('ok');
    expect(stateOf([w(40), w(90)], T0, 90)).toBe('warning');
    expect(stateOf([w(100), w(10)], T0, 90)).toBe('reached');
    expect(stateOf([], T0, 90)).toBe('unknown');
    expect(stateOf([w(40)], null, 90)).toBe('unknown');
  });
});

describe('plan usage, one record per tool', () => {
  it('keeps every window under its own reset, read through the tool', async () => {
    const { book, driver, of } = await setup();
    driver.answer = async () => figure();
    await book.refresh();
    const usage = of('usage');
    expect(usage?.windows.map((w) => [w.id, w.usedPercent, w.resetsAt])).toEqual([
      ['five_hour', 40, T0 + 2 * HOUR],
      ['seven_day', 13.7, T0 + 70 * HOUR],
    ]);
    expect(usage?.state).toBe('ok');
    expect(usage?.checkedAt).toBe(T0);
    expect(usage?.error).toBeNull();
  });

  it('a tool that reports nothing says why, with no window and no zero', async () => {
    const { book, of } = await setup();
    await book.refresh();
    const quiet = of('quiet');
    expect(quiet?.windows).toEqual([]);
    expect(quiet?.state).toBe('unknown');
    expect(quiet?.unavailable).toBe('Reports nothing.');
  });

  it('a tool that reports but was not read yet has no figure and no made-up reason', async () => {
    const { of } = await setup();
    const usage = of('usage');
    expect(usage?.windows).toEqual([]);
    expect(usage?.unavailable).toBeNull();
    expect(usage?.updatedAt).toBeNull();
  });

  it('a window whose reset passed leaves, and a limit reached lifts with it', async () => {
    const { book, driver, clock, of } = await setup();
    driver.answer = async () =>
      figure({
        state: 'reached',
        windows: [
          { id: 'five_hour', label: '', usedPercent: 100, resetsAt: T0 + HOUR },
          { id: 'seven_day', label: '', usedPercent: 50, resetsAt: T0 + 70 * HOUR },
        ],
      });
    await book.refresh();
    expect(of('usage')?.state).toBe('reached');
    clock.now = T0 + HOUR + 1;
    const after = of('usage');
    expect(after?.windows.map((w) => w.id)).toEqual(['seven_day']);
    expect(after?.state).toBe('ok');
  });

  it('a limit the tool declared with no full window holds until a window resets', async () => {
    const { book, driver, clock, of } = await setup();
    driver.answer = async () => figure({ state: 'reached' });
    await book.refresh();
    expect(of('usage')?.state).toBe('reached');
    clock.now = T0 + 2 * HOUR + 1;
    expect(of('usage')?.state).toBe('ok');
  });

  it('says the change at the reset itself, without asking the tool', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { book, driver, clock, changes } = await setup();
    driver.answer = async () =>
      figure({ windows: [{ id: 'five_hour', label: '', usedPercent: 100, resetsAt: T0 + HOUR }] });
    await book.refresh();
    const reads = driver.reads;
    const before = changes.length;
    clock.now = T0 + HOUR + 60;
    vi.advanceTimersByTime(HOUR + 60);
    expect(changes.length).toBe(before + 1);
    const last = changes.at(-1)?.find((entry) => entry.providerId === 'usage');
    expect(last?.windows).toEqual([]);
    expect(last?.state).toBe('unknown');
    expect(driver.reads).toBe(reads);
  });

  it('a figure that could not be read again keeps its age and says why', async () => {
    const { book, driver, clock, of } = await setup();
    driver.answer = async () => figure();
    await book.refresh();
    clock.now = T0 + 2 * HOUR - 60_000;
    driver.answer = async () => {
      throw new Error('The tool did not answer');
    };
    await book.refresh();
    const usage = of('usage');
    expect(usage?.updatedAt).toBe(T0);
    expect(usage?.checkedAt).toBe(T0 + 2 * HOUR - 60_000);
    expect(usage?.error).toContain('The tool did not answer');
    expect(usage?.windows).toHaveLength(2);
  });

  it('asks again only what is older than asked, one read at a time', async () => {
    const { book, driver, clock } = await setup();
    let release = () => undefined as void;
    driver.answer = () =>
      new Promise((resolve) => {
        release = () => resolve(figure());
      });
    book.refreshIfOlder(60_000);
    book.refreshIfOlder(60_000);
    book.refreshIfOlder(0, 'usage');
    await Promise.resolve();
    expect(driver.reads).toBe(1);
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    clock.now = T0 + 30_000;
    book.refreshIfOlder(60_000);
    expect(driver.reads).toBe(1);
    clock.now = T0 + 61_000;
    book.refreshIfOlder(60_000);
    await Promise.resolve();
    expect(driver.reads).toBe(2);
  });

  it('leaves a tool that is updating alone until it is woken', async () => {
    const { book, driver, providers } = await setup();
    driver.answer = async () => figure();
    const wake = providers.quiet('usage');
    await book.refresh();
    await book.refresh('usage');
    expect(driver.reads).toBe(0);
    wake();
    await book.refresh('usage');
    expect(driver.reads).toBe(1);
  });

  it('drops the figure when another account signs in, and asks the tool again', async () => {
    const { book, driver, providers, of } = await setup();
    driver.answer = async () => figure();
    await book.refresh();
    expect(of('usage')?.windows).toHaveLength(2);
    driver.answer = null;
    driver.account = { label: 'ben@example.test', plan: 'Max' };
    await providers.probe();
    const usage = of('usage');
    expect(usage?.windows).toEqual([]);
    expect(usage?.updatedAt).toBeNull();
    expect(driver.reads).toBe(2);
  });

  it('after a restart, a figure kept from another plan is not shown', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'complot-limits-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const first = await setup({ dir });
    first.driver.answer = async () => figure();
    await first.book.refresh();
    first.book.stop();
    first.db.close();
    cleanup.splice(-1);
    const second = await setup({ dir });
    expect(second.of('usage')?.windows).toHaveLength(2);
    second.driver.account = { label: null, plan: 'Pro' };
    await second.providers.probe();
    expect(second.of('usage')?.windows).toEqual([]);
  });

  it('records what a tool emits during a turn as its whole figure', async () => {
    const { book, of } = await setup();
    book.record(
      figure({ windows: [{ id: 'seven_day', label: '', usedPercent: 91, resetsAt: T0 + HOUR }] }),
    );
    const usage = of('usage');
    expect(usage?.state).toBe('warning');
    expect(usage?.windows.map((w) => w.usedPercent)).toEqual([91]);
  });
});

describe('what a tool with no figure said when it refused', () => {
  it('holds the tool’s own sentence and when it was seen, until a turn of that tool completes', async () => {
    const { book, clock, of, changes } = await setup();
    clock.now = T0 + HOUR;
    book.refused('quiet', 'Free usage limit reached.');
    expect(of('quiet')?.refusal).toEqual({ text: 'Free usage limit reached.', at: T0 + HOUR });
    // Still no figure and no state of its own: only the words the tool said.
    expect(of('quiet')?.windows).toEqual([]);
    expect(of('quiet')?.state).toBe('unknown');
    expect(changes.at(-1)?.find((entry) => entry.providerId === 'quiet')?.refusal?.text).toBe(
      'Free usage limit reached.',
    );
    book.turnCompleted('usage');
    expect(of('quiet')?.refusal?.text).toBe('Free usage limit reached.');
    book.turnCompleted('quiet');
    expect(of('quiet')?.refusal ?? null).toBeNull();
  });

  it('is not kept beside a figure: the windows already say the limit', async () => {
    const { book, driver, of } = await setup();
    driver.answer = async () => figure();
    await book.refresh();
    book.refused('usage', 'The usage limit was reached');
    expect(of('usage')?.refusal ?? null).toBeNull();
  });

  it('ignores a tool the app does not know, and says nothing after the stop', async () => {
    const { book, of, changes } = await setup();
    book.refused('nobody', 'Free usage limit reached.');
    expect(of('nobody')).toBeUndefined();
    book.stop();
    const before = changes.length;
    book.refused('quiet', 'Free usage limit reached.');
    expect(changes.length).toBe(before);
  });
});
