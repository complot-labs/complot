import { describe, expect, it, vi } from 'vitest';
import type { ProviderStatus } from '../../shared/sessions';
import type { ToolUpdatesState } from '../../shared/toolUpdates';
import {
  type AnnouncedStore,
  type CheckerOptions,
  EVERY_MS,
  START_DELAY_MS,
  type Timers,
  ToolUpdatesChecker,
} from './checker';
import type { Plan } from './plans';

/** One timer at a time, moved by hand. */
class Clock implements Timers {
  now = 0;
  readonly pending = new Map<number, { at: number; run: () => void }>();
  #next = 1;
  set(run: () => void, ms: number): unknown {
    const id = this.#next++;
    this.pending.set(id, { at: this.now + ms, run });
    return id;
  }
  clear(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  /** Moves time on, running what falls due; returns how many ran. */
  advance(ms: number): number {
    this.now += ms;
    let ran = 0;
    for (const [id, timer] of [...this.pending]) {
      if (timer.at <= this.now) {
        this.pending.delete(id);
        timer.run();
        ran++;
      }
    }
    return ran;
  }
}

function tool(id: string, version: string): ProviderStatus {
  return {
    id,
    name: id === 'claude' ? 'Claude Code' : id,
    state: 'ready',
    reason: null,
    version,
    path: `C:/tools/${id}.exe`,
    account: null,
    capabilities: [],
    missing: {},
  };
}

function memoryStore(): AnnouncedStore & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    all: () => map,
    put: (entries) => {
      for (const [id, version] of entries) map.set(id, version);
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(overrides: Partial<CheckerOptions> = {}) {
  const clock = new Clock();
  let installed: ProviderStatus[] = [tool('claude', '2.3.2'), tool('codex', '0.172.0')];
  const latest: Record<string, string> = { claude: '2.4.5', codex: '0.172.0' };
  const reads: string[] = [];
  let enabled = true;
  const states: ToolUpdatesState[] = [];
  let finish: (code: number | null) => void = () => undefined;
  const runs: string[] = [];
  const closed: string[] = [];
  const store = memoryStore();
  const plan = (id: string): Plan => ({
    install: 'native',
    feed: { kind: 'text', url: `http://127.0.0.1:9/${id}` },
    command: id === 'codex' ? null : `& 'C:/tools/${id}.exe' update`,
  });
  const checker = new ToolUpdatesChecker({
    providers: async () => installed,
    refresh: async () => installed,
    plan: (provider) => plan(provider.id),
    installed: async (provider) => provider.version,
    latest: async (p) => {
      const id = p.feed.kind === 'text' ? (p.feed.url.split('/').pop() ?? '') : '';
      reads.push(id);
      const version = latest[id];
      if (version === undefined) throw new Error('no answer');
      return version;
    },
    enabled: () => enabled,
    announced: store,
    run: async (provider, command) => {
      runs.push(`${provider.id}: ${command}`);
      return {
        terminalId: `t-${runs.length}`,
        ended: new Promise((resolve) => {
          finish = resolve;
        }),
      };
    },
    close: async (id) => {
      closed.push(id);
    },
    emit: (state) => states.push(state),
    log: { warn: () => undefined },
    timers: clock,
    now: () => clock.now,
    ...overrides,
  });
  return {
    checker,
    clock,
    reads,
    states,
    store,
    runs,
    closed,
    latest,
    setInstalled: (next: ProviderStatus[]) => {
      installed = next;
    },
    setEnabled: (value: boolean) => {
      enabled = value;
    },
    finish: (code: number | null) => finish(code),
  };
}

describe('when the tools are checked', () => {
  it('waits for the window, then a short while, never on the way to it', async () => {
    const t = setup();
    expect(t.clock.pending.size).toBe(0);
    expect(t.clock.advance(EVERY_MS)).toBe(0);
    expect(t.reads).toEqual([]);
    t.checker.visible(true);
    expect(t.clock.advance(START_DELAY_MS - 1)).toBe(0);
    expect(t.clock.advance(1)).toBe(1);
    await flush();
    expect(t.reads.sort()).toEqual(['claude', 'codex']);
  });

  it('looks again every six hours with one timer, never a loop', async () => {
    const t = setup();
    t.checker.visible(true);
    t.clock.advance(START_DELAY_MS);
    await flush();
    expect(t.clock.pending.size).toBe(1);
    expect(t.clock.advance(EVERY_MS - 1)).toBe(0);
    t.clock.advance(1);
    await flush();
    expect(t.reads).toHaveLength(4);
    expect(t.clock.pending.size).toBe(1);
  });

  it('reads nothing while the window is hidden; a check that fell due waits for it', async () => {
    const t = setup();
    t.checker.visible(true);
    t.clock.advance(START_DELAY_MS);
    await flush();
    t.checker.visible(false);
    t.clock.advance(EVERY_MS * 3);
    await flush();
    expect(t.reads).toHaveLength(2);
    expect(t.clock.pending.size).toBe(0);
    t.checker.visible(true);
    t.clock.advance(START_DELAY_MS);
    await flush();
    expect(t.reads).toHaveLength(4);
  });

  it('contacts nothing with the switch off, and stops what was planned', async () => {
    const t = setup();
    t.setEnabled(false);
    t.checker.visible(true);
    t.clock.advance(START_DELAY_MS);
    await flush();
    expect(t.reads).toEqual([]);
    await t.checker.check();
    expect(t.reads).toEqual([]);
    expect(t.checker.state()).toMatchObject({ enabled: false, tools: [], unannounced: null });

    // On, then off before the first check: the timer goes with it.
    t.setEnabled(true);
    t.checker.switched();
    await flush();
    expect(t.reads).toHaveLength(2);
    t.setEnabled(false);
    t.checker.switched();
    expect(t.clock.pending.size).toBe(0);
    t.clock.advance(EVERY_MS * 2);
    await flush();
    expect(t.reads).toHaveLength(2);
    expect(t.checker.state().tools).toEqual([]);
  });

  it('says which tool has a newer version, and which can be updated here', async () => {
    const t = setup();
    const state = await t.checker.check();
    const claude = state.tools.find((entry) => entry.providerId === 'claude');
    const codex = state.tools.find((entry) => entry.providerId === 'codex');
    expect(claude).toMatchObject({
      installed: '2.3.2',
      latest: '2.4.5',
      available: true,
      updatable: true,
    });
    // The exact line it runs, for the person to run by hand after a failure.
    expect(claude?.command).toEqual(expect.stringMatching(/ update$/));
    expect(codex).toMatchObject({
      installed: '0.172.0',
      latest: '0.172.0',
      available: false,
      updatable: false,
      command: null,
    });
  });

  it('keeps a failed read in words, without claiming anything', async () => {
    const t = setup();
    delete t.latest.claude;
    const state = await t.checker.check();
    expect(state.tools.find((entry) => entry.providerId === 'claude')).toMatchObject({
      latest: null,
      available: false,
      error: 'no answer',
    });
  });
});

describe('the notice', () => {
  it('counts the updates once, and never again for the same versions', async () => {
    const t = setup();
    t.latest.codex = '0.174.0';
    let state = await t.checker.check();
    expect(state.unannounced).toEqual({ key: 'claude@2.4.5,codex@0.174.0', count: 2 });
    t.checker.announced('claude@2.4.5,codex@0.174.0');
    expect(t.checker.state().unannounced).toBeNull();
    state = await t.checker.check();
    expect(state.unannounced).toBeNull();
    // A newer version of one of them is news again, and only that one.
    t.latest.claude = '2.5.0';
    state = await t.checker.check();
    expect(state.unannounced).toEqual({ key: 'claude@2.5.0', count: 1 });
  });

  it('remembers what was told across starts, and writes only what it knows', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.announced('claude@2.4.5,claude@9.9.9,someone@1.0.0,bad');
    expect([...t.store.map]).toEqual([['claude', '2.4.5']]);
    const again = setup({ announced: t.store });
    expect((await again.checker.check()).unannounced).toBeNull();
  });
});

describe('an update', () => {
  it('runs the tool’s own command, then reads the version again and settles', async () => {
    const t = setup();
    await t.checker.check();
    const started = await t.checker.update('claude');
    expect(t.runs).toEqual([`claude: & 'C:/tools/claude.exe' update`]);
    expect(started.tools.find((entry) => entry.providerId === 'claude')).toMatchObject({
      running: true,
      terminalId: 't-1',
    });
    t.setInstalled([tool('claude', '2.4.5'), tool('codex', '0.172.0')]);
    t.finish(0);
    await flush();
    await flush();
    expect(t.checker.state().tools.find((entry) => entry.providerId === 'claude')).toMatchObject({
      installed: '2.4.5',
      available: false,
      running: false,
      failure: null,
      terminalId: 't-1',
    });
    await t.checker.dismiss('claude');
    expect(t.closed).toEqual(['t-1']);
    expect(
      t.checker.state().tools.find((entry) => entry.providerId === 'claude')?.terminalId,
    ).toBeNull();
  });

  it('says it failed, with the exit code, or when the version did not change', async () => {
    const t = setup();
    await t.checker.check();
    await t.checker.update('claude');
    t.finish(1);
    await flush();
    await flush();
    expect(t.checker.state().tools.find((entry) => entry.providerId === 'claude')).toMatchObject({
      running: false,
      available: true,
      failure: { kind: 'exit', code: 1 },
    });
    await t.checker.update('claude');
    expect(t.closed).toEqual(['t-1']);
    t.finish(0);
    await flush();
    await flush();
    expect(t.checker.state().tools.find((entry) => entry.providerId === 'claude')?.failure).toEqual(
      {
        kind: 'unchanged',
      },
    );
  });

  it('refuses a tool it cannot update', async () => {
    const t = setup();
    await t.checker.check();
    await expect(t.checker.update('codex')).rejects.toThrow('cannot update');
    await expect(t.checker.update('nobody')).rejects.toThrow();
    expect(t.runs).toEqual([]);
  });

  it('says so when the terminal does not start', async () => {
    const t = setup({
      run: vi.fn(async () => {
        throw new Error('PowerShell was not found on this computer');
      }),
    });
    await t.checker.check();
    const state = await t.checker.update('claude');
    expect(state.tools.find((entry) => entry.providerId === 'claude')).toMatchObject({
      running: false,
      failure: { kind: 'start', message: 'PowerShell was not found on this computer' },
    });
  });
});
