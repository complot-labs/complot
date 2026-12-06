import { describe, expect, it, vi } from 'vitest';
import { actionsVersion, buildActions, type ThreadActions } from './context';

/**
 * The object the timeline hands its rows. Recorded in the real app: a turn's
 * footer was drawn while the thread still read "running" (its last item came
 * in a frame before the thread's new state), so `canFork` said no; the state
 * then changed, the object kept its identity, the memoized row was never drawn
 * again, and "Fork from here" never appeared for a turn with no file changes.
 */
describe('the actions a timeline hands its rows', () => {
  it('keeps one identity while only callbacks are re-created', () => {
    const first: ThreadActions = { onRetry: () => undefined, onFork: () => undefined };
    const second: ThreadActions = { onRetry: () => undefined, onFork: () => undefined };
    expect(actionsVersion(first)).toEqual(actionsVersion(second));
  });

  it('takes a new identity when the answer to "can this turn be forked" may change', () => {
    const onFork = (): void => undefined;
    const running: ThreadActions = { onFork, canFork: () => false };
    const idle: ThreadActions = { onFork, canFork: () => true };
    expect(actionsVersion(running)).not.toEqual(actionsVersion(idle));
  });

  it('calls the latest callback, and answers with the predicate it was built with', () => {
    const before = vi.fn();
    const after = vi.fn();
    const busy = (): boolean => false;
    const latest: { current: ThreadActions } = { current: { onRetry: before, canFork: busy } };
    const [present] = actionsVersion(latest.current);
    const actions = buildActions(present, latest);
    latest.current = { onRetry: after, canFork: busy };
    actions.onRetry?.('turn-1');
    expect(before).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledWith('turn-1');
    expect(actions.canFork).toBe(busy);
  });

  it('a row drawn from the newer object offers the fork the older one did not', () => {
    const onFork = (): void => undefined;
    const drawn = (actions: ThreadActions, turnId: string) =>
      actions.canFork?.(turnId) === false ? undefined : actions.onFork;
    const whileRunning = { current: { onFork, canFork: (id: string) => id === 't2' && false } };
    const once = buildActions(actionsVersion(whileRunning.current)[0], whileRunning);
    expect(drawn(once, 't2')).toBeUndefined();
    const ended = { current: { onFork, canFork: (id: string) => id === 't2' } };
    expect(actionsVersion(ended.current)).not.toEqual(actionsVersion(whileRunning.current));
    const again = buildActions(actionsVersion(ended.current)[0], ended);
    expect(drawn(again, 't2')).toBeDefined();
  });
});
