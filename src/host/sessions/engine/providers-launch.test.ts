import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../../shared/sessions';
import type { DriverContext, ProviderProbe } from '../driver';
import { sessionStrings } from '../strings';
import { FOCUS_REFRESH_MS, LOOK_AGAIN_MS, ProviderRegistry } from './providers';
import { ManualDriver, silent } from './testing';

/** A tool whose looks are counted and wait until the test lets them answer. */
class Looked extends ManualDriver {
  looks = 0;
  state: ProviderProbe['state'] = 'ready';
  readonly #waiting: (() => void)[] = [];
  readonly held: boolean;

  constructor(id: string, held = false) {
    super(id, id);
    this.held = held;
  }

  override async probe(): Promise<ProviderProbe> {
    this.looks++;
    if (this.held) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    return { ...(await super.probe()), state: this.state, path: `C:/tools/${this.id}.exe` };
  }

  answer(): void {
    this.#waiting.shift()?.();
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function registry(drivers: readonly Looked[]) {
  let now = 1_000_000;
  const marks = new Map<string, string>();
  const changes: (readonly ProviderStatus[])[] = [];
  const providers = new ProviderRegistry({
    loaders: Object.fromEntries(
      drivers.map((driver) => [driver.id, async () => ({ default: () => driver })]),
    ),
    context: (id): DriverContext => ({
      cacheDir: join('C:/nowhere', id),
      log: silent,
      executableOverride: null,
    }),
    log: silent,
    strings: () => sessionStrings.en,
    onChange: (statuses) => changes.push(statuses),
    retryDelaysMs: [],
    programMark: (path) => marks.get(path) ?? 'first',
    now: () => now,
  });
  await providers.load();
  return {
    providers,
    changes,
    pass: (ms: number) => {
      now += ms;
    },
    replace: (id: string) => marks.set(`C:/tools/${id}.exe`, 'second'),
  };
}

const looksOf = (drivers: readonly Looked[]) => drivers.map((driver) => driver.looks);

describe('the first look at the tools', () => {
  it('starts none of them before the window shows, whoever asks', async () => {
    const drivers = ['a', 'b', 'c'].map((id) => new Looked(id));
    const { providers } = await registry(drivers);
    providers.waitForStart();
    let answered = false;
    void providers.ready().then(() => {
      answered = true;
    });
    const controls = providers.controls('b', {});
    void providers.lookAfterAbsence();
    await tick();
    expect(looksOf(drivers)).toEqual([0, 0, 0]);
    expect(answered).toBe(false);

    await providers.firstLook(null, async () => undefined);
    await tick();
    expect(looksOf(drivers)).toEqual([1, 1, 1]);
    expect(answered).toBe(true);
    expect((await controls).length).toBeGreaterThan(0);
  });

  it('is two tools at a time, the one of the open conversation first', async () => {
    const drivers = ['a', 'b', 'c', 'd'].map((id) => new Looked(id, true));
    const [a, b, c, d] = drivers as [Looked, Looked, Looked, Looked];
    const { providers } = await registry(drivers);
    providers.waitForStart();
    const after: string[] = [];
    const round = providers.firstLook('c', async (id) => {
      after.push(id);
    });
    await tick();
    expect(looksOf(drivers)).toEqual([1, 0, 1, 0]);
    c.answer();
    await tick();
    // What follows a look (its plan usage) is asked before the next tool is started.
    expect(after).toEqual(['c']);
    expect(looksOf(drivers)).toEqual([1, 1, 1, 0]);
    a.answer();
    b.answer();
    await tick();
    d.answer();
    await round;
    expect(looksOf(drivers)).toEqual([1, 1, 1, 1]);
    expect([...after].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('comes at once for a tool that is used before, and is not made twice', async () => {
    const drivers = ['a', 'b'].map((id) => new Looked(id));
    const { providers } = await registry(drivers);
    providers.waitForStart();
    await providers.forUse('b');
    expect(looksOf(drivers)).toEqual([0, 1]);
    await providers.firstLook('b', async () => undefined);
    expect(looksOf(drivers)).toEqual([1, 1]);
  });

  it('lets go of what waits for it when the app quits', async () => {
    const drivers = [new Looked('a')];
    const { providers } = await registry(drivers);
    providers.waitForStart();
    const waiting = providers.ready();
    await providers.dispose();
    await waiting;
    expect(looksOf(drivers)).toEqual([0]);
  });
});

describe('coming back to the window', () => {
  it('looks only at what was not ready, was replaced, or was seen an hour ago', async () => {
    const drivers = ['ready', 'out', 'other'].map((id) => new Looked(id));
    const [, out] = drivers as [Looked, Looked, Looked];
    out.state = 'signedOut';
    const { providers, pass, replace } = await registry(drivers);
    await providers.probe();
    expect(looksOf(drivers)).toEqual([1, 1, 1]);

    // At once again: nothing.
    await providers.lookAfterAbsence();
    expect(looksOf(drivers)).toEqual([1, 1, 1]);

    pass(FOCUS_REFRESH_MS);
    await providers.lookAfterAbsence();
    expect(looksOf(drivers)).toEqual([1, 2, 1]);

    replace('other');
    await providers.lookAfterAbsence();
    expect(looksOf(drivers)).toEqual([1, 2, 2]);
    await providers.lookAfterAbsence();
    expect(looksOf(drivers)).toEqual([1, 2, 2]);

    pass(LOOK_AGAIN_MS);
    await providers.lookAfterAbsence();
    expect(looksOf(drivers)).toEqual([2, 3, 3]);
  });
});

describe('using a tool', () => {
  it('waits for a look when its program is another one, and looks beside it after an hour', async () => {
    const tool = new Looked('tool');
    const { providers, pass, replace } = await registry([tool]);
    await providers.probe();
    await providers.forUse('tool');
    expect(tool.looks).toBe(1);
    replace('tool');
    await providers.forUse('tool');
    expect(tool.looks).toBe(2);
    pass(LOOK_AGAIN_MS);
    await providers.forUse('tool');
    expect(tool.looks).toBe(3);
  });
});
