import { describe, expect, it } from 'vitest';
import type { PersonRequest, RequestChoice } from '../../shared/sessions';
import { pick } from '../road/most';
import { whenSeen } from '../road/when';
import { pocketStrings } from '../strings';
import { answersAtOnce, pairOf } from './answers';
import { fitted } from './fit';
import { pinched, WHOLE } from './pinch';

const choice = (label: string, role: RequestChoice['role']): RequestChoice => ({
  id: label,
  label,
  role,
});

describe('two choices side by side', () => {
  it('have the way out first and the main one last, whatever the tool’s order', () => {
    const yes = choice('Yes', 'allow');
    const no = choice('No', 'deny');
    expect(pairOf([yes, no])).toEqual([no, yes]);
    expect(pairOf([no, yes])).toEqual([no, yes]);
  });

  it('are one under the other when there are more, or the words are long', () => {
    const yes = choice('Yes', 'allow');
    expect(pairOf([yes, choice('Always', 'allowAlways'), choice('No', 'deny')])).toBeNull();
    expect(pairOf([yes, choice('No, and tell Claude what to do', 'deny')])).toBeNull();
  });
});

describe('a question', () => {
  const asks = (multiple: boolean, options: number): PersonRequest => ({
    id: 'r',
    type: 'question',
    title: 'Which?',
    detail: null,
    questions: [
      {
        id: 'q',
        prompt: 'Which?',
        options: Array.from({ length: options }, (_, index) => ({
          id: String(index),
          label: String(index),
          hint: null,
        })),
        multiple,
        allowText: true,
      },
    ],
    choices: [],
    state: 'pending',
    answeredWith: null,
  });
  it('is answered by one press only where one option is the answer', () => {
    expect(answersAtOnce(asks(false, 2))).toBe(true);
    expect(answersAtOnce(asks(true, 2))).toBe(false);
    expect(answersAtOnce(asks(false, 0))).toBe(false);
  });
});

describe('a picture', () => {
  it('is made smaller by its longest side, and never larger', () => {
    expect(fitted(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(fitted(3024, 4032)).toEqual({ width: 1536, height: 2048 });
    expect(fitted(800, 600)).toBeNull();
  });

  it('keeps what is between two fingers between them', () => {
    const start = { x: 100, y: 0 };
    const now = pinched(WHOLE, start, start, 2);
    expect(now).toEqual({ scale: 2, x: -100, y: 0 });
    // The point that was under them (100 from the middle) is still there.
    expect(now.x + 100 * now.scale).toBe(100);
    expect(pinched(WHOLE, start, start, 0.2).scale).toBe(1);
    expect(pinched(WHOLE, start, start, 50).scale).toBe(6);
  });
});

describe('what is followed', () => {
  it('is the screen first, then what asks, each once, and no more than may be', () => {
    const open = [
      { kind: 'thread', id: 'works', rank: 2 },
      { kind: 'thread', id: 'asks', rank: 1 },
      { kind: 'terminal', id: 'shell', rank: 0 },
      { kind: 'thread', id: 'works', rank: 0 },
    ] as const;
    expect(pick(open, 'thread', 4)).toEqual(['works', 'asks']);
    expect(pick(open, 'thread', 1)).toEqual(['works']);
    expect(pick(open, 'terminal', 4)).toEqual(['shell']);
  });
});

describe('when the computer was last here', () => {
  const now = new Date(2026, 11, 22, 18, 0).getTime();
  const at = (day: number, hour: number): number => new Date(2026, 11, day, hour, 5).getTime();
  it('is said by the day and the clock', () => {
    const s = pocketStrings.en;
    expect(whenSeen(at(22, 14), now, 'en', s)).toBe('today at 2:05 pm');
    expect(whenSeen(at(21, 9), now, 'en', s)).toBe('yesterday at 9:05 am');
    expect(whenSeen(at(18, 9), now, 'en', s)).toBe('Friday at 9:05 am');
    expect(whenSeen(at(3, 9), now, 'en', s)).toBe('December 3 at 9:05 am');
  });
  it('is said in Spanish with its article', () => {
    const s = pocketStrings.es;
    expect(whenSeen(at(22, 14), now, 'es', s)).toBe('hoy a las 14:05');
    expect(whenSeen(at(22, 13), now, 'es', s)).toBe('hoy a las 13:05');
    expect(whenSeen(at(18, 1), now, 'es', s)).toBe('el viernes a la 1:05');
  });
});
