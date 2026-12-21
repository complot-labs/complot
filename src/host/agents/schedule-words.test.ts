import { describe, expect, it } from 'vitest';
import { parseSchedule } from './schedule';
import { SCHEDULE_FORMS, scheduleFrom } from './schedule-words';

const read = (raw: unknown) => parseSchedule(scheduleFrom(raw));
const interval = (every: number, unit: 'minutes' | 'hours', more = {}) => ({
  kind: 'interval',
  every,
  unit,
  from: null,
  to: null,
  days: null,
  ...more,
});

describe('a schedule in one line', () => {
  it.each([
    ['once 2026-12-24T09:00', { kind: 'once', at: '2026-12-24T09:00' }],
    ['2026-12-24 9:00', { kind: 'once', at: '2026-12-24T09:00' }],
    ['every 15 minutes', interval(15, 'minutes')],
    ['every hour', interval(1, 'hours')],
    ['hourly', interval(1, 'hours')],
    ['every 2 days', interval(48, 'hours')],
    [
      'every 2 hours 09:00-18:00 mon-fri',
      interval(2, 'hours', { from: '09:00', to: '18:00', days: [1, 2, 3, 4, 5] }),
    ],
    [
      'every 30 minutes from 9 am to 6 pm on weekdays',
      interval(30, 'minutes', { from: '09:00', to: '18:00', days: [1, 2, 3, 4, 5] }),
    ],
    ['daily 09:00', { kind: 'daily', time: '09:00' }],
    ['every day at 21:30', { kind: 'daily', time: '21:30' }],
    ['daily at 6 pm', { kind: 'daily', time: '18:00' }],
    ['weekly mon,thu 18:00', { kind: 'weekly', days: [1, 4], time: '18:00' }],
    ['every Monday and Thursday at 18:00', { kind: 'weekly', days: [1, 4], time: '18:00' }],
    ['weekdays 08:00', { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '08:00' }],
    ['weekly fri-mon 10:00', { kind: 'weekly', days: [0, 1, 5, 6], time: '10:00' }],
    ['monthly 1 08:00', { kind: 'monthly', day: 1, time: '08:00' }],
    ['monthly on the 15th at 08:00', { kind: 'monthly', day: 15, time: '08:00' }],
    ['cron 0 9 * * 1-5', { kind: 'cron', expression: '0 9 * * 1-5' }],
    ['0 9,18 * * *', { kind: 'cron', expression: '0 9,18 * * *' }],
    ['@daily', { kind: 'cron', expression: '@daily' }],
  ])('reads %s', (words, schedule) => {
    expect(read(words)).toEqual(schedule);
  });

  it('reads every form its own words offer', () => {
    const forms = [...SCHEDULE_FORMS.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(forms).toHaveLength(7);
    for (const form of forms) expect(() => read(form), form).not.toThrow();
  });

  it('still reads the object it took before, and that object written as text', () => {
    expect(read({ kind: 'interval', every: 5, unit: 'minutes' })).toEqual(interval(5, 'minutes'));
    expect(read('{"kind":"daily","time":"08:00"}')).toEqual({ kind: 'daily', time: '08:00' });
  });

  it.each([
    'soon',
    'daily',
    'weekly 09:00',
    'daily 09:00 and 18:00',
    'every 2 hours at 09:00',
    'monthly 08:00',
    '09:00',
    'daily 25:00',
    'every full moon at 09:00',
  ])('refuses %s and says the forms', (words) => {
    expect(() => read(words)).toThrow(/not understood. Write "once|local HH:mm/);
  });
});
