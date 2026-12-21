import { defineStrings } from '../../shared/i18n';

/**
 * Words the ship domain writes into a thread: notices about its pull request,
 * the message that wakes the coding tool, and the questions its tools ask.
 * Picked in the language set at the moment they are written.
 */
export const shipStrings = defineStrings({
  en: {
    checksFailed: (number: number, names: string) =>
      `Checks failed on pull request #${number}: ${names}`,
    checksFailedHeld: (number: number, names: string, limit: number) =>
      `Checks failed on pull request #${number}: ${names}. The agent was not woken again: ${limit} automatic messages in a row is the limit until you write.`,
    changesRequested: (number: number, reviewer: string) =>
      `${reviewer} requested changes on pull request #${number}`,
    changesRequestedHeld: (number: number, reviewer: string, limit: number) =>
      `${reviewer} requested changes on pull request #${number}. The agent was not woken again: ${limit} automatic messages in a row is the limit until you write.`,
    someone: 'A reviewer',
    conflicts: (number: number, base: string) =>
      `Pull request #${number} has conflicts with ${base}`,
    newComments: (number: number, count: number) =>
      count === 1
        ? `1 new comment on pull request #${number}`
        : `${count} new comments on pull request #${number}`,
    merged: (number: number) => `Pull request #${number} was merged`,
    closed: (number: number) => `Pull request #${number} was closed without merging`,
    worktreeRemoved: (number: number) =>
      `Pull request #${number} was merged. Its worktree was removed.`,

    notMergedMoved: (number: number) =>
      `Pull request #${number} was not merged: it has new commits`,
    notMergedRefused: (number: number) =>
      `Pull request #${number} was not merged: GitHub refused it`,

    wakeChecks: (number: number, url: string) =>
      `Checks failed on pull request #${number} (${url}). Fix what fails, commit and push to the same branch.`,
    wakeCheck: (name: string) => `Failed: ${name}`,
    wakeReview: (number: number, url: string, reviewer: string) =>
      `${reviewer} requested changes on pull request #${number} (${url}). Make the changes, commit and push to the same branch.`,
    wakeReviewBody: 'The review says:',

    askOpen: (branch: string) => `Open a pull request for ${branch}?`,
    askReply: (number: number) => `Reply to a review comment on pull request #${number}?`,
    allow: 'Allow',
    allowAlways: 'Allow in this thread',
    deny: 'Deny',
  },
  es: {
    checksFailed: (number: number, names: string) =>
      `Fallaron las verificaciones del pull request #${number}: ${names}`,
    checksFailedHeld: (number: number, names: string, limit: number) =>
      `Fallaron las verificaciones del pull request #${number}: ${names}. No se volvió a despertar al agente: el límite es de ${limit} mensajes automáticos seguidos hasta que alguien escriba en el hilo.`,
    changesRequested: (number: number, reviewer: string) =>
      `${reviewer} pidió cambios en el pull request #${number}`,
    changesRequestedHeld: (number: number, reviewer: string, limit: number) =>
      `${reviewer} pidió cambios en el pull request #${number}. No se volvió a despertar al agente: el límite es de ${limit} mensajes automáticos seguidos hasta que alguien escriba en el hilo.`,
    someone: 'Un revisor',
    conflicts: (number: number, base: string) =>
      `El pull request #${number} tiene conflictos con ${base}`,
    newComments: (number: number, count: number) =>
      count === 1
        ? `1 comentario nuevo en el pull request #${number}`
        : `${count} comentarios nuevos en el pull request #${number}`,
    merged: (number: number) => `El pull request #${number} se fusionó`,
    closed: (number: number) => `El pull request #${number} se cerró sin fusionar`,
    worktreeRemoved: (number: number) =>
      `El pull request #${number} se fusionó. Se quitó su worktree.`,

    notMergedMoved: (number: number) =>
      `El pull request #${number} no se fusionó: tiene commits nuevos`,
    notMergedRefused: (number: number) =>
      `El pull request #${number} no se fusionó: GitHub lo rechazó`,

    wakeChecks: (number: number, url: string) =>
      `Fallaron las verificaciones del pull request #${number} (${url}). Arregla lo que falla, haz commit y push a la misma rama.`,
    wakeCheck: (name: string) => `Falló: ${name}`,
    wakeReview: (number: number, url: string, reviewer: string) =>
      `${reviewer} pidió cambios en el pull request #${number} (${url}). Haz los cambios, commit y push a la misma rama.`,
    wakeReviewBody: 'La revisión dice:',

    askOpen: (branch: string) => `¿Abrir un pull request para ${branch}?`,
    askReply: (number: number) =>
      `¿Responder a un comentario de revisión en el pull request #${number}?`,
    allow: 'Permitir',
    allowAlways: 'Permitir en este hilo',
    deny: 'Denegar',
  },
});
