import { defineStrings } from '../i18n';

/**
 * The words of the messages the app writes to a thread's agent for the person: what is open on
 * its pull request, conflicts to resolve, an operation left half done. They are the one source of
 * the format: `message.ts` writes with them and reads back with them, in every language, so a
 * message written in Spanish is read with the app in English.
 */
export const appMessageStrings = defineStrings({
  en: {
    // Everything open on a pull request, as one message.
    intro: (number: string, url: string) => `This is open on pull request #${number} (${url}).`,
    conflicts: (base: string) =>
      `It has conflicts with ${base}. Bring ${base} into this branch and resolve them, keeping the intent of both sides.`,
    check: (name: string) => `The check “${name}” fails`,
    review: (author: string) => `${author} reviewed it`,
    thread: (author: string, where: string) => `${author} on ${where}`,
    comment: (author: string) => `${author} commented`,
    end: 'Address it, then commit and push to the same branch.',

    // About the thread's own folder.
    resolve:
      'There are unresolved conflicts in this folder. Resolve them, keeping the intent of both sides.',
    resolveIn: (operation: string) =>
      `There is a ${operation} in progress in this folder with unresolved conflicts. Resolve them, keeping the intent of both sides, and finish the ${operation}.`,
    finish: (operation: string) =>
      `There is a ${operation} in progress in this folder with no conflicts left. Check that it is right and finish the ${operation}.`,
    finishLeft:
      'A merge or a rebase was left half done in this worktree. Look at where it stands, resolve what is left keeping the intent of both sides, and finish it with its commit. Do not push.',
    sync: (branch: string, upstream: string) =>
      `The branch ${branch} has diverged from ${upstream}. Bring in the remote commits (rebase or merge), resolve any conflicts, and leave the branch ready to push.`,
    mergeBase: (base: string, files: string) =>
      `Merge the local branch ${base} into this branch and resolve the conflicts, keeping the intent of both sides. They are in ${files}. Commit the merge when it is done. Do not push.`,
  },
  es: {
    intro: (number: string, url: string) =>
      `Esto está pendiente en el pull request #${number} (${url}).`,
    conflicts: (base: string) =>
      `Tiene conflictos con ${base}. Trae ${base} a esta rama y resuélvelos conservando la intención de ambos lados.`,
    check: (name: string) => `La verificación «${name}» falla`,
    review: (author: string) => `${author} lo revisó`,
    thread: (author: string, where: string) => `${author} en ${where}`,
    comment: (author: string) => `${author} comentó`,
    end: 'Atiéndelo, después haz commit y push a la misma rama.',

    resolve:
      'Hay conflictos sin resolver en esta carpeta. Resuélvelos conservando la intención de ambos lados.',
    resolveIn: (operation: string) =>
      `Hay un ${operation} en curso en esta carpeta con conflictos sin resolver. Resuélvelos conservando la intención de ambos lados y termina el ${operation}.`,
    finish: (operation: string) =>
      `Hay un ${operation} en curso en esta carpeta sin conflictos pendientes. Comprueba que esté bien y termina el ${operation}.`,
    finishLeft:
      'Quedó una fusión o un rebase a medias en este worktree. Mira en qué punto está, resuelve lo que falte conservando la intención de los dos lados y termina con su commit. No hagas push.',
    sync: (branch: string, upstream: string) =>
      `La rama ${branch} divergió de ${upstream}. Trae los commits del remoto (rebase o merge), resuelve los conflictos y deja la rama lista para hacer push.`,
    mergeBase: (base: string, files: string) =>
      `Fusiona la rama local ${base} en esta rama y resuelve los conflictos, conservando la intención de los dos lados. Están en ${files}. Al terminar, el commit de la fusión queda hecho y sin push.`,
  },
});

export type AppMessageWords = (typeof appMessageStrings)['en'];
