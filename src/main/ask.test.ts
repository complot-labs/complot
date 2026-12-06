import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../node/log';
import { type AskTarget, createWindowAsker, type Question, SHOWN_MS } from './ask';

const QUESTION: Question = {
  title: 'Quit Complot?',
  body: '2 tasks are running and will stop',
  confirm: 'Quit',
  cancel: 'Cancel',
};

function fakeTarget(ready = true) {
  const sent: { id: number; question: Question | null }[] = [];
  let gone: (() => void) | null = null;
  const state = { ready, shows: 0 };
  const target: AskTarget = {
    ready: () => state.ready,
    show: () => {
      state.shows++;
    },
    send: (id, question) => {
      sent.push({ id, question });
    },
    onGone: (listener) => {
      gone = listener;
      return () => {
        gone = null;
      };
    },
  };
  return { target, sent, state, leave: () => gone?.(), listening: () => gone !== null };
}

const log = { warn: () => undefined } as unknown as Logger;

describe('a question asked in the window', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the window, hands the page the question and resolves with its answer', async () => {
    const page = fakeTarget();
    const asker = createWindowAsker({ target: () => page.target, log });
    const answer = asker.ask(QUESTION);
    expect(page.state.shows).toBe(1);
    expect(page.sent).toEqual([{ id: 1, question: QUESTION }]);
    asker.answer({ id: 1, answer: 'shown' });
    // On screen: a person may take as long as they like.
    vi.advanceTimersByTime(SHOWN_MS * 100);
    asker.answer({ id: 1, answer: 'yes' });
    await expect(answer).resolves.toBe(true);
    expect(page.listening()).toBe(false);

    const second = asker.ask(QUESTION);
    asker.answer({ id: 2, answer: 'shown' });
    asker.answer({ id: 2, answer: 'no' });
    await expect(second).resolves.toBe(false);
  });

  it('cannot ask without a page, and says so at once', async () => {
    const none = createWindowAsker({ target: () => undefined, log });
    await expect(none.ask(QUESTION)).resolves.toBeUndefined();
    const page = fakeTarget(false);
    const loading = createWindowAsker({ target: () => page.target, log });
    await expect(loading.ask(QUESTION)).resolves.toBeUndefined();
    expect(page.sent).toEqual([]);
    expect(page.state.shows).toBe(0);
  });

  it('gives up when the page never shows it, and takes the question back', async () => {
    const page = fakeTarget();
    const asker = createWindowAsker({ target: () => page.target, log });
    const answer = asker.ask(QUESTION);
    vi.advanceTimersByTime(SHOWN_MS);
    await expect(answer).resolves.toBeUndefined();
    expect(page.sent.at(-1)).toEqual({ id: 1, question: null });
    // An answer that arrives after all is not an answer to anything.
    asker.answer({ id: 1, answer: 'yes' });
  });

  it('gives up when the page goes away while the question is open', async () => {
    const page = fakeTarget();
    const asker = createWindowAsker({ target: () => page.target, log });
    const answer = asker.ask(QUESTION);
    asker.answer({ id: 1, answer: 'shown' });
    page.state.ready = false;
    page.leave();
    await expect(answer).resolves.toBeUndefined();
    expect(page.sent).toHaveLength(1);
  });

  it('answers the first with no when a second is asked, and ignores what is not an answer', async () => {
    const page = fakeTarget();
    const asker = createWindowAsker({ target: () => page.target, log });
    const first = asker.ask(QUESTION);
    asker.answer({ id: 1, answer: 'shown' });
    const second = asker.ask(QUESTION);
    await expect(first).resolves.toBe(false);
    asker.answer(null);
    asker.answer('yes');
    asker.answer({ id: 1, answer: 'yes' });
    asker.answer({ id: 2, answer: 'maybe' });
    asker.answer({ id: 2, answer: 'shown' });
    asker.answer({ id: 2, answer: 'yes' });
    await expect(second).resolves.toBe(true);
  });
});
