import { describe, expect, it } from 'vitest';
import type { PersonRequest } from '../../../shared/sessions';
import {
  EMPTY_DRAFT,
  type KeyPlace,
  keyAction,
  mayTakeFocus,
  primaryChoice,
  togglePick,
} from './request-keys';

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

const key = (
  request: PersonRequest,
  name: string,
  place: KeyPlace = 'card',
  typingElsewhere = false,
  draft = EMPTY_DRAFT,
) =>
  keyAction(request, name, {
    place,
    typingElsewhere,
    focusedQuestion: null,
    draft,
    modified: false,
  });

/** The ask of the live run: the model's own answers as options, and room for words. */
const asked: PersonRequest = {
  id: 'q',
  type: 'question',
  title: 'Leo asks whether invoice 2041 is paid. What should the reply say?',
  detail: null,
  questions: [
    {
      id: 'answer',
      prompt: 'Leo asks whether invoice 2041 is paid. What should the reply say?',
      options: [
        { id: 'o0', label: 'Yes, it’s paid', hint: null },
        { id: 'o1', label: 'No, not yet', hint: null },
        { id: 'o2', label: 'I’ll check and confirm later', hint: null },
      ],
      multiple: false,
      allowText: true,
    },
  ],
  choices: [],
  state: 'pending',
  answeredWith: null,
};
const picked = togglePick(EMPTY_DRAFT, asked.questions[0] as never, 'o1');

describe('a question and the keys pressed off its card', () => {
  it('takes no digit, no Enter and no Esc pressed anywhere but on its card', () => {
    expect(key(asked, '2', 'outside')).toEqual({ type: 'none' });
    expect(key(asked, 'Enter', 'outside', false, picked)).toEqual({ type: 'none' });
    expect(key(asked, 'Escape', 'outside')).toEqual({ type: 'none' });
  });

  it('takes no key while the person types in a field off the card, on any card', () => {
    expect(key(asked, '2', 'outside', true)).toEqual({ type: 'none' });
    expect(key(card(false), 'Enter', 'outside', true)).toEqual({ type: 'none' });
    expect(key(card(false), 'Escape', 'outside', true)).toEqual({ type: 'none' });
  });

  it('still answers from its own card, on purpose', () => {
    expect(key(asked, '2')).toEqual({ type: 'pick', questionId: 'answer', optionId: 'o1' });
    expect(key(asked, 'Enter', 'card', false, picked)).toEqual({ type: 'submit' });
    expect(key(asked, 'Enter', 'cardText', false, picked)).toEqual({ type: 'submit' });
  });

  it('never picks one of its answers with Esc: the question stays open', () => {
    expect(key(asked, 'Escape')).toEqual({ type: 'none' });
    // A question whose answers are the choices, a "No" among them: Esc is not that "No".
    const yesNo: PersonRequest = {
      ...asked,
      questions: [],
      choices: [
        { id: 'yes', label: 'Yes', role: 'allow' },
        { id: 'no', label: 'No', role: 'deny' },
      ],
    };
    expect(key(yesNo, 'Escape')).toEqual({ type: 'none' });
    // The tool's own way out, when it marks one that is not an answer, is still Esc's.
    const later: PersonRequest = {
      ...yesNo,
      choices: [...yesNo.choices, { id: 'later', label: 'Later', role: 'other', dismisses: true }],
    };
    expect(key(later, 'Escape')).toEqual({ type: 'choose', choiceId: 'later' });
  });

  it('never takes the focus from where the person types', () => {
    expect(mayTakeFocus({ typingInField: true, typedRecently: false })).toBe(false);
    expect(mayTakeFocus({ typingInField: false, typedRecently: true })).toBe(false);
    expect(mayTakeFocus({ typingInField: false, typedRecently: false })).toBe(true);
  });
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
