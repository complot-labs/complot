import { describe, expect, it } from 'vitest';
import type { LimitWindow } from '../../../../shared/sessions';
import {
  durationText,
  forecast,
  isEmail,
  maskEmail,
  paceOf,
  percentText,
  type UsageSample,
  usageLine,
  usageTone,
  windowDuration,
} from './usage-model';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// A fixed local time, so the words do not depend on the machine's zone: 2:33 pm.
const NOW = new Date(2026, 2, 10, 14, 33, 0).getTime();

const win = (patch: Partial<LimitWindow> & { id: string }): LimitWindow => ({
  label: patch.id,
  usedPercent: 0,
  resetsAt: null,
  ...patch,
});

describe('how long a window lasts', () => {
  it('takes what the tool said', () => {
    expect(windowDuration(win({ id: 'x', durationMs: 3 * HOUR }))).toBe(3 * HOUR);
  });

  it('reads it from the window’s own name', () => {
    expect(windowDuration(win({ id: 'five_hour' }))).toBe(5 * HOUR);
    expect(windowDuration(win({ id: 'primary', label: '5-hour' }))).toBe(5 * HOUR);
    expect(windowDuration(win({ id: '7d' }))).toBe(7 * DAY);
    expect(windowDuration(win({ id: 'w', label: 'Weekly' }))).toBe(7 * DAY);
    expect(windowDuration(win({ id: 'd', label: 'Daily' }))).toBe(DAY);
    expect(windowDuration(win({ id: 's', label: '30 min' }))).toBe(30 * MINUTE);
  });

  it('never guesses: a month has no fixed length, a bare name says nothing', () => {
    expect(windowDuration(win({ id: 'monthly', label: 'Monthly' }))).toBeNull();
    expect(windowDuration(win({ id: 'primary', label: 'Requests' }))).toBeNull();
    expect(windowDuration(win({ id: 'x', durationMs: 0 }))).toBeNull();
  });
});

describe('the pace tick', () => {
  it('is how much of the window has passed', () => {
    const window = win({ id: 'five_hour', resetsAt: NOW + HOUR });
    expect(paceOf(window, NOW)).toBeCloseTo(80);
  });

  it('is unknown without a length, without an end, or outside the window', () => {
    expect(paceOf(win({ id: 'requests', resetsAt: NOW + HOUR }), NOW)).toBeNull();
    expect(paceOf(win({ id: 'five_hour' }), NOW)).toBeNull();
    expect(paceOf(win({ id: 'five_hour', resetsAt: NOW - 1 }), NOW)).toBeNull();
    expect(paceOf(win({ id: 'five_hour', resetsAt: NOW + 6 * HOUR }), NOW)).toBeNull();
  });
});

describe('the forecast', () => {
  const resetsAt = NOW + 72 * MINUTE;
  const window = win({ id: 'five_hour', usedPercent: 62, resetsAt });
  const sample = (minutesAgo: number, usedPercent: number, at = resetsAt): UsageSample => ({
    at: NOW - minutesAgo * MINUTE,
    usedPercent,
    resetsAt: at,
  });

  it('says when the limit is reached at the pace really seen', () => {
    // 32 points in 48 minutes: the 38 left take 57 more minutes.
    const reached = forecast([sample(50, 30), sample(20, 50), sample(2, 62)], window, NOW);
    expect(reached).not.toBeNull();
    expect(Math.round(((reached as number) - NOW) / MINUTE)).toBe(55);
  });

  it('says nothing when the window resets first', () => {
    expect(forecast([sample(50, 58), sample(2, 62)], window, NOW)).toBeNull();
  });

  it('says nothing from too little: one reading, a short span, no growth', () => {
    expect(forecast([], window, NOW)).toBeNull();
    expect(forecast([sample(2, 62)], window, NOW)).toBeNull();
    expect(forecast([sample(8, 40), sample(2, 62)], window, NOW)).toBeNull();
    expect(forecast([sample(50, 62), sample(2, 62)], window, NOW)).toBeNull();
  });

  it('ignores readings of an earlier window', () => {
    const earlier = resetsAt - 5 * HOUR;
    expect(
      forecast([sample(50, 30, earlier), sample(20, 50, earlier), sample(2, 62)], window, NOW),
    ).toBeNull();
  });

  it('says nothing once the limit is reached or the end is unknown', () => {
    const samples = [sample(50, 30), sample(2, 62)];
    expect(forecast(samples, { ...window, usedPercent: 100 }, NOW)).toBeNull();
    expect(forecast(samples, { ...window, resetsAt: null }, NOW)).toBeNull();
  });
});

describe('the tone of a bar', () => {
  it('follows how full it is', () => {
    expect(usageTone(win({ id: 'x', usedPercent: 100 }), NOW)).toBe('bad');
    expect(usageTone(win({ id: 'x', usedPercent: 85 }), NOW)).toBe('warn');
    expect(usageTone(win({ id: 'x', usedPercent: 60 }), NOW)).toBe('neutral');
  });

  it('warns when use runs far ahead of the clock', () => {
    // A fifth of the window gone, 60 % used.
    expect(
      usageTone(win({ id: 'five_hour', usedPercent: 60, resetsAt: NOW + 4 * HOUR }), NOW),
    ).toBe('warn');
    expect(usageTone(win({ id: 'five_hour', usedPercent: 60, resetsAt: NOW + HOUR }), NOW)).toBe(
      'neutral',
    );
  });
});

describe('the words', () => {
  it('writes a percent, a duration and the whole line', () => {
    expect(percentText(61.6)).toBe('62 %');
    expect(durationText(72 * MINUTE, 'en')).toBe('1 h 12 min');
    expect(durationText(2 * HOUR, 'en')).toBe('2 h');
    expect(durationText(4 * DAY + 3 * HOUR, 'en')).toBe('4 d 3 h');
    expect(durationText(20_000, 'en')).toBe('under a minute');
    expect(durationText(20_000, 'es')).toBe('menos de un minuto');
    const window = win({ id: 'five_hour', usedPercent: 62, resetsAt: NOW + 72 * MINUTE });
    // One moment, written once (docs/words.md §1.11).
    expect(usageLine(window, NOW, 'en')).toBe('62 % · resets 3:45 pm');
    expect(usageLine(window, NOW, 'es')).toMatch(/^62 % · se restablece a las? \S+$/);
  });

  it('leaves out what is not known, and never writes a time that has passed', () => {
    expect(usageLine(win({ id: 'x', usedPercent: 40 }), NOW, 'en')).toBe('40 %');
    expect(usageLine(win({ id: 'x', usedPercent: 40, resetsAt: NOW - 1 }), NOW, 'en')).toBe('40 %');
  });
});

describe('emails', () => {
  it('are masked down to a first letter and the domain', () => {
    expect(maskEmail('ada@example.com')).toBe('a…@example.com');
    expect(maskEmail('  first.last+tag@mail.example.org ')).toBe('f…@mail.example.org');
  });

  it('leave anything else as it is', () => {
    expect(isEmail('ada@example.com')).toBe(true);
    expect(isEmail('Team workspace')).toBe(false);
    expect(isEmail('ada@localhost')).toBe(false);
    expect(maskEmail('Team workspace')).toBe('Team workspace');
  });
});
