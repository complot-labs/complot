import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../shared/sessions';
import type { ToolUpdate, ToolUpdatesState, UpdateHold } from '../../shared/toolUpdates';
import {
  type CheckerOptions,
  EVERY_MS,
  START_DELAY_MS,
  type Timers,
  ToolUpdatesChecker,
} from './checker';
import { commandLine, type Launch, type Plan } from './plans';
import type { RunEnd, UpdateProcess } from './runner';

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

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** An update process the test ends by hand. */
class FakeRun implements UpdateProcess {
  readonly pid = 1;
  readonly ended: Promise<RunEnd>;
  text = '';
  stopped = false;
  #end: (end: RunEnd) => void = () => undefined;
  constructor(
    readonly launch: Launch,
    readonly progress: (percent: number) => void,
  ) {
    this.ended = new Promise((resolve) => {
      this.#end = resolve;
    });
  }
  output(): string {
    return this.text;
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.#end({ code: null, how: 'stopped', error: null });
  }
  exit(code: number | null, text = ''): void {
    this.text = text;
    this.#end({ code, how: 'exit', error: null });
  }
  end(how: RunEnd['how'], error: string | null = null): void {
    this.#end({ code: null, how, error });
  }
}

function setup(overrides: Partial<CheckerOptions> = {}) {
  const clock = new Clock();
  let installed: ProviderStatus[] = [tool('claude', '2.3.2'), tool('codex', '0.172.0')];
  const latest: Record<string, string> = { claude: '2.4.5', codex: '0.172.0', grok: '1.0.96' };
  const reads: string[] = [];
  let enabled = true;
  const states: ToolUpdatesState[] = [];
  const runs: FakeRun[] = [];
  const holds = new Map<string, UpdateHold>();
  const log: string[] = [];
  const busy: string[] = [];
  const plan = (id: string): Plan => {
    const launch: Launch | null =
      id === 'codex' ? null : { file: `C:/tools/${id}.exe`, args: ['update'] };
    return {
      install: 'native',
      feed: { kind: 'text', url: `http://127.0.0.1:9/${id}` },
      launch,
      command: launch === null ? null : commandLine(launch),
      folder: launch === null ? null : 'C:/tools',
    };
  };
  const checker = new ToolUpdatesChecker({
    providers: async () => installed,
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
    start: (launch, progress) => {
      const run = new FakeRun(launch, progress);
      runs.push(run);
      log.push(`run ${launch.file}`);
      return run;
    },
    limitMs: 600_000,
    working: (id) => holds.get(id) ?? null,
    quiet: async (id) => {
      log.push(`quiet ${id}`);
      return async () => {
        log.push(`wake ${id}`);
      };
    },
    busy: (label) => {
      busy.push(label);
      return () => {
        busy.splice(busy.indexOf(label), 1);
      };
    },
    emit: (state) => states.push(state),
    log: { info: () => undefined, warn: () => undefined },
    timers: clock,
    now: () => clock.now,
    ...overrides,
  });
  return {
    checker,
    clock,
    reads,
    states,
    runs,
    latest,
    holds,
    log,
    busy,
    installed: () => installed,
    setInstalled: (next: ProviderStatus[]) => {
      installed = next;
    },
    /** The tool reports this version from now on. */
    bump: (id: string, version: string) => {
      installed = installed.map((entry) => (entry.id === id ? tool(id, version) : entry));
    },
    setEnabled: (value: boolean) => {
      enabled = value;
    },
    of: (id: string): ToolUpdate | undefined =>
      checker.state().tools.find((entry) => entry.providerId === id),
  };
}

/** Lets every promise that is ready run (a run ending, the version read again). */
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flush();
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
    expect(t.checker.state()).toMatchObject({ enabled: false, tools: [] });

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

describe('every start', () => {
  it('offers the same update again at the next start: nothing remembers who was told', async () => {
    const t = setup();
    t.latest.codex = '0.174.0';
    const first = await t.checker.check();
    const offered = (state: ToolUpdatesState) =>
      state.tools
        .filter((tool) => tool.available)
        .map((tool) => `${tool.providerId}@${tool.latest}`);
    expect(offered(first)).toEqual(['claude@2.4.5', 'codex@0.174.0']);
    // The next start of the app: a checker of its own, the same versions out there.
    const next = setup();
    next.latest.codex = '0.174.0';
    expect(offered(await next.checker.check())).toEqual(['claude@2.4.5', 'codex@0.174.0']);
  });
});

