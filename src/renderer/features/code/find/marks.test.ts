import { describe, expect, it } from 'vitest';
import { marksIn } from './marks';

const drawn = (text: string, query: string): string =>
  marksIn(text, query)
    .map((piece) => (piece.hit ? `[${piece.text}]` : piece.text))
    .join('');

describe('what was typed, marked in a title', () => {
  it('marks every word wherever it stands, in any case, and keeps the title whole', () => {
    expect(drawn('Upgrade the test runner to the next major', 'to')).toBe(
      'Upgrade the test runner [to] the next major',
    );
    expect(drawn('Cart Totals are off', 'tot cart')).toBe('[Cart] [Tot]als are off');
    expect(drawn('Rework the checkout', 'check checkout')).toBe('Rework the [checkout]');
  });

  it('takes signs as letters, never as a pattern', () => {
    expect(drawn('What is a.b (now)?', 'a.b (now)')).toBe('What is [a.b] [(now)]?');
    expect(drawn('axb', 'a.b')).toBe('axb');
  });

  it('marks nothing when nothing was typed, or the words are elsewhere', () => {
    expect(marksIn('Retry policy', '  ')).toEqual([{ text: 'Retry policy', hit: false }]);
    expect(marksIn('Retry policy', 'login')).toEqual([{ text: 'Retry policy', hit: false }]);
  });
});
