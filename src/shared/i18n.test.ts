import { describe, expect, it } from 'vitest';
import { aLaHora, clockTime, laHora } from './i18n';

const plain = (text: string): string => text.replace(/\s/gu, ' ');

describe('a time of day', () => {
  it('is written one way: the halves of the day in small letters', () => {
    const morning = new Date(2026, 0, 14, 9, 30);
    const evening = new Date(2026, 0, 14, 18, 5);
    expect(plain(clockTime(morning, 'en'))).toBe('9:30 am');
    expect(plain(clockTime(evening, 'en'))).toBe('6:05 pm');
    expect(plain(clockTime(evening.getTime(), 'en'))).toBe('6:05 pm');
    expect(clockTime(morning, 'en')).not.toMatch(/[AP]M/);
    expect(plain(clockTime(evening, 'es'))).toBe('18:05');
  });

  it('reads the clock where it is asked to', () => {
    const noonUtc = Date.UTC(2026, 0, 14, 12, 0);
    expect(plain(clockTime(noonUtc, 'en', 'UTC'))).toBe('12:00 pm');
    expect(plain(clockTime(noonUtc, 'en', 'Asia/Tokyo'))).toBe('9:00 pm');
  });
});

describe('a moment in Spanish', () => {
  it('takes its article from the hour', () => {
    expect(laHora('1:44')).toBe('la');
    expect(laHora('13:05')).toBe('las');
    expect(aLaHora('6:00')).toBe('a las 6:00');
    expect(aLaHora('1:00')).toBe('a la 1:00');
  });

  it('names the day before the hour', () => {
    expect(aLaHora('mié 1:00')).toBe('el mié a la 1:00');
    expect(aLaHora('12 mar 15:45')).toBe('el 12 mar a las 15:45');
    expect(aLaHora('jue 3:45 p. m.')).toBe('el jue a las 3:45 p. m.');
  });

  it('leaves what is not a clock as it is', () => {
    expect(aLaHora('mañana')).toBe('mañana');
  });
});
