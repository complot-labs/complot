import { describe, expect, it } from 'vitest';
import { eventsBetween, freeBetween, isCalendar, localTime } from './calendar-ics';

const ZONE = 'America/Asuncion';

/** A calendar holding these events, one array of lines each. */
const calendar = (events: readonly (readonly string[])[], extra: readonly string[] = []): string =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...extra,
    ...events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n');

const at = (text: string): number => Date.parse(text);

/** What a week shows: the local start and the title. */
function shown(text: string, from: string, to: string, zone = ZONE): string[] {
  return eventsBetween(text, at(from), at(to), zone).map(
    (event) => `${event.day ?? localTime(event.start, zone)} ${event.title}`,
  );
}

describe('a calendar in iCal format', () => {
  it('knows a calendar from any other page', () => {
    expect(isCalendar('BEGIN:VCALENDAR\r\nEND:VCALENDAR')).toBe(true);
    expect(isCalendar('<!doctype html><title>Sign in</title>')).toBe(false);
  });

  it('reads times in UTC, in a named zone and whole days, with folded lines and escapes', () => {
    const text = calendar([
      [
        'UID:a',
        'DTSTART:20261221T150000Z',
        'DTEND:20261221T160000Z',
        'SUMMARY:Call with Ana\\, and',
        '  Luis',
        'LOCATION:Room 2',
      ],
      [
        'UID:b',
        'DTSTART;TZID=America/New_York:20261221T090000',
        'DURATION:PT30M',
        'SUMMARY:Stand-up',
      ],
      ['UID:c', 'DTSTART;VALUE=DATE:20261222', 'DTEND;VALUE=DATE:20261223', 'SUMMARY:Holiday'],
    ]);
    // Asunción is three hours behind UTC all year; New York is five in winter.
    expect(shown(text, '2026-12-21T03:00:00Z', '2026-12-24T03:00:00Z')).toEqual([
      '2026-12-21T11:00 Stand-up',
      '2026-12-21T12:00 Call with Ana, and Luis',
      '2026-12-22 Holiday',
    ]);
    const [standUp, call, day] = eventsBetween(
      text,
      at('2026-12-21T03:00:00Z'),
      at('2026-12-24T03:00:00Z'),
      ZONE,
    );
    expect(standUp && standUp.end - standUp.start).toBe(30 * 60_000);
    expect(call?.place).toBe('Room 2');
    expect(day?.allDay).toBe(true);
  });

  it('lays out weekly events, without the days taken out and with the ones moved', () => {
    const text = calendar([
      [
        'UID:w',
        'DTSTART;TZID=America/New_York:20261005T090000',
        'DTEND;TZID=America/New_York:20261005T093000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
        'EXDATE;TZID=America/New_York:20261104T090000',
        'SUMMARY:Review',
      ],
      [
        'UID:w',
        'RECURRENCE-ID;TZID=America/New_York:20261109T090000',
        'DTSTART;TZID=America/New_York:20261110T110000',
        'DTEND;TZID=America/New_York:20261110T113000',
        'SUMMARY:Review (moved)',
      ],
    ]);
    // New York leaves summer time on November 1: the same clock, another moment.
    expect(shown(text, '2026-10-28T00:00:00Z', '2026-11-12T00:00:00Z', 'UTC')).toEqual([
      '2026-10-28T13:00 Review',
      '2026-11-02T14:00 Review',
      '2026-11-10T16:00 Review (moved)',
      '2026-11-11T14:00 Review',
    ]);
  });

  it('follows monthly and yearly rules, counts and ends', () => {
    const text = calendar([
      [
        'UID:last-friday',
        'DTSTART:20260130T120000Z',
        'RRULE:FREQ=MONTHLY;BYDAY=-1FR',
        'SUMMARY:Close',
      ],
      [
        'UID:last-workday',
        'DTSTART:20260130T130000Z',
        'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
        'SUMMARY:Pay',
      ],
      ['UID:birthday', 'DTSTART;VALUE=DATE:19900228', 'RRULE:FREQ=YEARLY', 'SUMMARY:Birthday'],
      ['UID:three', 'DTSTART:20260201T100000Z', 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:Course'],
      [
        'UID:until',
        'DTSTART:20260201T110000Z',
        'RRULE:FREQ=DAILY;UNTIL=20260202T110000Z',
        'SUMMARY:Trial',
      ],
      ['UID:day-31', 'DTSTART:20260131T090000Z', 'RRULE:FREQ=MONTHLY', 'SUMMARY:Rent'],
    ]);
    expect(shown(text, '2026-02-01T00:00:00Z', '2026-03-01T00:00:00Z', 'UTC')).toEqual([
      '2026-02-01T10:00 Course',
      '2026-02-01T11:00 Trial',
      '2026-02-02T10:00 Course',
      '2026-02-02T11:00 Trial',
      '2026-02-03T10:00 Course',
      '2026-02-27T12:00 Close',
      '2026-02-27T13:00 Pay',
      '2026-02-28 Birthday',
    ]);
    // A month with no 31st has no such event; one far ahead is found without counting to it.
    expect(shown(text, '2036-03-30T00:00:00Z', '2036-04-01T00:00:00Z', 'UTC')).toEqual([
      '2036-03-31T09:00 Rent',
      '2036-03-31T13:00 Pay',
    ]);
  });

  it('works out a zone the calendar describes itself, with a name the system does not know', () => {
    const text = calendar(
      [
        [
          'UID:z',
          'DTSTART;TZID=Somewhere Standard Time:20260710T090000',
          'DTEND;TZID=Somewhere Standard Time:20260710T100000',
          'SUMMARY:Summer',
        ],
        [
          'UID:y',
          'DTSTART;TZID=Somewhere Standard Time:20261210T090000',
          'DTEND;TZID=Somewhere Standard Time:20261210T100000',
          'SUMMARY:Winter',
        ],
      ],
      [
        'BEGIN:VTIMEZONE',
        'TZID:Somewhere Standard Time',
        'BEGIN:STANDARD',
        'DTSTART:16010101T020000',
        'TZOFFSETFROM:-0400',
        'TZOFFSETTO:-0500',
        'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11',
        'END:STANDARD',
        'BEGIN:DAYLIGHT',
        'DTSTART:16010101T020000',
        'TZOFFSETFROM:-0500',
        'TZOFFSETTO:-0400',
        'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3',
        'END:DAYLIGHT',
        'END:VTIMEZONE',
      ],
    );
    expect(shown(text, '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z', 'UTC')).toEqual([
      '2026-07-10T13:00 Summer',
      '2026-12-10T14:00 Winter',
    ]);
  });

  it('leaves out a cancelled event and says which take the person’s time', () => {
    const text = calendar([
      ['UID:x', 'DTSTART:20261221T100000Z', 'STATUS:CANCELLED', 'SUMMARY:Off'],
      [
        'UID:f',
        'DTSTART:20261221T120000Z',
        'DTEND:20261221T130000Z',
        'TRANSP:TRANSPARENT',
        'SUMMARY:Reminder',
      ],
      ['UID:g', 'DTSTART:20261221T140000Z', 'DTEND:20261221T150000Z', 'SUMMARY:Dentist'],
    ]);
    const from = at('2026-12-21T00:00:00Z');
    const events = eventsBetween(text, from, from + 86_400_000, 'UTC');
    expect(events.map((event) => `${event.title} ${event.busy}`)).toEqual([
      'Reminder false',
      'Dentist true',
    ]);
    const free = freeBetween(events, ['2026-12-21'], { from: 9, to: 18 }, 60, 'UTC', from);
    expect(
      free.map((one) => `${localTime(one.start, 'UTC')} ${localTime(one.end, 'UTC')}`),
    ).toEqual(['2026-12-21T09:00 2026-12-21T14:00', '2026-12-21T15:00 2026-12-21T18:00']);
  });

  it('ends on a rule that never comes and on a file that is not a calendar', () => {
    const text = calendar([
      [
        'UID:n',
        'DTSTART:20260101T100000Z',
        'RRULE:FREQ=MONTHLY;BYMONTHDAY=31;BYMONTH=2',
        'SUMMARY:Never',
      ],
    ]);
    expect(shown(text, '2026-01-02T00:00:00Z', '2027-01-01T00:00:00Z', 'UTC')).toEqual([]);
    expect(eventsBetween('hello', 0, 1, 'UTC')).toEqual([]);
  });
});
