import { describe, expect, it } from 'vitest';
import type { Routine } from '../../../../shared/agents';
import { agentsStrings } from '../strings';
import { scheduleStrings } from './strings';
import { hasHour, localZone, nextDayWords, routineLine } from './words';

const NOW = new Date(2026, 11, 14, 10, 0).getTime();
const plain = (text: string): string => text.replace(/[\u202f\u00a0]/g, ' ');

function routine(part: Partial<Routine> = {}): Routine {
  return {
    id: 'r1',
    agentId: 'a1',
    name: 'Check',
    instruction: 'Do it.',
    schedule: { kind: 'daily', time: '09:00' },
    timeZone: localZone(),
    target: 'main',
    threadId: null,
    active: true,
    pausedReason: null,
    createdBy: 'person',
    nextRunAt: NOW + 3_600_000,
    lastRunAt: null,
    lastOutcome: null,
    failures: 0,
    running: false,
    briefing: false,
    createdAt: 0,
    updatedAt: 0,
    reason: 'Because.',
    life: { kind: 'always' },
    ended: null,
    ...part,
  };
}

const line = (r: Routine, language: 'en' | 'es' = 'en', timed = true): string =>
  plain(
    routineLine(r, false, NOW, language, agentsStrings[language], scheduleStrings[language], timed),
  );

describe('a routine’s line', () => {
  it('says how often, then how long, each once', () => {
    expect(line(routine())).toBe('Every day at 9:00 am');
    expect(
      line(
        routine({
          schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' },
          life: { kind: 'until', at: '2026-12-20' },
        }),
      ),
    ).toBe('Weekdays at 9:00 am · until December 20');
    expect(
      line(
        routine({
          schedule: { kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: null },
          life: { kind: 'when', condition: 'the package arrives' },
        }),
      ),
    ).toBe('Every 2 hours · until the package arrives');
    expect(
      line(
        routine({
          schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' },
          life: { kind: 'until', at: '2026-12-20' },
        }),
        'es',
      ),
    ).toBe('De lunes a viernes a las 9:00 · hasta el 20 de diciembre');
  });

  it('says a one-time item is "Once": its moment is in the time column', () => {
    const once = routine({
      schedule: { kind: 'once', at: '2026-12-16T17:00' },
      life: { kind: 'until', at: '2026-12-16T17:00' },
    });
    expect(line(once)).toBe('Once');
    expect(line(once, 'es')).toBe('Una vez');
    // Without a time beside it, the line says when, and still not its end a second time.
    expect(line(once, 'en', false)).toBe('Once, December 16 at 5:00 pm');
  });

  it('says the routine’s own clock in its own place', () => {
    const away = routine({
      schedule: { kind: 'daily', time: '09:30' },
      timeZone: localZone() === 'America/New_York' ? 'Europe/Madrid' : 'America/New_York',
    });
    const place =
      away.timeZone === 'America/New_York' ? ['New York', 'Nueva York'] : ['Madrid', 'Madrid'];
    expect(line(away)).toBe(`Every day at 9:30 am in ${place[0]}`);
    expect(line(away, 'es')).toBe(`Cada día a las 9:30 en ${place[1]}`);
  });

  it('says since when a paused routine is paused', () => {
    const paused = routine({
      active: false,
      pausedReason: 'person',
      nextRunAt: null,
      updatedAt: new Date(2026, 11, 13, 18, 0).getTime(),
    });
    expect(line(paused)).toBe('Every day at 9:00 am · paused since yesterday at 6:00 pm');
    expect(line(paused, 'es')).toBe('Cada día a las 9:00 · en pausa desde ayer a las 18:00');
  });

  it('says what its run waits for, and until when', () => {
    const waits = (until: number | null, wait: 'limit' | 'signIn' = 'limit') =>
      routine({ waits: { for: wait, until } });
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    expect(line(waits(at(14, 15)))).toBe('Every day at 9:00 am · waits until 3:00 pm');
    expect(line(waits(at(14, 15)), 'es')).toBe('Cada día a las 9:00 · espera hasta las 15:00');
    expect(line(waits(at(15, 3)))).toBe('Every day at 9:00 am · waits until tomorrow at 3:00 am');
    expect(line(waits(at(17, 3)), 'es')).toBe(
      'Cada día a las 9:00 · espera hasta el jueves a las 3:00',
    );
    expect(line(waits(null))).toBe('Every day at 9:00 am · waits for the plan limit to reset');
    expect(line(waits(null, 'signIn'))).toBe('Every day at 9:00 am · waits for the sign-in');
    // Run by hand meanwhile, it runs: nothing waits.
    expect(line({ ...waits(null), running: true })).toBe('Every day at 9:00 am');
  });

  it('a one-time item that was missed is not said to be finished', () => {
    const missed = routine({
      schedule: { kind: 'once', at: '2026-12-14T09:00' },
      active: false,
      pausedReason: 'finished',
      lastOutcome: 'missed',
      nextRunAt: null,
    });
    expect(line(missed)).toBe('Once');
  });
});

describe('the field’s next run', () => {
  it('says only the day when the schedule names its hour', () => {
    const en = scheduleStrings.en;
    const es = scheduleStrings.es;
    const tomorrow = new Date(2026, 11, 15, 9).getTime();
    const thursday = new Date(2026, 11, 17, 9).getTime();
    const later = new Date(2026, 11, 28, 9).getTime();
    expect(nextDayWords(NOW + 3_600_000, NOW, 'en', en)).toBe('today');
    expect(nextDayWords(tomorrow, NOW, 'en', en)).toBe('tomorrow');
    expect(nextDayWords(thursday, NOW, 'en', en)).toBe('Thursday');
    expect(nextDayWords(later, NOW, 'en', en)).toBe('December 28');
    expect(nextDayWords(thursday, NOW, 'es', es)).toBe('el jueves');
    expect(nextDayWords(later, NOW, 'es', es)).toBe('el 28 de diciembre');
    expect(hasHour({ kind: 'weekly', days: [1], time: '09:00' })).toBe(true);
    expect(
      hasHour({ kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: null }),
    ).toBe(false);
  });
});
