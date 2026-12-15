import { describe, expect, it } from 'vitest';
import { aLaHora } from '../../../../shared/i18n';
import type { LimitWindow } from '../../../../shared/sessions';
import {
  clockText,
  durationText,
  forecast,
  isEmail,
  maskEmail,
  percentText,
  refusalLine,
  type UsageSample,
  usageLine,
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

describe('what a tool with no figure said when it refused', () => {
  it('says its own sentence, untouched, and when it was seen, once', () => {
    const refusal = { text: 'Free usage limit reached.', at: NOW - 12 * MINUTE };
    expect(refusalLine('OpenCode', refusal, NOW, 'en', 'UTC')).toEqual({
      said: 'OpenCode said: Free usage limit reached.',
      seen: `Seen ${clockText(refusal.at, NOW, 'en', 'UTC')}`,
    });
    // Its words stay its own in Spanish: only the app's words around them change.
    const es = refusalLine('OpenCode', refusal, NOW, 'es', 'UTC');
    expect(es.said).toBe('OpenCode dijo: Free usage limit reached.');
    expect(es.seen).toMatch(/^Visto a las? \d{1,2}:\d{2}$/);
  });

  it('a sentence seen another day says the day', () => {
    const refusal = { text: 'Free usage limit reached.', at: NOW - 3 * DAY };
    expect(refusalLine('OpenCode', refusal, NOW, 'en', 'UTC').seen).toMatch(/^Seen [A-Z][a-z]+day/);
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

describe('a reset in the person’s own zone', () => {
  it('follows a change of offset: the night clocks jump forward in New York', () => {
    // 3 pm on Saturday, March 7, 2026 in New York; clocks jump from 2 am to 3 am on the 8th.
    const now = Date.parse('2026-03-07T20:00:00Z');
    const reset = Date.parse('2026-03-08T07:30:00Z');
    expect(clockText(reset, now, 'en', 'America/New_York')).toBe('3:30 am');
    // The same reset an hour before the jump was still on standard time.
    expect(clockText(Date.parse('2026-03-08T06:30:00Z'), now, 'en', 'America/New_York')).toBe(
      '1:30 am',
    );
    expect(clockText(reset, now, 'es', 'America/New_York')).toBe('3:30');
  });

  it('writes one moment in each zone’s own hour and day', () => {
    const reset = Date.parse('2026-12-19T15:00:00Z');
    const now = Date.parse('2026-12-14T00:30:00Z');
    // The tool's own line for this reset read "Dec 19, 12pm (America/Asuncion)".
    expect(clockText(reset, now, 'en', 'America/Asuncion')).toBe('Saturday 12:00 pm');
    expect(clockText(reset, now, 'es', 'America/Asuncion')).toBe('sábado 12:00');
    expect(clockText(reset, now, 'en', 'Europe/Madrid')).toBe('Saturday 4:00 pm');
  });

  it('tells today from tomorrow by the calendar of the zone, not of the machine', () => {
    const now = Date.parse('2026-12-13T02:00:00Z');
    const reset = Date.parse('2026-12-13T23:00:00Z');
    expect(clockText(reset, now, 'en', 'Europe/London')).toBe('11:00 pm');
    expect(clockText(reset, now, 'en', 'America/Asuncion')).toBe('Sunday 8:00 pm');
    expect(clockText(reset, now, 'en', 'Asia/Tokyo')).toBe('Monday 8:00 am');
  });

  it('writes a reset more than a week away with its date', () => {
    const now = Date.parse('2026-12-14T00:30:00Z');
    const reset = Date.parse('2027-01-11T18:44:00Z');
    expect(clockText(reset, now, 'en', 'America/Asuncion')).toBe('January 11, 3:44 pm');
    expect(clockText(reset, now, 'es', 'America/Asuncion')).toBe('11 de enero 15:44');
  });

  it('writes a day whole in a Spanish sentence: "el mar" reads as the sea', () => {
    const now = Date.parse('2026-12-14T00:30:00Z');
    const reset = Date.parse('2026-12-15T04:53:00Z');
    expect(aLaHora(clockText(reset, now, 'es', 'America/Asuncion'))).toBe('el martes a la 1:53');
    expect(
      aLaHora(clockText(Date.parse('2027-01-11T18:44:00Z'), now, 'es', 'America/Asuncion')),
    ).toBe('el 11 de enero a las 15:44');
  });
});