describe('an update', () => {
  it('runs the tool’s own command in the background, then says the version it reports now', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.update('claude');
    expect(t.of('claude')?.phase).toBe('running');
    await settle();
    // Made quiet first, then the tool's own command, with nothing of a terminal around it.
    expect(t.log).toEqual(['quiet claude', 'run C:/tools/claude.exe']);
    expect(t.runs[0]?.launch).toEqual({ file: 'C:/tools/claude.exe', args: ['update'] });
    expect(t.busy).toEqual(['toolUpdate:claude']);
    t.bump('claude', '2.4.5');
    t.runs[0]?.exit(0, 'Updated to 2.4.5');
    await settle();
    expect(t.log).toEqual(['quiet claude', 'run C:/tools/claude.exe', 'wake claude']);
    expect(t.of('claude')).toMatchObject({
      phase: 'done',
      updatedTo: '2.4.5',
      installed: '2.4.5',
      available: false,
      failure: null,
    });
    expect(t.busy).toEqual([]);
    expect(t.checker.output('claude')).toBe('Updated to 2.4.5');
    t.checker.dismiss('claude');
    expect(t.of('claude')?.phase).toBeNull();
  });

  it('shows the percent only when the command reports one', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    expect(t.of('claude')?.progress).toBeNull();
    t.runs[0]?.progress(40);
    expect(t.of('claude')?.progress).toBe(40);
    t.bump('claude', '2.4.5');
    t.runs[0]?.exit(0);
    await settle();
    expect(t.of('claude')?.progress).toBeNull();
  });

  it('says it failed with the exit code, or when the version did not change', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    t.runs[0]?.exit(1, 'something odd');
    await settle();
    expect(t.of('claude')).toMatchObject({
      phase: 'failed',
      available: true,
      failure: { kind: 'exit', code: 1 },
    });
    t.checker.update('claude');
    await settle();
    t.runs[1]?.exit(0);
    await settle();
    expect(t.of('claude')?.failure).toEqual({ kind: 'unchanged' });
  });

  it('names each failure it recognises', async () => {
    const cases: [string, number | null, string, Record<string, unknown>][] = [
      ['elevation', 740, 'The requested operation requires elevation.', { kind: 'elevation' }],
      ['in use', 1, 'npm error code EBUSY\nnpm error syscall rename', { kind: 'inUse' }],
      ['network', 1, 'npm error code ENOTFOUND\nnpm error network', { kind: 'network' }],
      [
        'missing',
        9009,
        "'npm' is not recognized as an internal or external command,",
        { kind: 'missing', program: 'npm' },
      ],
    ];
    for (const [name, code, text, failure] of cases) {
      const t = setup();
      await t.checker.check();
      t.checker.update('claude');
      await settle();
      t.runs[0]?.exit(code, text);
      await settle();
      expect(t.of('claude')?.failure, name).toMatchObject(failure);
    }
  });

  it('says it stopped at a question, or after running too long', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    t.runs[0]?.end('question');
    await settle();
    expect(t.of('claude')?.failure).toEqual({ kind: 'question' });
    t.checker.update('claude');
    await settle();
    t.runs[1]?.end('timeout');
    await settle();
    expect(t.of('claude')?.failure).toEqual({ kind: 'timeout', afterMs: 600_000 });
  });

  it('says so when the command does not start, with why', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    t.runs[0]?.end('notStarted', 'spawn C:/tools/claude.exe ENOENT');
    await settle();
    expect(t.of('claude')?.failure).toEqual({ kind: 'missing', program: 'claude' });
    t.checker.update('claude');
    await settle();
    t.runs[1]?.end('notStarted', 'spawn UNKNOWN');
    await settle();
    expect(t.of('claude')?.failure).toEqual({ kind: 'start', message: 'spawn UNKNOWN' });
    expect(t.checker.output('claude')).toBe('spawn UNKNOWN');
  });

  it('refuses a tool it cannot update', async () => {
    const t = setup();
    await t.checker.check();
    expect(() => t.checker.update('codex')).toThrow('cannot update');
    expect(() => t.checker.update('nobody')).toThrow();
    expect(t.runs).toEqual([]);
  });

  it('asking again while it runs changes nothing', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.update('claude');
    t.checker.update('claude');
    await settle();
    expect(t.runs).toHaveLength(1);
  });

  it('stops the running update when the app stops', async () => {
    const t = setup();
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    await t.checker.stop();
    expect(t.runs[0]?.stopped).toBe(true);
  });
});

