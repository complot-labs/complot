import { describe, expect, it } from 'vitest';
import {
  BATCH,
  BUSY_LIMIT_MS,
  BUSY_MS,
  baseKey,
  FolderChecks,
  RECHECK_MS,
  SETTLE_MS,
} from './check';

const BASE = 'C:\\work\\app';

/** A host that knows a few folders, a clock moved by hand, and a switch for "an answer is arriving". */
function world(folders: readonly string[] = ['src', 'docs/', 'src/renderer']) {
  const state = {
    now: 0,
    busy: false,
    /** Every call: the base and the paths asked together. */
    calls: [] as { base: string; paths: string[] }[],
    folders: new Set(folders),
    fail: false,
    timers: [] as { at: number; run: () => void }[],
    /** Another way to say "an answer is arriving", in place of the switch. */
    sign: null as (() => boolean) | null,
  };
  const checks = new FolderChecks({
    ask: async (base, paths) => {
      state.calls.push({ base, paths: [...paths] });
      if (state.fail) throw new Error('the host is away');
      return paths.map((path) => (state.folders.has(path) ? `${base}\\${path}` : null));
    },
    busy: () => (state.sign === null ? state.busy : state.sign()),
    now: () => state.now,
    setTimer: (run, ms) => {
      state.timers.push({ at: state.now + ms, run });
      return state.timers.length;
    },
  });
  /** Moves the clock, running what falls due, then lets the answers arrive. */
  const pass = async (ms: number): Promise<void> => {
    const until = state.now + ms;
    for (;;) {
      state.timers.sort((a, b) => a.at - b.at);
      const next = state.timers[0];
      if (next === undefined || next.at > until) break;
      state.timers.shift();
      state.now = next.at;
      next.run();
      await Promise.resolve();
      await Promise.resolve();
    }
    state.now = until;
    await Promise.resolve();
    await Promise.resolve();
  };
  return { state, checks, pass };
}

