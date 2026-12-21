import { defineStrings } from '../i18n';

/**
 * The words of the message that hands a turn's failed checks to the thread's agent. They are
 * the one source of its format: `message.ts` writes with them and reads back with them, in
 * every language, so a message written in Spanish is read with the app in English.
 */
export const checksMessageStrings = defineStrings({
  en: {
    intro: (count: number) =>
      count === 1
        ? 'A check of the project fails after the last changes. Fix it without running it again: the app runs it when your turn ends.'
        : `${count} checks of the project fail after the last changes. Fix them without running them again: the app runs them when your turn ends.`,
    failed: (name: string, command: string, code: number | null) =>
      code === null
        ? `${name}: \`${command}\` failed:`
        : `${name}: \`${command}\` failed (exit code ${code}):`,
    slow: (name: string, command: string, minutes: number) =>
      `${name}: \`${command}\` did not finish in ${minutes} min and was stopped. What it printed:`,
    noOutput: 'It printed nothing',
    moreLines: (count: number) => (count === 1 ? '… 1 more line' : `… ${count} more lines`),
  },
  es: {
    intro: (count: number) =>
      count === 1
        ? 'Una verificación del proyecto falla después de los últimos cambios. Hay que corregirla sin volver a ejecutarla: la app la ejecuta al terminar el turno.'
        : `${count} verificaciones del proyecto fallan después de los últimos cambios. Hay que corregirlas sin volver a ejecutarlas: la app las ejecuta al terminar el turno.`,
    failed: (name: string, command: string, code: number | null) =>
      code === null
        ? `${name}: \`${command}\` falló:`
        : `${name}: \`${command}\` falló (código de salida ${code}):`,
    slow: (name: string, command: string, minutes: number) =>
      `${name}: \`${command}\` no terminó en ${minutes} min y se detuvo. Lo que mostró:`,
    noOutput: 'No mostró nada',
    moreLines: (count: number) => (count === 1 ? '… 1 línea más' : `… ${count} líneas más`),
  },
});

export type ChecksMessageWords = (typeof checksMessageStrings)['en'];
