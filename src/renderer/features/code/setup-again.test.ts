import { describe, expect, it } from 'vitest';
import type { Item, PersonRequest } from '../../../shared/sessions';
import { setupAgainOffer } from './setup-again';

const notice = (id: string, code: string): Item => ({
  id,
  seq: 1,
  turnId: null,
  at: 0,
  kind: 'notice',
  notice: { level: 'warn', code, text: 'x', resetsAt: null },
});

const request = (id: string, state: PersonRequest['state']): Item => ({
  id,
  seq: 1,
  turnId: 't',
  at: 0,
  kind: 'request',
  request: {
    id,
    type: 'question',
    title: 'Set up?',
    detail: null,
    questions: [],
    choices: [],
    state,
    answeredWith: null,
  },
});

const none: ReadonlySet<string> = new Set();

describe('the line that offers a setup left for later again', () => {
  it('is the "Not now" line while it is the last word on the setup', () => {
    expect(setupAgainOffer([notice('a', 'sandboxSkipped')], none)).toBe('a');
    // Other notices after it do not change where the setup stands.
    expect(
      setupAgainOffer([notice('a', 'sandboxSkipped'), notice('l', 'limitReached')], none),
    ).toBe('a');
  });

  it('is none once the setup was offered again or set up', () => {
    for (const code of ['sandboxOfferedAgain', 'sandboxReady']) {
      expect(setupAgainOffer([notice('a', 'sandboxSkipped'), notice('b', code)], none)).toBeNull();
    }
  });

  it('is the line of a setup that failed or never answered: what can be done next', () => {
    for (const code of ['sandboxSetupFailed', 'sandboxSetupUnknown']) {
      expect(setupAgainOffer([notice('a', 'sandboxSkipped'), notice('b', code)], none)).toBe('b');
      expect(setupAgainOffer([notice('b', code)], new Set(['b']))).toBeNull();
    }
  });

  it('moves to the newest "Not now" line: a thread offers it once', () => {
    const items = [
      notice('a', 'sandboxSkipped'),
      notice('b', 'sandboxOfferedAgain'),
      notice('c', 'sandboxSkipped'),
    ];
    expect(setupAgainOffer(items, none)).toBe('c');
  });

  it('is none while a question waits on the person, or after the person asked', () => {
    expect(setupAgainOffer([notice('a', 'sandboxSkipped'), request('q', 'pending')], none)).toBe(
      null,
    );
    expect(setupAgainOffer([notice('a', 'sandboxSkipped'), request('q', 'answered')], none)).toBe(
      'a',
    );
    expect(setupAgainOffer([notice('a', 'sandboxSkipped')], new Set(['a']))).toBeNull();
  });

  it('is none in a thread with no setup', () => {
    expect(setupAgainOffer([notice('l', 'limitReached')], none)).toBeNull();
    expect(setupAgainOffer([], none)).toBeNull();
  });
});