describe('asking which candidates are folders', () => {
  it('asks the candidates of one moment together, once the text is still', async () => {
    const { state, checks, pass } = world();
    checks.want(BASE, 'src');
    checks.want(BASE, 'docs/');
    checks.want(BASE, 'and/or');
    checks.want(BASE, 'src');
    expect(state.calls).toEqual([]);
    expect(checks.known(BASE, 'src')).toBeUndefined();

    await pass(SETTLE_MS);
    expect(state.calls).toEqual([{ base: BASE, paths: ['src', 'docs/', 'and/or'] }]);
    expect(checks.known(BASE, 'src')).toBe('C:\\work\\app\\src');
    expect(checks.known(BASE, 'docs/')).toBe('C:\\work\\app\\docs/');
    expect(checks.known(BASE, 'and/or')).toBe(false);
    expect(checks.pending).toBe(false);
  });

  it('asks nothing while an answer is arriving, then everything in one call', async () => {
    const { state, checks, pass } = world();
    state.busy = true;
    checks.want(BASE, 'src');
    await pass(SETTLE_MS + 4 * BUSY_MS);
    checks.want(BASE, 'docs/');
    await pass(10 * BUSY_MS);
    expect(state.calls).toEqual([]);
    expect(checks.pending).toBe(true);

    state.busy = false;
    checks.want(BASE, 'src/renderer');
    await pass(BUSY_MS);
    expect(state.calls).toEqual([{ base: BASE, paths: ['src', 'docs/', 'src/renderer'] }]);
  });

  it('does not wait for ever on a sign that never ends', async () => {
    const { state, checks, pass } = world();
    state.busy = true;
    checks.want(BASE, 'src');
    await pass(BUSY_LIMIT_MS - BUSY_MS);
    expect(state.calls).toEqual([]);
    await pass(2 * BUSY_MS + SETTLE_MS);
    expect(state.calls).toHaveLength(1);
  });

  it('forgets what was being written before a wait starts', async () => {
    const { state, checks, pass } = world();
    // The window's sign is read and cleared: an answer that ended a moment ago left it set.
    let wrote = true;
    state.sign = () => {
      const seen = wrote;
      wrote = false;
      return seen;
    };
    checks.want(BASE, 'src');
    await pass(SETTLE_MS);
    expect(state.calls).toEqual([{ base: BASE, paths: ['src'] }]);
  });

  it('keeps what it learned: nothing is asked twice', async () => {
    const { state, checks, pass } = world();
    checks.want(BASE, 'src');
    await pass(SETTLE_MS);
    checks.want(BASE, 'src');
    checks.want('c:/work/app/', 'src');
    await pass(10 * SETTLE_MS);
    expect(state.calls).toHaveLength(1);
    expect(checks.known('c:/work/app/', 'src')).toBe('C:\\work\\app\\src');
  });

  it('asks again about a "no" once it is old, never about a "yes"', async () => {
    const { state, checks, pass } = world();
    checks.want(BASE, 'scripts/tools');
    checks.want(BASE, 'src');
    await pass(SETTLE_MS);
    expect(checks.known(BASE, 'scripts/tools')).toBe(false);

    // Back on screen at once: the answer is fresh.
    checks.want(BASE, 'scripts/tools');
    await pass(SETTLE_MS);
    expect(state.calls).toHaveLength(1);

    // The folder was made since; the candidate comes back on screen later.
    state.folders.add('scripts/tools');
    await pass(RECHECK_MS);
    checks.want(BASE, 'scripts/tools');
    checks.want(BASE, 'src');
    await pass(SETTLE_MS);
    expect(state.calls[1]).toEqual({ base: BASE, paths: ['scripts/tools'] });
    expect(checks.known(BASE, 'scripts/tools')).toBe('C:\\work\\app\\scripts/tools');
  });

  it('tells who is listening when an answer changes, and only them', async () => {
    const { checks, pass } = world();
    const heard: string[] = [];
    const offSrc = checks.subscribe(BASE, 'src', () => heard.push('src'));
    checks.subscribe(BASE, 'and/or', () => heard.push('and/or'));
    checks.subscribe(BASE, 'docs/', () => heard.push('docs/'));
    checks.want(BASE, 'src');
    checks.want(BASE, 'and/or');
    await pass(SETTLE_MS);
    // Unknown became a folder, unknown became a "no"; nobody asked about docs/.
    expect(heard).toEqual(['src', 'and/or']);

    // A press found the folder gone.
    checks.set(BASE, 'src', false);
    expect(heard).toEqual(['src', 'and/or', 'src']);
    expect(checks.known(BASE, 'src')).toBe(false);
    offSrc();
    checks.set(BASE, 'src', 'C:\\work\\app\\src');
    expect(heard).toHaveLength(3);
  });

  it('keeps each folder’s answers apart', async () => {
    const { state, checks, pass } = world();
    checks.want(BASE, 'src');
    checks.want('D:\\other', 'src');
    await pass(SETTLE_MS);
    expect(state.calls).toEqual([
      { base: BASE, paths: ['src'] },
      { base: 'D:\\other', paths: ['src'] },
    ]);
    expect(checks.known('D:\\other', 'src')).toBe('D:\\other\\src');
    expect(checks.known('D:\\third', 'src')).toBeUndefined();
  });

  it('splits more candidates than one call takes', async () => {
    const { state, checks, pass } = world();
    for (let index = 0; index < BATCH + 5; index++) checks.want(BASE, `lib/part${index}`);
    await pass(SETTLE_MS);
    expect(state.calls.map((call) => call.paths.length)).toEqual([BATCH, 5]);
  });

  it('learns nothing from a host that could not answer, and asks again later', async () => {
    const { state, checks, pass } = world();
    state.fail = true;
    checks.want(BASE, 'src');
    await pass(SETTLE_MS);
    expect(checks.known(BASE, 'src')).toBeUndefined();
    expect(checks.pending).toBe(false);

    state.fail = false;
    checks.want(BASE, 'src');
    await pass(SETTLE_MS);
    expect(checks.known(BASE, 'src')).toBe('C:\\work\\app\\src');
  });
});

describe('one folder, however it is written', () => {
  it('has one key', () => {
    expect(baseKey('C:\\Work\\App\\')).toBe(baseKey('c:/work/app'));
    expect(baseKey('C:\\work\\app')).not.toBe(baseKey('C:\\work\\app2'));
  });
});
