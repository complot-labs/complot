import { defineStrings, laHora } from '../../../../shared/i18n';
import type { Left } from './model';

/** How often a watch looks, in the largest whole unit: "every 4 hours", never "every 240 minutes". */
const everyEn = (minutes: number): string =>
  minutes === 1
    ? 'every minute'
    : minutes === 60
      ? 'every hour'
      : minutes % 60 === 0
        ? `every ${minutes / 60} hours`
        : `every ${minutes} minutes`;
const everyEs = (minutes: number): string =>
  minutes === 1
    ? 'cada minuto'
    : minutes === 60
      ? 'cada hora'
      : minutes % 60 === 0
        ? `cada ${minutes / 60} horas`
        : `cada ${minutes} minutos`;

/** The schedule: what runs now, what comes next and what ran, across every agent. */
export const scheduleStrings = defineStrings({
  en: {
    schedule: 'Schedule',
    openSchedule: 'Open the schedule',
    closeSchedule: 'Back to the agent',
    entryNext: (time: string) => `Next ${time}`,
    entryRunning: 'Running',

    now: 'Now',
    next: 'Next',
    before: 'Before',
    paused: 'Paused',
    ended: 'Ended',
    later: 'Later',
    today: 'Today',
    tomorrow: 'Tomorrow',
    thisWeek: 'This week',
    nothingNow: 'Nothing is running',
    nothingNext: 'Nothing else this week',
    nothingBefore: 'Nothing has run yet',
    empty: 'Nothing is scheduled yet',

    doingSince: (doing: string, time: string) => `${doing} since ${time}`,
    looking: (minutes: number) => `Looks ${everyEn(minutes)}`,
    lookedAt: (minutes: number, time: string) => `Looks ${everyEn(minutes)} · last look ${time}`,
    countdown: (left: Left | null) =>
      left === null
        ? 'In under a minute'
        : left.hours === 0
          ? `In ${left.minutes} min`
          : left.minutes === 0
            ? `In ${left.hours} h`
            : `In ${left.hours} h ${left.minutes} min`,
    untilDate: (date: string) => `until ${date}`,
    untilWhen: (condition: string) => `until ${condition}`,
    week: 'Week',
    dayOf: (day: string) => `The day: ${day}`,
    rulerAt: (time: string) => `${time} · click to add`,
    rulerHint: 'Drag a mark to move it',
    clusterOf: (count: number, list: string) => `${count} together: ${list}`,
    dayOnce: (name: string) => `${name} · once`,
    dayLast: (name: string) => `${name} · its last day`,
    cantDragInterval: 'Runs on a cycle, so it can’t be dragged',
    cantDragCron: 'Follows a custom schedule, so it can’t be dragged',
    cantDragZone: 'Keeps another time zone, so it can’t be dragged',
    moved: (name: string, schedule: string) => `${name} · ${schedule}`,
    undo: 'Undo',

    // The field
    addLabel: 'Add to the schedule',
    addPlaceholder: 'Weekdays at 9, sum up my inbox',
    addFor: 'For',
    addSave: 'Add',
    understood: (when: string, next: string) => `${when} · next ${next}`,
    understoodLife: (when: string, life: string, next: string) =>
      `${when} · ${life} · next ${next}`,
    dayToday: 'today',
    stripToday: 'Today',
    dayTomorrow: 'tomorrow',
    dayOn: (day: string) => day,
    missingWhen: 'Say when: “every day at 9”, “tomorrow at 5 pm”',
    missingWhat: 'Say what to do',
    unread: (words: string) =>
      `Can’t read “${words}” · for example “every day at 9” or “tomorrow at 5 pm”`,
    invalid: (words: string) => `“${words}” is not a time that can be scheduled`,
    added: (name: string, agent: string) => `${name} added for ${agent}`,

    // Rows
    runNow: 'Run now',
    edit: 'Edit',
    delete: 'Delete',
    open: 'Open',
    more: (name: string) => `More for ${name}`,
    active: (name: string) => `${name} is active`,
    deleteTitle: (name: string) => `Delete the routine “${name}”?`,
    deleteBody: 'It stops running. Its past runs stay in the conversation.',
    otherZone: (zone: string) => `in ${zone}`,
    pausedSince: (when: string) => `paused since ${when}`,
    // A run that waits for its agent's tool, and happens by itself when that is over.
    waitsUntilTime: (time: string) => `waits until ${time}`,
    waitsUntilDay: (when: string) => `waits until ${when}`,
    waitsLimit: 'waits for the plan limit to reset',
    waitsSignIn: 'waits for the sign-in',
    reason: 'Why',
    reasonPlaceholder: 'What it is for',
    lasts: 'How long',
    lastsAlways: 'Always',
    lastsDate: 'A date',
    newEndTitle: (name: string) => `A new end for “${name}”`,
    lastsUntil: 'Until a date',
    lastsWhen: 'Until something happens',
    lastsCondition: 'Until',
    lastsConditionPlaceholder: 'The bets are settled',
    endDate: 'End date',
    onSchedule: 'See it in the schedule',
    undecidedShort: 'Not set yet',
    missingEnd: 'Pick the end date',
    missingCondition: 'Say what ends it',

    // A run's mark
    markRan: (when: string) => `Ran ${when}`,
    markNews: (when: string) => `Ran ${when} and had news`,
    markFailed: (when: string) => `Failed ${when}`,
    markSkipped: (when: string) => `Skipped ${when}`,
    // Its time passed with the app closed or the computer asleep.
    markMissed: (when: string) => `Missed ${when}`,
    heldRunning: (time: string, since: string, name: string) =>
      `Skipped at ${time} because the ${since} run of ${name} was still going`,
    heldWaiting: (time: string, since: string, name: string) =>
      `Skipped at ${time} because the ${since} run of ${name} was waiting for you`,
    runAgain: 'Run again',
    markWhy: (line: string, why: string) => `${line}: ${why}`,
    marksOf: (name: string) => `Last runs of ${name}`,
    keptFor: (days: number) => `Ended routines stay here ${days} days`,
  },
  es: {
    schedule: 'Agenda',
    openSchedule: 'Abrir la agenda',
    closeSchedule: 'Volver al agente',
    entryNext: (time: string) => `Próxima ${time}`,
    entryRunning: 'En curso',

    now: 'Ahora',
    next: 'Próximas',
    before: 'Antes',
    paused: 'En pausa',
    ended: 'Terminadas',
    later: 'Más adelante',
    today: 'Hoy',
    tomorrow: 'Mañana',
    thisWeek: 'Esta semana',
    nothingNow: 'No hay nada en curso',
    nothingNext: 'Nada más esta semana',
    nothingBefore: 'Todavía no se ejecutó nada',
    empty: 'Todavía no hay nada en la agenda',

    doingSince: (doing: string, time: string) => `${doing} desde ${laHora(time)} ${time}`,
    looking: (minutes: number) => `Mira ${everyEs(minutes)}`,
    lookedAt: (minutes: number, time: string) =>
      `Mira ${everyEs(minutes)} · última vez a ${laHora(time)} ${time}`,
    countdown: (left: Left | null) =>
      left === null
        ? 'En menos de un minuto'
        : left.hours === 0
          ? `En ${left.minutes} min`
          : left.minutes === 0
            ? `En ${left.hours} h`
            : `En ${left.hours} h ${left.minutes} min`,
    untilDate: (date: string) => `hasta el ${date}`,
    untilWhen: (condition: string) => `hasta que ${condition}`,
    week: 'Semana',
    dayOf: (day: string) => `El día: ${day}`,
    rulerAt: (time: string) => `${time} · clic para agregar`,
    rulerHint: 'Arrastrar una marca para moverla',
    clusterOf: (count: number, list: string) => `${count} juntas: ${list}`,
    dayOnce: (name: string) => `${name} · una vez`,
    dayLast: (name: string) => `${name} · su último día`,
    cantDragInterval: 'Se repite en ciclos: no se puede arrastrar',
    cantDragCron: 'Sigue un horario personalizado: no se puede arrastrar',
    cantDragZone: 'Usa otra zona horaria: no se puede arrastrar',
    moved: (name: string, schedule: string) => `${name} · ${schedule}`,
    undo: 'Deshacer',

    addLabel: 'Agregar a la agenda',
    addPlaceholder: 'Cada día a las 9, resumir mi correo',
    addFor: 'Para',
    addSave: 'Agregar',
    understood: (when: string, next: string) => `${when} · la próxima, ${next}`,
    understoodLife: (when: string, life: string, next: string) =>
      `${when} · ${life} · la próxima, ${next}`,
    dayToday: 'hoy',
    stripToday: 'Hoy',
    dayTomorrow: 'mañana',
    dayOn: (day: string) => `el ${day}`,
    missingWhen: 'Falta cuándo: «todos los días a las 9», «mañana a las 17»',
    missingWhat: 'Falta qué hacer',
    unread: (words: string) =>
      `No se puede leer «${words}» · por ejemplo «cada día a las 9» o «mañana a las 17»`,
    invalid: (words: string) => `«${words}» no es un momento que se pueda agendar`,
    added: (name: string, agent: string) => `${name} agregada para ${agent}`,

    runNow: 'Ejecutar ahora',
    edit: 'Editar',
    delete: 'Eliminar',
    open: 'Abrir',
    more: (name: string) => `Más de ${name}`,
    active: (name: string) => `${name} está activa`,
    deleteTitle: (name: string) => `¿Eliminar la rutina «${name}»?`,
    deleteBody: 'Deja de ejecutarse. Sus ejecuciones pasadas quedan en la conversación.',
    otherZone: (zone: string) => `en ${zone}`,
    pausedSince: (when: string) => `en pausa desde ${when}`,
    waitsUntilTime: (time: string) => `espera hasta ${laHora(time)} ${time}`,
    waitsUntilDay: (when: string) => `espera hasta ${when}`,
    waitsLimit: 'espera a que se restablezca el límite del plan',
    waitsSignIn: 'espera a que se inicie sesión',
    reason: 'Para qué',
    reasonPlaceholder: 'Para qué sirve',
    lasts: 'Duración',
    lastsAlways: 'Siempre',
    lastsDate: 'Una fecha',
    newEndTitle: (name: string) => `Un nuevo fin para «${name}»`,
    lastsUntil: 'Hasta una fecha',
    lastsWhen: 'Hasta que pase algo',
    lastsCondition: 'Hasta que',
    lastsConditionPlaceholder: 'Se cierren las apuestas',
    endDate: 'Fecha de fin',
    onSchedule: 'Ver en la agenda',
    undecidedShort: 'Sin definir',
    missingEnd: 'Falta la fecha de fin',
    missingCondition: 'Falta qué la termina',

    markRan: (when: string) => `Se ejecutó ${when}`,
    markNews: (when: string) => `Se ejecutó ${when} con novedades`,
    markFailed: (when: string) => `Falló ${when}`,
    markSkipped: (when: string) => `Se omitió ${when}`,
    markMissed: (when: string) => `No se ejecutó ${when}`,
    heldRunning: (time: string, since: string, name: string) =>
      `Se omitió la ejecución de ${laHora(time)} ${time} porque la de ${laHora(since)} ${since} de «${name}» seguía en curso`,
    heldWaiting: (time: string, since: string, name: string) =>
      `Se omitió la ejecución de ${laHora(time)} ${time} porque la de ${laHora(since)} ${since} de «${name}» esperaba respuesta`,
    runAgain: 'Ejecutar de nuevo',
    markWhy: (line: string, why: string) => `${line}: ${why}`,
    marksOf: (name: string) => `Últimas ejecuciones de ${name}`,
    keptFor: (days: number) => `Las rutinas terminadas quedan aquí ${days} días`,
  },
});

export type ScheduleStrings = (typeof scheduleStrings)['en'];
