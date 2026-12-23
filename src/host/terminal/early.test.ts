import { expect, it } from 'vitest';
import { holdKeys, MAX_EARLY, writesNothing } from './early';

it('what is typed early is one line with no Enter in it', () => {
  const typed = (...keys: string[]): string => keys.reduce(holdKeys, '');
  expect(typed('f', 'i', 'x', '\r')).toBe('fix');
  expect(typed('fiz', '\u007f', 'x ñ', '\u001b[D', '\u001b')).toBe('fix ñ');
  expect(typed('😀', '\u007f')).toBe('');
  expect(typed('\u001b[200~two\r\nlines\u001b[201~')).toBe('two  lines');
  expect(typed('a\u0001b')).toBe('ab');
  expect(typed('x'.repeat(MAX_EARLY + 50))).toHaveLength(MAX_EARLY);
});

it('an arrow and Escape write nothing; text and a paste do', () => {
  expect(['\u001b', '\u001b[A', '\u001bOB'].map(writesNothing)).toEqual([true, true, true]);
  expect(['a', '\r', '\u001b[200~a\u001b[201~'].map(writesNothing)).toEqual([false, false, false]);
});
