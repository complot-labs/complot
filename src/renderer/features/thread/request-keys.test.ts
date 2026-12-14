import { describe, expect, it } from 'vitest';
import type { PersonRequest } from '../../../shared/sessions';
import { EMPTY_DRAFT, keyAction, primaryChoice } from './request-keys';

const card = (money: boolean): PersonRequest => ({
  id: 'r',
  type: 'approval',
  title: 'Pay $48.20 to Northwind Outfitters?',
  detail: null,
  questions: [],
  choices: [
    { id: 'allow', label: 'Allow', role: 'allow' },
    { id: 'deny', label: 'Deny', role: 'deny', dismisses: true },
  ],
  state: 'pending',
  answeredWith: null,
  ...(money ? { money: true } : {}),
});

const key = (request: PersonRequest, name: string) =>
  keyAction(request, name, {
    inText: false,
    focusedQuestion: null,
    draft: EMPTY_DRAFT,
    modified: false,
  });

describe('a card that moves money', () => {
  it('has no choice Enter takes: paying needs a deliberate press', () => {
    expect(primaryChoice(card(true))).toBeNull();
    expect(key(card(true), 'Enter')).toEqual({ type: 'none' });
  });

  it('still lets Esc say no', () => {
    expect(key(card(true), 'Escape')).toEqual({ type: 'choose', choiceId: 'deny' });
  });

  it('leaves every other approval as it was: Enter allows', () => {
    expect(primaryChoice(card(false))?.id).toBe('allow');
    expect(key(card(false), 'Enter')).toEqual({ type: 'choose', choiceId: 'allow' });
  });
});