describe('a tool that is working', () => {
  it('waits for its threads and agents, says for whom, and starts once they finish', async () => {
    const t = setup();
    await t.checker.check();
    t.holds.set('claude', { threads: [], agents: ['Atlas'] });
    t.checker.update('claude');
    expect(t.of('claude')).toMatchObject({
      phase: 'waiting',
      hold: { threads: [], agents: ['Atlas'] },
    });
    await settle();
    expect(t.runs).toHaveLength(0);
    expect(t.log).toEqual([]);
    // A thread starts too: the words follow.
    t.holds.set('claude', { threads: ['Fix the login', 'Tidy the docs'], agents: ['Atlas'] });
    t.checker.workChanged();
    expect(t.of('claude')?.hold).toEqual({
      threads: ['Fix the login', 'Tidy the docs'],
      agents: ['Atlas'],
    });
    t.holds.delete('claude');
    t.checker.workChanged();
    expect(t.of('claude')?.phase).toBe('running');
    await settle();
    expect(t.runs).toHaveLength(1);
  });

  it('can be taken back while it waits, not once it runs', async () => {
    const t = setup();
    await t.checker.check();
    t.holds.set('claude', { threads: ['Fix the login'], agents: [] });
    t.checker.update('claude');
    t.checker.cancel('claude');
    expect(t.of('claude')?.phase).toBeNull();
    t.holds.delete('claude');
    t.checker.workChanged();
    await settle();
    expect(t.runs).toHaveLength(0);
    t.checker.update('claude');
    await settle();
    t.checker.cancel('claude');
    expect(t.of('claude')?.phase).toBe('running');
  });

  it('goes back to waiting when a turn starts while the tool is made quiet', async () => {
    const late = setup({
      quiet: async (id) => {
        late.holds.set(id, { threads: ['Fix the login'], agents: [] });
        late.log.push(`quiet ${id}`);
        return async () => {
          late.log.push(`wake ${id}`);
        };
      },
    });
    await late.checker.check();
    late.checker.update('claude');
    await settle();
    expect(late.runs).toHaveLength(0);
    expect(late.log).toEqual(['quiet claude', 'wake claude']);
    expect(late.of('claude')).toMatchObject({
      phase: 'waiting',
      hold: { threads: ['Fix the login'] },
    });
  });
});

