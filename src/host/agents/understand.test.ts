import { describe, expect, it } from 'vitest';
import type { ScheduleReading } from '../../shared/agents';
import { readSchedule } from './understand';

// Sunday 13 December 2026, 3:00 pm in Madrid.
const NOW = Date.parse('2026-12-13T14:00:00Z');
const ZONE = 'Europe/Madrid';

const read = (text: string, language: 'en' | 'es' = 'en'): ScheduleReading =>
  readSchedule(text, language, NOW, ZONE);

function ok(text: string, language: 'en' | 'es' = 'en') {
  const reading = read(text, language);
  if (!reading.ok) throw new Error(`not read: ${text} → ${JSON.stringify(reading)}`);
  return reading;
}

const iso = (t: number | undefined) => (t === undefined ? null : new Date(t).toISOString());

describe('the schedule field, in English', () => {
  it.each([
    [
      'Every weekday at 9 summarise my inbox',
      { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' },
      'Summarise my inbox',
    ],
    ['every day at 8am check the news', { kind: 'daily', time: '08:00' }, 'Check the news'],
    ['Check the news every morning', { kind: 'daily', time: '08:00' }, 'Check the news'],
    [
      'every 5 minutes from 2 pm to 11 pm on mondays and thursdays check the match',
      {
        kind: 'interval',
        every: 5,
        unit: 'minutes',
        from: '14:00',
        to: '23:00',
        days: [1, 4],
      },
      'Check the match',
    ],
    [
      'Every hour look at the queue',
      { kind: 'interval', every: 1, unit: 'hours', from: null, to: null, days: null },
      'Look at the queue',
    ],
    [
      'on the 1st of every month at 10 send the rent reminder',
      { kind: 'monthly', day: 1, time: '10:00' },
      'Send the rent reminder',
    ],
    [
      'Every monday and friday at 7:30 water the plants',
      { kind: 'weekly', days: [1, 5], time: '07:30' },
      'Water the plants',
    ],
    [
      'Every Saturday, clean the inbox',
      { kind: 'weekly', days: [6], time: '09:00' },
      'Clean the inbox',
    ],
  ])('reads “%s”', (text, schedule, instruction) => {
    const reading = ok(text);
    expect(reading.schedule).toEqual(schedule);
    expect(reading.instruction).toBe(instruction);
    expect(reading.life).toEqual({ kind: 'always' });
    expect(reading.timeZone).toBe(ZONE);
    expect(reading.next.length).toBeGreaterThan(0);
  });

  it('reads a one-time reminder: tomorrow at five is 5 pm, and it lives until then', () => {
    const reading = ok('Remind me tomorrow at five to call the bank');
    expect(reading.schedule).toEqual({ kind: 'once', at: '2026-12-14T17:00' });
    expect(reading.life).toEqual({ kind: 'until', at: '2026-12-14T17:00' });
    expect(reading.instruction).toBe('Remind me to call the bank');
    expect(reading.name).toBe('Call the bank');
    expect(iso(reading.next[0])).toBe('2026-12-14T16:00:00.000Z');
  });

  it('reads a date, a weekday and a delay', () => {
    expect(ok('Dec 20 at 10am water the plants').schedule).toEqual({
      kind: 'once',
      at: '2026-12-20T10:00',
    });
    expect(ok('on friday at noon order lunch').schedule).toEqual({
      kind: 'once',
      at: '2026-12-18T12:00',
    });
    expect(ok('in 20 minutes stretch').schedule).toEqual({ kind: 'once', at: '2026-12-13T15:20' });
    expect(ok('tonight at 9 lock the door').schedule).toEqual({
      kind: 'once',
      at: '2026-12-13T21:00',
    });
    // A time alone: today while it is ahead, else tomorrow.
    expect(ok('at 8:30 pm stretch').schedule).toEqual({ kind: 'once', at: '2026-12-13T20:30' });
    expect(ok('at 08:00 stretch').schedule).toEqual({ kind: 'once', at: '2026-12-14T08:00' });
  });

  it('reads how long: until a date, until something is true, for a stretch of days', () => {
    const dated = ok('Every friday at 6pm until Dec 20 send the weekly report');
    expect(dated.schedule).toEqual({ kind: 'weekly', days: [5], time: '18:00' });
    expect(dated.life).toEqual({ kind: 'until', at: '2026-12-20T23:59' });
    expect(dated.instruction).toBe('Send the weekly report');
    const until = ok('every 2 hours until the bets are settled, check the bets');
    expect(until.schedule).toMatchObject({ kind: 'interval', every: 2, unit: 'hours' });
    expect(until.life).toEqual({ kind: 'when', condition: 'the bets are settled' });
    expect(until.instruction).toBe('Check the bets');
    expect(ok('every day at 9 for 3 days check the tracking page').life).toEqual({
      kind: 'until',
      at: '2026-12-16T23:59',
    });
  });

  it.each([
    ['check the news', { missing: 'when' }],
    ['every day at 9', { missing: 'what' }],
    ['tomorrow at 9 am', { missing: 'what' }],
    ['every day at 25:00 check the news', { invalid: '25:00' }],
    ['at 13 pm check the news', { invalid: '13' }],
    ['on Feb 30 at 9 pay the bill', { invalid: 'feb 30' }],
    ['yesterday at 9 call mum', { invalid: 'yesterday' }],
    ['today at 9 am call mum', { invalid: '2026-12-13 09:00' }],
    ['every other day water the plants', { unread: 'every other day' }],
    ['every fortnight pay the cleaner', { unread: 'every fortnight' }],
    ['every day until Dec 1 2026 check it', { invalid: '2026-12-01' }],
    ['', { missing: 'when' }],
  ])('refuses “%s”', (text, why) => {
    expect(read(text)).toEqual({
      ok: false,
      missing: null,
      unread: null,
      invalid: null,
      ...why,
    });
  });

  it('does not take words inside other words for days or times', () => {
    const reading = ok('every month on the 2nd at 9 check the monthly sunset report');
    expect(reading.schedule).toEqual({ kind: 'monthly', day: 2, time: '09:00' });
    expect(reading.instruction).toBe('Check the monthly sunset report');
    expect(ok('every day at 9 check each inbox').instruction).toBe('Check each inbox');
  });
});

describe('the schedule field, in Spanish', () => {
  it.each([
    [
      'Todos los días a las 9 resumir mi correo',
      { kind: 'daily', time: '09:00' },
      'Resumir mi correo',
    ],
    [
      'De lunes a viernes a las 8:30 revisar las noticias',
      { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '08:30' },
      'Revisar las noticias',
    ],
    [
      'cada 5 minutos de 14 a 23 los lunes y jueves mirar el partido',
      {
        kind: 'interval',
        every: 5,
        unit: 'minutes',
        from: '14:00',
        to: '23:00',
        days: [1, 4],
      },
      'Mirar el partido',
    ],
    [
      'el 1 de cada mes a las 10 pagar el alquiler',
      { kind: 'monthly', day: 1, time: '10:00' },
      'Pagar el alquiler',
    ],
    ['Todas las mañanas revisar la agenda', { kind: 'daily', time: '08:00' }, 'Revisar la agenda'],
    [
      'los miércoles a las 9 de la noche sacar la basura',
      { kind: 'weekly', days: [3], time: '21:00' },
      'Sacar la basura',
    ],
    [
      'cada hora revisar la cola',
      { kind: 'interval', every: 1, unit: 'hours', from: null, to: null, days: null },
      'Revisar la cola',
    ],
  ])('reads “%s”', (text, schedule, instruction) => {
    const reading = ok(text, 'es');
    expect(reading.schedule).toEqual(schedule);
    expect(reading.instruction).toBe(instruction);
    expect(reading.life).toEqual({ kind: 'always' });
  });

  it('reads mañana as tomorrow, and de la mañana as the morning', () => {
    const tomorrow = ok('Mañana a las 5 de la tarde recordarme llamar al banco', 'es');
    expect(tomorrow.schedule).toEqual({ kind: 'once', at: '2026-12-14T17:00' });
    expect(tomorrow.name).toBe('Llamar al banco');
    expect(ok('mañana a las 7 de la mañana salir a correr', 'es').schedule).toEqual({
      kind: 'once',
      at: '2026-12-14T07:00',
    });
    // A bare "a las 5" is the afternoon, as people say it: 17:00.
    expect(ok('mañana a las 5 recordarme llamar a la tienda', 'es').schedule).toEqual({
      kind: 'once',
      at: '2026-12-14T17:00',
    });
    expect(ok('el viernes a las cinco pedir la comida', 'es').schedule).toEqual({
      kind: 'once',
      at: '2026-12-18T17:00',
    });
    expect(ok('el 20 de diciembre a las 10 regar las plantas', 'es').schedule).toEqual({
      kind: 'once',
      at: '2026-12-20T10:00',
    });
    expect(ok('en 20 minutos estirar', 'es').schedule).toEqual({
      kind: 'once',
      at: '2026-12-13T15:20',
    });
  });

  it('reads how long, in Spanish', () => {
    const dated = ok('Los viernes a las 18 hasta el 20 de diciembre enviar el informe', 'es');
    expect(dated.schedule).toEqual({ kind: 'weekly', days: [5], time: '18:00' });
    expect(dated.life).toEqual({ kind: 'until', at: '2026-12-20T23:59' });
    expect(dated.instruction).toBe('Enviar el informe');
    const until = ok(
      'cada 2 horas hasta que se resuelvan las apuestas, revisar las apuestas',
      'es',
    );
    expect(until.life).toEqual({ kind: 'when', condition: 'se resuelvan las apuestas' });
    expect(until.instruction).toBe('Revisar las apuestas');
  });

  it.each([
    ['revisar el correo', { missing: 'when' }],
    ['todos los días a las 9', { missing: 'what' }],
    ['a las 25 revisar el correo', { invalid: '25' }],
    ['ayer a las 9 llamar a mamá', { invalid: 'ayer' }],
    ['el 31 de abril pagar la luz', { invalid: '31 de abril' }],
    ['cada quincena pagar la limpieza', { unread: 'cada quincena' }],
    ['cada dos días regar las plantas', { unread: 'cada dos días' }],
  ])('refuses “%s”', (text, why) => {
    expect(read(text, 'es')).toEqual({
      ok: false,
      missing: null,
      unread: null,
      invalid: null,
      ...why,
    });
  });

  it('reads the other language when the field’s does not', () => {
    expect(readSchedule('every day at 9 check the news', 'es', NOW, ZONE)).toMatchObject({
      ok: true,
      schedule: { kind: 'daily', time: '09:00' },
    });
    expect(readSchedule('todos los días a las 9 revisar', 'en', NOW, ZONE)).toMatchObject({
      ok: true,
      schedule: { kind: 'daily', time: '09:00' },
    });
  });
});
