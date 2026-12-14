import { describe, expect, it } from 'vitest';
import { dateWords, monthDays, moved } from './date-grid';

describe('a month as a grid', () => {
  it('lays a month out in weeks from Monday, with the days around it', () => {
    const weeks = monthDays('2026-12-14');
    // December 2026 starts on a Tuesday: Monday the 30th of November leads.
    expect(weeks[0]?.[0]).toBe('2026-11-30');
    expect(weeks[0]?.[1]).toBe('2026-12-01');
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks.at(-1)?.at(-1)).toBe('2027-01-03');
  });

  it('moves by keys: a day, a week, a month, the week’s ends', () => {
    expect(moved('2026-12-31', 'ArrowRight')).toBe('2027-01-01');
    expect(moved('2026-12-01', 'ArrowLeft')).toBe('2026-11-30');
    expect(moved('2026-12-14', 'ArrowDown')).toBe('2026-12-21');
    expect(moved('2026-12-14', 'ArrowUp')).toBe('2026-12-07');
    expect(moved('2026-01-31', 'PageDown')).toBe('2026-02-28');
    expect(moved('2026-03-15', 'PageUp')).toBe('2026-02-15');
    expect(moved('2026-12-16', 'Home')).toBe('2026-12-14');
    expect(moved('2026-12-16', 'End')).toBe('2026-12-20');
    expect(moved('2026-12-16', 'a')).toBeNull();
  });

  it('writes a date whole, with the year only when it is not this one', () => {
    expect(dateWords('2026-12-20', 'en', 2026)).toBe('December 20');
    expect(dateWords('2026-12-20', 'es', 2026)).toBe('20 de diciembre');
    expect(dateWords('2027-01-03', 'en', 2026)).toBe('January 3, 2027');
    expect(dateWords('2027-01-03', 'es', 2026)).toBe('3 de enero de 2027');
  });
});