describe('several updates', () => {
  /** Claude, Grok and OpenCode each have a newer version; Codex has one the app cannot run. */
  async function three() {
    const t = setup();
    t.latest.codex = '0.174.0';
    t.latest.grok = '1.0.106';
    t.latest.opencode = '1.19.6';
    t.setInstalled([...t.installed(), tool('grok', '1.0.96'), tool('opencode', '1.19.5')]);
    await t.checker.check();
    return t;
  }

  it('run together, each with its own line and progress; a failure ends only its own', async () => {
    const t = await three();
    t.checker.updateAll();
    expect(t.of('claude')?.phase).toBe('running');
    expect(t.of('grok')?.phase).toBe('running');
    expect(t.of('opencode')?.phase).toBe('running');
    expect(t.of('codex')?.phase).toBeNull();
    await settle();
    expect(t.runs.map((run) => run.launch.file)).toEqual([
      'C:/tools/claude.exe',
      'C:/tools/grok.exe',
      'C:/tools/opencode.exe',
    ]);
    // The quit prompt counts every one of them.
    expect([...t.busy].sort()).toEqual([
      'toolUpdate:claude',
      'toolUpdate:grok',
      'toolUpdate:opencode',
    ]);
    t.runs[1]?.progress(40);
    expect(t.of('grok')?.progress).toBe(40);
    expect(t.of('claude')?.progress).toBeNull();
    t.runs[0]?.exit(1, 'npm error code EBUSY');
    await settle();
    expect(t.of('claude')).toMatchObject({ phase: 'failed', failure: { kind: 'inUse' } });
    expect(t.of('grok')).toMatchObject({ phase: 'running', progress: 40 });
    expect(t.of('opencode')?.phase).toBe('running');
    t.bump('grok', '1.0.106');
    t.runs[1]?.exit(0);
    await settle();
    expect(t.of('grok')).toMatchObject({ phase: 'done', updatedTo: '1.0.106' });
    expect(t.of('opencode')?.phase).toBe('running');
    expect(t.busy).toEqual(['toolUpdate:opencode']);
    expect(t.runs).toHaveLength(3);
  });

  it('each Update pressed starts at once, whatever else runs', async () => {
    const t = await three();
    t.checker.update('grok');
    await settle();
    t.checker.update('opencode');
    expect(t.of('opencode')?.phase).toBe('running');
    await settle();
    expect(t.runs).toHaveLength(2);
    expect(t.of('grok')?.phase).toBe('running');
  });

  it('only a tool whose own turn is working waits, and it can be taken back alone', async () => {
    const t = await three();
    t.holds.set('claude', { threads: ['Fix the login'], agents: [] });
    t.checker.updateAll();
    expect(t.of('claude')?.phase).toBe('waiting');
    expect(t.of('grok')?.phase).toBe('running');
    expect(t.of('opencode')?.phase).toBe('running');
    await settle();
    // Claude finishes its turn while the others update: it starts at once.
    t.holds.delete('claude');
    t.checker.workChanged();
    expect(t.of('claude')).toMatchObject({ phase: 'running', after: null });
    await settle();
    expect(t.runs).toHaveLength(3);

    const u = await three();
    u.holds.set('claude', { threads: ['Fix the login'], agents: [] });
    u.checker.updateAll();
    await settle();
    u.checker.cancel('claude');
    expect(u.of('claude')?.phase).toBeNull();
    expect(u.of('grok')?.phase).toBe('running');
    expect(u.of('opencode')?.phase).toBe('running');
  });

  it('the app stops every running update when it stops', async () => {
    const t = await three();
    t.checker.updateAll();
    await settle();
    await t.checker.stop();
    expect(t.runs.map((run) => run.stopped)).toEqual([true, true, true]);
  });
});

describe('a newer major', () => {
  /** Claude's plan, checked with major 2, with a next major published elsewhere. */
  function withMajor(successor: boolean) {
    const warned: { message: string; data?: Record<string, unknown> }[] = [];
    const t = setup({
      plan: (provider) => {
        const launch: Launch | null =
            provider.id === 'codex'
              ? null
              : { file: `C:/tools/${provider.id}.exe`, args: ['update'] },
          base: Plan = {
            install: 'native',
            feed: { kind: 'text', url: `http://127.0.0.1:9/${provider.id}` },
            launch,
            command: launch === null ? null : commandLine(launch),
            folder: launch === null ? null : 'C:/tools',
          };
        if (provider.id !== 'claude') return base;
        return {
          ...base,
          major: {
            checked: 2,
            successor: successor
              ? {
                  feed: { kind: 'text', url: 'http://127.0.0.1:9/claude-next' },
                  command: 'claude upgrade --major',
                  convertsData: true,
                }
              : null,
          },
        };
      },
      log: {
        info: () => undefined,
        warn: (message, data) => {
          warned.push({ message, ...(data === undefined ? {} : { data }) });
        },
      },
    });
    return { ...t, warned };
  }

  it('is told when only the maker’s other feed carries it, and never offered as Update', async () => {
    const t = withMajor(true);
    t.latest.claude = '2.3.2';
    t.latest['claude-next'] = '3.1.0';
    await t.checker.check();
    expect(t.of('claude')).toMatchObject({
      available: false,
      major: { version: '3.1.0', command: 'claude upgrade --major', convertsData: true },
    });
    t.checker.updateAll();
    expect(t.of('claude')?.phase).toBeNull();
    expect(t.reads).toContain('claude-next');
  });

  it('is told when the install’s own feed moved to it, with no Update', async () => {
    const t = withMajor(false);
    t.latest.claude = '3.0.0';
    await t.checker.check();
    expect(t.of('claude')).toMatchObject({
      available: false,
      major: { version: '3.0.0', convertsData: false },
    });
    expect(() => t.checker.updateAll()).not.toThrow();
    expect(t.of('claude')?.phase).toBeNull();
  });

  it('leaves an update inside the checked major offered beside it', async () => {
    const t = withMajor(true);
    t.latest['claude-next'] = '3.1.0';
    await t.checker.check();
    expect(t.of('claude')).toMatchObject({
      available: true,
      latest: '2.4.5',
      major: { version: '3.1.0' },
    });
  });

  it('is not told to someone who already runs that major', async () => {
    const t = withMajor(true);
    t.setInstalled([tool('claude', '3.0.1'), tool('codex', '0.172.0')]);
    t.latest.claude = '3.0.2';
    t.latest['claude-next'] = '3.1.0';
    await t.checker.check();
    expect(t.of('claude')).toMatchObject({ available: true, major: null });
  });

  it('a failure keeps the tool’s own last line, masked, and logs its output masked', async () => {
    const t = withMajor(false);
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    t.runs[0]?.exit(
      1,
      'Checking...\nSigned in as someone@example.org\nError: token=abcdef0123456789',
    );
    await settle();
    expect(t.of('claude')).toMatchObject({
      phase: 'failed',
      failure: { kind: 'exit', code: 1 },
      said: 'Error: token=***',
    });
    const logged = t.warned.find((entry) => entry.message === 'tool update failed');
    expect(logged?.data).toMatchObject({ provider: 'claude', kind: 'exit', code: 1 });
    expect(String(logged?.data?.output)).toContain('Error: token=***');
    expect(String(logged?.data?.output)).not.toContain('someone@example.org');
  });
});

