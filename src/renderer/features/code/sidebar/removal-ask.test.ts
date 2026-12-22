import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agreeToRemoval,
  askRemoval,
  close,
  EARLY_WAIT_MS,
  type Lost,
  pending,
  type RemovalAsk,
} from './removal-ask';

const ask = (check: Promise<Lost> | null): RemovalAsk => ({
  title: 'Delete?',
  body: () => 'Its worktree goes',
  worktrees: 1,
  check,
  lost: () => '',
  checking: 'Checking',
  confirmLabel: 'Delete',
});

/** A disk that answers when it is told to. */
function disk(): { readonly check: Promise<Lost>; answer(read: Lost): Promise<void> } {
  let settle: (read: Lost) => void = () => undefined;
  const check = new Promise<Lost>((resolve) => {
    settle = resolve;
  });
  return {
    check,
    async answer(read) {
      settle(read);
      await check;
      await Promise.resolve();
    },
  };
}

/** The answer as it stands now, without waiting for it. */
async function answerOf(asked: Promise<boolean>): Promise<boolean | 'asking'> {
  return Promise.race([asked, Promise.resolve().then(() => 'asking' as const)]);
}

describe('a yes before the disk answered', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    pending.set(null);
  });

  it('is taken at once when nothing can be lost', async () => {
    const asked = askRemoval(ask(null));
    agreeToRemoval();
    expect(await asked).toBe(true);
  });

  it('goes ahead by itself when the disk says there is nothing uncommitted', async () => {
    const { check, answer } = disk();
    const asked = askRemoval(ask(check));
    agreeToRemoval();
    expect(await answerOf(asked)).toBe('asking');
    await answer({ worktrees: 1, files: 0, unknown: 0 });
    expect(await asked).toBe(true);
    expect(pending.get()?.open).toBe(false);
  });

  it('never deletes uncommitted files that were not named: the question stays and asks again', async () => {
    const { check, answer } = disk();
    const asked = askRemoval(ask(check));
    agreeToRemoval();
    await answer({ worktrees: 1, files: 3, unknown: 0 });
    expect(await answerOf(asked)).toBe('asking');
    expect(pending.get()).toMatchObject({ open: true, early: false, read: { files: 3 } });
    agreeToRemoval();
    expect(await asked).toBe(true);
  });

  it('says it does not know when the disk takes too long, and a second yes is to that', async () => {
    const { check, answer } = disk();
    const asked = askRemoval(ask(check));
    agreeToRemoval();
    vi.advanceTimersByTime(EARLY_WAIT_MS);
    expect(await answerOf(asked)).toBe('asking');
    expect(pending.get()).toMatchObject({ early: false, read: { files: 0, unknown: 1 } });
    // The disk answers after all: the line says what it holds, and still nothing goes by itself.
    await answer({ worktrees: 1, files: 0, unknown: 0 });
    expect(await answerOf(asked)).toBe('asking');
    agreeToRemoval();
    expect(await asked).toBe(true);
  });

  it('is taken back by Cancel while the disk is read', async () => {
    const { check, answer } = disk();
    const asked = askRemoval(ask(check));
    agreeToRemoval();
    const now = pending.get();
    if (now !== null) close(now.resolve, false);
    await answer({ worktrees: 1, files: 0, unknown: 0 });
    expect(await asked).toBe(false);
  });
});
