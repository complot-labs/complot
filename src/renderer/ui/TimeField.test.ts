import { describe, expect, it } from 'vitest';
import { readTime, timeWords } from './TimeField';

describe('the time field', () => {
  it.each([
    ['9', '09:00'],
    ['9:30', '09:30'],
    ['930', '09:30'],
    ['9:30 pm', '21:30'],
    ['9 p. m.', '21:00'],
    ['12 am', '00:00'],
    ['12:15 pm', '12:15'],
    ['21:30', '21:30'],
    ['21 h', '21:00'],
    ['0:05', '00:05'],
  ])('reads “%s” as %s', (text, value) => {
    expect(readTime(text)).toBe(value);
  });

  it.each(['', '24:00', '9:75', '13 pm', 'noon', 'nine'])('does not read “%s”', (text) => {
    expect(readTime(text)).toBeNull();
  });

  it('writes a time the way the app does in each language', () => {
    expect(timeWords('09:00', 'en')).toBe('9:00 am');
    expect(timeWords('21:30', 'en')).toBe('9:30 pm');
    expect(timeWords('21:30', 'es')).toBe('21:30');
  });
});
