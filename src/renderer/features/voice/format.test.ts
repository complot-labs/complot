import { describe, expect, it } from 'vitest';
import { formatElapsed, formatFigure, formatSize, languageName } from './format';

describe('formatElapsed', () => {
  it('reads as m:ss, with no limit past an hour', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(7_400)).toBe('0:07');
    expect(formatElapsed(65_000)).toBe('1:05');
    expect(formatElapsed(59 * 60_000 + 59_999)).toBe('59:59');
    expect(formatElapsed(3_600_000 + 61_000)).toBe('1:01:01');
    expect(formatElapsed(-5)).toBe('0:00');
  });
});

describe('formatSize', () => {
  it('uses MB below a gigabyte and GB above, in the interface language', () => {
    expect(formatSize(43_000_000, 'en')).toBe('43 MB');
    expect(formatSize(120_000, 'en')).toBe('1 MB');
    expect(formatSize(1_620_000_000, 'en')).toBe('1.6 GB');
    expect(formatSize(1_620_000_000, 'es')).toBe('1,6 GB');
  });
});

describe('formatFigure', () => {
  it('keeps up to two decimals', () => {
    expect(formatFigure(6.318, 'en')).toBe('6.32');
    expect(formatFigure(6.318, 'es')).toBe('6,32');
    expect(formatFigure(4, 'en')).toBe('4');
  });
});

describe('languageName', () => {
  it('names a language in the interface language, capitalized', () => {
    expect(languageName('es', 'en')).toBe('Spanish');
    expect(languageName('es', 'es')).toBe('Español');
    expect(languageName('de', 'es')).toBe('Alemán');
  });
});
