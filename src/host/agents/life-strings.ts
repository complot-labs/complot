import { defineStrings } from '../../shared/i18n';

/**
 * What the engine says about a routine's life: the line an ended routine
 * leaves in its conversation, the one question about a temporary routine that
 * outlived its sense, and what the person reads in an approval.
 */
export const lifeStrings = defineStrings({
  en: {
    ended: (name: string, reason: string) =>
      reason === '' ? `${name} ended` : `${name} ended: ${reason}`,
    endedByDate: (date: string) => `It was set to run until ${date}`,
    endedByYou: 'Ended by you',
    stillWanted: (name: string) => `Keep ${name}?`,
    staleReason: (days: number, runs: number) =>
      `Nothing new in ${days} ${days === 1 ? 'day' : 'days'} and ${runs} ${runs === 1 ? 'run' : 'runs'}`,
    lifeAlways: 'No end set',
    lifeUntil: (date: string) => `Until ${date}`,
    lifeWhen: (condition: string) => `Until ${condition}`,
    lifePassed: 'Its end date has passed. Give it a new end to start it again',
    endPassed: 'That end date has already passed',
    endedRuns: 'It ended. Start it again first',
  },
  es: {
    ended: (name: string, reason: string) =>
      reason === '' ? `${name} terminó` : `${name} terminó: ${reason}`,
    endedByDate: (date: string) => `Estaba programada hasta el ${date}`,
    endedByYou: 'Terminada a mano',
    stillWanted: (name: string) => `¿Mantener ${name}?`,
    staleReason: (days: number, runs: number) =>
      `Sin novedades en ${days} ${days === 1 ? 'día' : 'días'} y ${runs} ${runs === 1 ? 'ejecución' : 'ejecuciones'}`,
    lifeAlways: 'Sin fecha de fin',
    lifeUntil: (date: string) => `Hasta el ${date}`,
    lifeWhen: (condition: string) => `Hasta que ${condition}`,
    lifePassed: 'Su fecha de fin ya pasó. Hay que darle un nuevo fin para volver a iniciarla',
    endPassed: 'Esa fecha de fin ya pasó',
    endedRuns: 'Terminó. Primero hay que volver a iniciarla',
  },
});

export type LifeWords = (typeof lifeStrings)['en'];