describe('a newer major Complot was checked with', () => {
  /** Claude's plan, checked with major 3, its next major in another npm package of the prefix. */
  function checkedMajor(move: boolean) {
    return setup({
      plan: (provider) => {
        const launch: Launch | null =
          provider.id === 'codex'
            ? null
            : { file: `C:/tools/${provider.id}.exe`, args: ['update'] };
        const base: Plan = {
          install: 'npm',
          feed: { kind: 'text', url: `http://127.0.0.1:9/${provider.id}` },
          launch,
          command: launch === null ? null : commandLine(launch),
          folder: launch === null ? null : 'C:/tools',
        };
        if (provider.id !== 'claude') return base;
        return {
          ...base,
          major: {
            checked: 3,
            successor: {
              feed: { kind: 'text', url: 'http://127.0.0.1:9/claude-next' },
              command: 'claude upgrade --major',
              convertsData: true,
            },
          },
          ...(move ? { move: { prefix: 'C:\\npm', from: 'old-cli', to: '@maker/cli' } } : {}),
        };
      },
    });
  }

  it('is told as checked, offered apart from Update all, and moves with the app’s own steps', async () => {
    const t = checkedMajor(true);
    t.latest.claude = '2.3.2';
    t.latest['claude-next'] = '3.1.0';
    await t.checker.check();
    expect(t.of('claude')).toMatchObject({
      available: false,
      major: { version: '3.1.0', convertsData: true, checked: true, updatable: true },
    });
    t.checker.updateAll();
    expect(t.of('claude')?.phase).toBeNull();
    expect(t.runs).toHaveLength(0);

    t.checker.updateMajor('claude');
    await settle();
    const run = t.runs[0];
    expect(run?.launch.steps).toEqual({
      remove: { file: 'npm.cmd', args: ['uninstall', '-g', '--prefix', 'C:\\npm', 'old-cli'] },
      install: {
        file: 'npm.cmd',
        args: ['install', '-g', '--prefix', 'C:\\npm', '@maker/cli@3.1.0'],
      },
      restore: {
        file: 'npm.cmd',
        args: ['install', '-g', '--prefix', 'C:\\npm', '--prefer-offline', 'old-cli@2.3.2'],
      },
    });
    expect(t.of('claude')?.command).toBe(
      "npm uninstall -g --prefix 'C:\\npm' old-cli; npm install -g --prefix 'C:\\npm' @maker/cli@3.1.0",
    );
    // The tool is made quiet first, and asked again after.
    expect(t.log.slice(0, 2)).toEqual(['quiet claude', 'run npm.cmd']);
    t.bump('claude', '3.1.0');
    run?.exit(0);
    await settle();
    expect(t.log).toContain('wake claude');
    expect(t.of('claude')).toMatchObject({ phase: 'done', updatedTo: '3.1.0', major: null });
  });

  it('is told as checked with no Update when the app knows no steps for the install', async () => {
    const t = checkedMajor(false);
    t.latest.claude = '2.3.2';
    t.latest['claude-next'] = '3.1.0';
    await t.checker.check();
    expect(t.of('claude')?.major).toMatchObject({ checked: true, updatable: false });
    expect(() => t.checker.updateMajor('claude')).toThrow();
    expect(t.runs).toHaveLength(0);
  });
});

