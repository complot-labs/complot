import { describe, expect, it } from 'vitest';
import type { PersonRequest, RequestChoice } from '../../../shared/sessions';
import { askedOf, settledLine } from './request-line';
import { threadStrings } from './strings';

const en = threadStrings.en;
const es = threadStrings.es;

function settled(choices: readonly RequestChoice[], answeredWith: string): PersonRequest {
  return {
    id: 'r',
    type: 'approval',
    title: 'Run git status?',
    detail: null,
    questions: [],
    choices,
    state: 'answered',
    answeredWith,
  };
}

const app: readonly RequestChoice[] = [
  { id: 'allow', label: 'Allow', role: 'allow' },
  { id: 'session', label: 'Allow for this session', role: 'allowAlways' },
  { id: 'always', label: 'Always allow npm test', role: 'allowAlways' },
  { id: 'mode', label: 'Allow and switch to Accept edits', role: 'other' },
  { id: 'deny', label: 'Deny', role: 'deny' },
  { id: 'stop', label: 'Deny and stop', role: 'other', dismisses: true },
];

describe('a settled request', () => {
  it('says what the person wrote with a decline', () => {
    const denied = { ...settled(app, 'deny'), note: 'Use the other shop' };
    expect(settledLine(denied, en)).toEqual({
      verdict: 'Denied',
      outcome: 'denied',
      answer: 'Use the other shop',
    });
    // An allow never carries one.
    expect(settledLine({ ...settled(app, 'allow'), note: 'x' }, en).answer).toBeNull();
  });

  it('starts with a verb in the past tense, whatever was chosen', () => {
    const line = (id: string) => settledLine(settled(app, id), en);
    expect(line('allow')).toEqual({ verdict: 'Allowed', outcome: 'allowed', answer: null });
    expect(line('session').verdict).toBe('Allowed for this session');
    expect(line('always').verdict).toBe('Always allowed npm test');
    expect(line('mode').verdict).toBe('Allowed and switched to Accept edits');
    expect(line('deny')).toEqual({ verdict: 'Denied', outcome: 'denied', answer: null });
    expect(line('stop').verdict).toBe('Denied and stopped');
    for (const choice of app) {
      // No line repeats the button it came from.
      expect(line(choice.id).verdict).not.toBe(choice.label);
      expect(line(choice.id).answer).toBeNull();
    }
  });

  it('counts the way out of a list without a deny as a denial', () => {
    expect(settledLine(settled(app, 'stop'), en).outcome).toBe('denied');
    expect(settledLine(settled(app, 'mode'), en).outcome).toBe('answered');
    expect(settledLine(settled(app, 'session'), en).outcome).toBe('allowed');
  });

  it('says a Spanish choice in Spanish', () => {
    const choices: readonly RequestChoice[] = [
      { id: 'session', label: 'Permitir en esta sesión', role: 'allowAlways' },
      { id: 'always', label: 'Permitir siempre npm test', role: 'allowAlways' },
      { id: 'stop', label: 'Denegar y detener', role: 'other', dismisses: true },
      { id: 'start', label: 'Empezar', role: 'allow' },
      { id: 'keep', label: 'Seguir planificando', role: 'deny' },
    ];
    const line = (id: string) => settledLine(settled(choices, id), es).verdict;
    expect(line('session')).toBe('Permitido en esta sesión');
    expect(line('always')).toBe('Permitido siempre npm test');
    expect(line('stop')).toBe('Denegado y detenido');
    expect(line('start')).toBe('Empezado');
    expect(line('keep')).toBe('Se siguió planificando');
  });

  it("keeps a tool's own sentence after the app's verb, never reworded", () => {
    const own: readonly RequestChoice[] = [
      { id: 'once', label: 'Yes, this time', role: 'allow' },
      { id: 'always', label: "Yes, and don't ask again for edits", role: 'allowAlways' },
      { id: 'no', label: 'No, and tell it what to do differently', role: 'deny' },
      { id: 'other', label: 'Open the file first', role: 'other' },
    ];
    const line = (id: string) => settledLine(settled(own, id), en);
    expect(line('once')).toEqual({ verdict: 'Allowed', outcome: 'allowed', answer: null });
    expect(line('always')).toEqual({
      verdict: 'Allowed',
      outcome: 'allowed',
      answer: "Yes, and don't ask again for edits",
    });
    expect(line('no')).toEqual({ verdict: 'Denied', outcome: 'denied', answer: null });
    expect(line('other')).toEqual({
      verdict: 'Answered',
      outcome: 'answered',
      answer: 'Open the file first',
    });
    expect(settledLine(settled(own, 'always'), es).verdict).toBe('Permitido');
  });

  it('says a cancelled request and an answered question', () => {
    expect(settledLine({ ...settled(app, 'allow'), state: 'cancelled' }, en)).toEqual({
      verdict: 'Cancelled',
      outcome: 'cancelled',
      answer: null,
    });
    const question: PersonRequest = {
      ...settled([], 'Blue'),
      type: 'question',
      questions: [
        { id: 'color', prompt: 'Which color?', options: [], multiple: false, allowText: true },
      ],
    };
    expect(settledLine(question, en)).toEqual({
      verdict: 'Answered',
      outcome: 'answered',
      answer: 'Blue',
    });
    const secret: PersonRequest = {
      ...question,
      questions: [
        {
          ...question.questions[0],
          id: 'token',
          prompt: 'Token',
          options: [],
          multiple: false,
          allowText: true,
          secret: true,
        },
      ],
    };
    expect(settledLine(secret, en).answer).toBeNull();
  });
});

describe('what a settled question was', () => {
  const asked = (questions: object[], more: object = {}): PersonRequest =>
    ({
      id: 'q',
      type: 'question',
      title: 'A question',
      detail: null,
      questions,
      choices: [],
      state: 'answered',
      answeredWith: 'Blue',
      ...more,
    }) as unknown as PersonRequest;
  const one = { id: 'color', prompt: ' Which color? ', options: [], multiple: false };

  it('is the question itself, never the name the tool gave the request', () => {
    expect(askedOf(asked([one]))).toBe('Which color?');
  });

  it('keeps the name of a secret, of several questions and of anything that is not a question', () => {
    expect(askedOf(asked([{ ...one, secret: true }]))).toBeNull();
    expect(askedOf(asked([one, { ...one, id: 'size' }]))).toBeNull();
    expect(askedOf(asked([{ ...one, prompt: ' ' }]))).toBeNull();
    expect(askedOf(asked([one], { type: 'approval' }))).toBeNull();
  });
});
