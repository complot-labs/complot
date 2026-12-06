import { defineStrings } from '../../shared/i18n';
import { withoutFinalPeriod } from '../../shared/wording';

/**
 * The words of the notifications the app raises itself. The title names what
 * it is about (a thread, an agent, a pull request); the body says what
 * happened, using the tool's own words when the tool gave some.
 */
export const notifyStrings = defineStrings({
  en: {
    untitled: 'Untitled thread',
    finished: 'Finished',
    failed: 'Failed',
    failedWith: (error: string) => `Failed · ${withoutFinalPeriod(error)}`,
    limitReached: 'Reached its plan limit',
    waitingFor: (title: string) => `Waiting for you: ${title}`,
    waiting: 'Waiting for you',
    agentAnswer: 'Asks you something',
    agentReview: 'Wants you to review',
    agentTakeOver: 'Asks you to take over the browser',
    routineRan: (name: string) => `${name} ran`,
    routineFailed: (name: string, error: string) =>
      error === '' ? `${name} failed` : `${name} failed: ${error}`,
    aRoutine: 'A routine',
    pullRequest: (number: number, title: string) => `#${number} ${title}`,
    checksFailed: (names: string) => `Checks failed: ${names}`,
    checksPassed: 'Checks passed',
    changesRequested: (who: string) =>
      who === '' ? 'Changes were requested' : `${who} requested changes`,
    approved: (who: string) => (who === '' ? 'Approved' : `${who} approved it`),
    newComments: (count: number) => (count === 1 ? '1 new comment' : `${count} new comments`),
    conflicts: 'Has conflicts with its base branch',
    merged: 'Merged',
    closed: 'Closed',
    continued: 'Continued after the limit reset',
    continueFailed: (error: string) => `Could not continue: ${error}`,
  },
  es: {
    untitled: 'Hilo sin título',
    finished: 'Terminado',
    failed: 'Falló',
    failedWith: (error: string) => `Falló · ${withoutFinalPeriod(error)}`,
    limitReached: 'Llegó al límite de su plan',
    waitingFor: (title: string) => `Espera respuesta: ${title}`,
    waiting: 'Espera respuesta',
    agentAnswer: 'Hace una pregunta',
    agentReview: 'Pide una revisión',
    agentTakeOver: 'Pide tomar el navegador',
    routineRan: (name: string) => `${name} se ejecutó`,
    routineFailed: (name: string, error: string) =>
      error === '' ? `${name} falló` : `${name} falló: ${error}`,
    aRoutine: 'Una rutina',
    pullRequest: (number: number, title: string) => `#${number} ${title}`,
    checksFailed: (names: string) => `Fallaron las verificaciones: ${names}`,
    checksPassed: 'Las verificaciones pasaron',
    changesRequested: (who: string) =>
      who === '' ? 'Se pidieron cambios' : `${who} pidió cambios`,
    approved: (who: string) => (who === '' ? 'Aprobado' : `${who} lo aprobó`),
    newComments: (count: number) =>
      count === 1 ? '1 comentario nuevo' : `${count} comentarios nuevos`,
    conflicts: 'Tiene conflictos con su rama base',
    merged: 'Fusionado',
    closed: 'Cerrado',
    continued: 'Siguió tras restablecerse el límite',
    continueFailed: (error: string) => `No pudo seguir: ${error}`,
  },
});