describe('a move to a newer major that fails', () => {
  /** A run made of steps: the install failed, and the old version came back or did not. */
  class FailedMove extends FakeRun {
    back: boolean | null = null;
    failedText: string | null = null;
    readonly restored = () => this.back;
    readonly failedOutput = () => this.failedText;
  }

  function moving() {
    const moves: FailedMove[] = [];
    const t = setup({
      plan: (provider) => ({
        install: 'npm',
        feed: { kind: 'text', url: `http://127.0.0.1:9/${provider.id}` },
        launch: { file: `C:/tools/${provider.id}.exe`, args: ['update'] },
        command: null,
        folder: 'C:/tools',
        major: {
          checked: 3,
          successor: {
            feed: { kind: 'text', url: 'http://127.0.0.1:9/claude-next' },
            command: 'claude upgrade --major',
            convertsData: true,
          },
        },
        move: { prefix: 'C:\\npm', from: 'old-cli', to: '@maker/cli' },
      }),
      start: (launch, progress) => {
        const run = new FailedMove(launch, progress);
        moves.push(run);
        return run;
      },
    });
    t.latest.claude = '2.3.2';
    t.latest['claude-next'] = '3.1.0';
    return { ...t, moves };
  }

  it('says the old version is back, with the failed step’s own last line', async () => {
    const t = moving();
    await t.checker.check();
    t.checker.updateMajor('claude');
    await settle();
    const run = t.moves[0];
    if (run === undefined) throw new Error('no run');
    run.back = true;
    run.failedText = 'npm error code ECONNRESET\nnpm error network aborted';
    run.exit(
      1,
      'removed 3 packages\nnpm error code ECONNRESET\nnpm error network aborted\nadded 3 packages',
    );
    await settle();
    expect(t.of('claude')).toMatchObject({
      phase: 'failed',
      failure: { kind: 'network', code: 1 },
      said: 'npm error network aborted',
      putBack: {
        version: '2.3.2',
        done: true,
        command: "npm install -g --prefix 'C:\\npm' --prefer-offline old-cli@2.3.2",
      },
    });
    // Still told, so it can be asked for again.
    expect(t.of('claude')?.major).toMatchObject({ version: '3.1.0', updatable: true });
  });

  it('says when it could not be put back, with the line that does it', async () => {
    const t = moving();
    await t.checker.check();
    t.checker.updateMajor('claude');
    await settle();
    const run = t.moves[0];
    if (run === undefined) throw new Error('no run');
    run.back = false;
    run.exit(1, 'npm error code ECONNRESET');
    await settle();
    expect(t.of('claude')?.putBack).toEqual({
      version: '2.3.2',
      done: false,
      command: "npm install -g --prefix 'C:\\npm' --prefer-offline old-cli@2.3.2",
    });
  });
});

describe('a failed update whose tool takes long to wake', () => {
  it('is told as failed at once, and the tool is read again after', async () => {
    let woken = false;
    let release: () => void = () => undefined;
    const t = setup({
      // Waking the tool (its probe, the providers' refresh) does not settle until released.
      quiet: async () => async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        woken = true;
      },
    });
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    t.runs[0]?.exit(1, 'npm error code E500');
    await settle();
    expect(woken).toBe(false);
    expect(t.of('claude')).toMatchObject({ phase: 'failed', failure: { kind: 'exit', code: 1 } });
    // Asked again meanwhile: it starts once the tool was woken.
    t.checker.update('claude');
    await settle();
    expect(t.runs).toHaveLength(1);
    release();
    await settle();
    expect(woken).toBe(true);
    expect(t.runs).toHaveLength(2);
  });

  it('waits for the tool’s version before saying it is done, as before', async () => {
    let release: () => void = () => undefined;
    const t = setup({
      quiet: async () => async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
    await t.checker.check();
    t.checker.update('claude');
    await settle();
    t.bump('claude', '2.4.5');
    t.runs[0]?.exit(0);
    await settle();
    expect(t.of('claude')?.phase).toBe('running');
    release();
    await settle();
    expect(t.of('claude')).toMatchObject({ phase: 'done', updatedTo: '2.4.5' });
  });
});
