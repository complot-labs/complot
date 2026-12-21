import { defineStrings } from '../../shared/i18n';

/**
 * What this domain writes into a thread: the message that hands a failure to the agent, written
 * the way a person writes it. Picked in the language set at the moment it is written.
 */
export const checksHostStrings = defineStrings({
  en: {
    intro: (count: number) =>
      count === 1
        ? 'A check of the project fails after the last changes. Fix it, then run it again to be sure:'
        : `${count} checks of the project fail after the last changes. Fix them, then run them again to be sure:`,
    failed: (command: string, code: number | null) =>
      code === null ? `\`${command}\` failed:` : `\`${command}\` failed (exit code ${code}):`,
    slow: (command: string, minutes: number) =>
      `\`${command}\` did not finish in ${minutes} min and was stopped. What it printed:`,
    noOutput: '(it printed nothing)',
    moreLines: (count: number) => (count === 1 ? '… 1 more line' : `… ${count} more lines`),
    dropped: (count: number) => `[… ${count} characters …]`,
  },
  es: {
    intro: (count: number) =>
      count === 1
        ? 'Una verificación del proyecto falla después de los últimos cambios. Hay que corregirla y volver a correrla para confirmar:'
        : `${count} verificaciones del proyecto fallan después de los últimos cambios. Hay que corregirlas y volver a correrlas para confirmar:`,
    failed: (command: string, code: number | null) =>
      code === null ? `\`${command}\` falló:` : `\`${command}\` falló (código de salida ${code}):`,
    slow: (command: string, minutes: number) =>
      `\`${command}\` no terminó en ${minutes} min y se detuvo. Lo que mostró:`,
    noOutput: '(no mostró nada)',
    moreLines: (count: number) => (count === 1 ? '… 1 línea más' : `… ${count} líneas más`),
    dropped: (count: number) => `[… ${count} caracteres …]`,
  },
});

export type ChecksHostWords = (typeof checksHostStrings)['en'];
