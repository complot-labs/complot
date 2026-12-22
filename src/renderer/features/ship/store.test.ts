import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcError } from '../../../shared/rpc/errors';

/*
 * What the header shows of a folder when git is slow to answer: what was known stays, and the
 * read is made again by itself while the folder is on screen.
 */

const state = {
  /** How each call answers now; a method not here never does. */
  answers: new Map<string, () => Promise<unknown>>(),
  calls: [] as string[],
};

vi.mock('../../lib/host', () => ({
  host: {
    call: (method: string) => {
      state.calls.push(method);
      return state.answers.get(method)?.() ?? new Promise(() => undefined);
    },
    on: () => () => undefined,
    onStatus: () => () => undefined,
    status: 'connected',
  },
}));
vi.mock('../code/state', () => ({
  codeData: {
    get: () => ({ threads: new Map(), workspaces: new Map() }),
    subscribe: () => () => undefined,
  },
}));
vi.mock('../code/workbench', () => ({ activeThread: { get: () => null } }));
vi.mock('../shell/visible', () => ({ useSectionVisible: () => true }));

const { AGAIN_MS, folderState, refresh, runShip, watchFolder } = await import('./store');

const late = (): Promise<never> =>
  Promise.reject(new RpcError('timeout', 'This is taking too long. Try again.'));
const status = (added: number) => () =>
  Promise.resolve({ updatedAt: added, totals: { files: 1, added, removed: 0 } });
const plan = (action: string) => () => Promise.resolve({ action, facts: { root: null } });
const answer = (reads: { status: () => Promise<unknown>; plan: () => Promise<unknown> }): void => {
  state.answers.set('git.status', reads.status);
  state.answers.set('git.nextStep', reads.plan);
};
const asked = (method: string): number => state.calls.filter((call) => call === method).length;

let folders = 0;
let folder = '';
let unwatch: () => void = () => undefined;

describe('a folder git is slow to answer about', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.answers.clear();
    state.answers.set('git.watch', () => Promise.resolve());
    state.calls.length = 0;
    folder = `C:/work/slow-${++folders}`;
    unwatch = watchFolder(folder);
  });
  afterEach(() => {
    unwatch();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('keeps the counts and the button it had, and says nothing against the folder', async () => {
    answer({ status: status(53), plan: plan('open') });
    await refresh(folder);
    answer({ status: late, plan: late });
    await refresh(folder);
    expect(folderState(folder)).toMatchObject({
      status: { totals: { added: 53 } },
      plan: { action: 'open' },
      planError: null,
    });
  });

  it('asks again by itself and shows the answer when it comes', async () => {
    answer({ status: late, plan: late });
    await refresh(folder);
    expect(folderState(folder)).toMatchObject({ status: null, plan: null, planError: null });
    answer({ status: status(7), plan: plan('commit') });
    await vi.advanceTimersByTimeAsync((AGAIN_MS[0] ?? 0) - 1);
    expect(asked('git.nextStep')).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(folderState(folder)).toMatchObject({
      status: { totals: { added: 7 } },
      plan: { action: 'commit' },
    });
    // An answer came: nothing more is asked.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked('git.nextStep')).toBe(2);
  });

  it('waits longer each time, and never gives up while the folder is on screen', async () => {
    answer({ status: late, plan: late });
    await refresh(folder);
    let reads = 1;
    for (const pause of [...AGAIN_MS, AGAIN_MS.at(-1) ?? 0]) {
      await vi.advanceTimersByTimeAsync(pause - 1);
      expect(asked('git.nextStep')).toBe(reads);
      await vi.advanceTimersByTimeAsync(1);
      expect(asked('git.nextStep')).toBe(++reads);
    }
  });

  it('asks only for what is missing: the next step alone when the status came', async () => {
    answer({ status: status(3), plan: late });
    await refresh(folder);
    expect(folderState(folder)).toMatchObject({ status: { totals: { added: 3 } }, plan: null });
    answer({ status: status(3), plan: plan('push') });
    await vi.advanceTimersByTimeAsync(AGAIN_MS[0] ?? 0);
    expect(folderState(folder).plan).toMatchObject({ action: 'push' });
    expect(asked('git.status')).toBe(1);
  });

  it('stops asking about a folder that left the screen', async () => {
    answer({ status: late, plan: late });
    await refresh(folder);
    unwatch();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked('git.nextStep')).toBe(1);
  });

  it('believes a real failure: a folder that is gone shows nothing, and is not asked again', async () => {
    answer({ status: status(53), plan: plan('open') });
    await refresh(folder);
    const gone = (): Promise<never> =>
      Promise.reject(new RpcError('git.invalid_folder', 'No such folder'));
    answer({ status: gone, plan: gone });
    await refresh(folder);
    expect(folderState(folder)).toMatchObject({
      status: null,
      plan: null,
      planError: 'git.invalid_folder',
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked('git.nextStep')).toBe(2);
  });
});

describe('a commit and push', () => {
  const facts = { root: null, branch: 'work', pullRequest: null };
  const next = { action: 'nothing', facts, folder: 'C:/work/sent' };
  const step = { action: 'commitPush', newBranch: false, facts } as unknown as Parameters<
    typeof runShip
  >[1];

  it('counts its thread again when it ends, on screen or not, and also when it failed', async () => {
    state.answers.clear();
    state.answers.set('git.nextStep', () => Promise.resolve(next));
    for (const ship of [
      () => Promise.resolve({ operationId: 'x', ok: true, error: null, next }),
      () => Promise.reject(new RpcError('git.failed', 'No')),
    ]) {
      state.calls.length = 0;
      state.answers.set('git.ship', ship);
      await runShip('C:/work/sent', step, { threadId: 't1' });
      expect(asked('code.recountChanges')).toBe(1);
      expect(state.calls.indexOf('code.recountChanges')).toBeGreaterThan(
        state.calls.indexOf('git.ship'),
      );
    }
  });
});
