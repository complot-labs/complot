import { defineStrings, laHora } from '../../../../shared/i18n';
import type { Left } from './model';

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

    runningSince: (time: string) => `Running since ${time}`,
    looking: (minutes: number) =>
      minutes === 1 ? 'Looks every minute' : `Looks every ${minutes} minutes`,
    lookedAt: (minutes: number, time: string) =>
      minutes === 1
        ? `Looks every minute · last look ${time}`
        : `Looks every ${minutes} minutes · last look ${time}`,
    countdown: (left: Left | null) =>
      left === null
        ? 'In under a minute'
        : left.hours === 0
          ? `In ${left.minutes} min`
          : left.minutes === 0
            ? `In ${left.hours} h`
            : `In ${left.hours} h ${left.minutes} min`,
    times: (count: number) => `${count} times`,
    untilDate: (date: string) => `until ${date}`,
    untilWhen: (condition: string) => `until ${condition}`,
    week: 'Week',
    dayOf: (day: string) => `The day: ${day}`,
    rulerAt: (time: string) => `${time} · click to add`,
    rulerHint: 'Drag a mark to move it',
    cantDragInterval: 'Runs on a cycle, so it can’t be dragged',
    cantDragCron: 'Follows a custom schedule, so it can’t be dragged',
    cantDragZone: 'Keeps another time zone, so it can’t be dragged',
    moved: (name: string, time: string) => `${name} moved to ${time}`,
    undo: 'Undo',

    // The field
    addLabel: 'Add to the schedule',
    addPlaceholder: 'Every weekday at 9 am, summarize my inbox',
    addFor: 'For',
    addSave: 'Add',
    understood: (when: string, next: string) => `${when} · next: ${next}`,
    understoodLife: (when: string, life: string, next: string) =>
      `${when} · ${life} · next: ${next}`,
    missingWhen: 'Say when: “every day at 9”, “tomorrow at 5 pm”',
    missingWhat: 'Say what to do',
    unread: (words: string) => `Can’t read “${words}” yet`,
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
    otherZone: (zone: string) => `${zone} time`,
    reason: 'Why',
    reasonPlaceholder: 'What it is for',
    lasts: 'How long',
    lastsAlways: 'Always',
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
    next: 'Próximo',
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

    runningSince: (time: string) => `En curso desde ${laHora(time)} ${time}`,
    looking: (minutes: number) =>
      minutes === 1 ? 'Mira cada minuto' : `Mira cada ${minutes} minutos`,
    lookedAt: (minutes: number, time: string) =>
      minutes === 1
        ? `Mira cada minuto · última vez ${time}`
        : `Mira cada ${minutes} minutos · última vez ${time}`,
    countdown: (left: Left | null) =>
      left === null
        ? 'En menos de un minuto'
        : left.hours === 0
          ? `En ${left.minutes} min`
          : left.minutes === 0
            ? `En ${left.hours} h`
            : `En ${left.hours} h ${left.minutes} min`,
    times: (count: number) => `${count} veces`,
    untilDate: (date: string) => `hasta el ${date}`,
    untilWhen: (condition: string) => `hasta que ${condition}`,
    week: 'Semana',
    dayOf: (day: string) => `El día: ${day}`,
    rulerAt: (time: string) => `${time} · clic para agregar`,
    rulerHint: 'Arrastrar una marca para moverla',
    cantDragInterval: 'Se repite en ciclos: no se puede arrastrar',
    cantDragCron: 'Sigue un horario personalizado: no se puede arrastrar',
    cantDragZone: 'Usa otra zona horaria: no se puede arrastrar',
    moved: (name: string, time: string) => `${name} pasó a ${laHora(time)} ${time}`,
    undo: 'Deshacer',

    addLabel: 'Agregar a la agenda',
    addPlaceholder: 'De lunes a viernes a las 9, resumir mi correo',
    addFor: 'Para',
    addSave: 'Agregar',
    understood: (when: string, next: string) => `${when} · próxima: ${next}`,
    understoodLife: (when: string, life: string, next: string) =>
      `${when} · ${life} · próxima: ${next}`,
    missingWhen: 'Falta cuándo: “todos los días a las 9”, “mañana a las 17”',
    missingWhat: 'Falta qué hacer',
    unread: (words: string) => `Todavía no se puede leer “${words}”`,
    invalid: (words: string) => `“${words}” no es un momento que se pueda agendar`,
    added: (name: string, agent: string) => `${name} agregada para ${agent}`,

    runNow: 'Ejecutar ahora',
    edit: 'Editar',
    delete: 'Eliminar',
    open: 'Abrir',
    more: (name: string) => `Más de ${name}`,
    active: (name: string) => `${name} está activa`,
    deleteTitle: (name: string) => `¿Eliminar la rutina “${name}”?`,
    deleteBody: 'Deja de ejecutarse. Sus ejecuciones pasadas quedan en la conversación.',
    otherZone: (zone: string) => `hora de ${zone}`,
    reason: 'Para qué',
    reasonPlaceholder: 'Para qué sirve',
    lasts: 'Duración',
    lastsAlways: 'Siempre',
    lastsUntil: 'Hasta una fecha',
    lastsWhen: 'Hasta que pase algo',
    lastsCondition: 'Hasta que',
    lastsConditionPlaceholder: 'Se cierran las apuestas',
    endDate: 'Fecha de fin',
    onSchedule: 'Ver en la agenda',
    undecidedShort: 'Sin definir',
    missingEnd: 'Falta la fecha de fin',
    missingCondition: 'Falta qué la termina',

    markRan: (when: string) => `Se ejecutó ${when}`,
    markNews: (when: string) => `Se ejecutó ${when} con novedades`,
    markFailed: (when: string) => `Falló ${when}`,
    markSkipped: (when: string) => `Se omitió ${when}`,
    markWhy: (line: string, why: string) => `${line}: ${why}`,
    marksOf: (name: string) => `Últimas ejecuciones de ${name}`,
    keptFor: (days: number) => `Las rutinas terminadas quedan aquí ${days} días`,
  },
});

export type ScheduleStrings = (typeof scheduleStrings)['en'];
