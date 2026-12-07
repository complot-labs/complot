import { defineStrings } from '../../../../shared/i18n';

/**
 * What the fixture tools of `#/dev/settings` say, in the words their drivers write in each
 * language (each driver's `strings.ts`, and `src/host/sessions/strings.ts`): a page
 * walked in Spanish shows no English the real app would not show.
 */
export const settingsDevStrings = defineStrings({
  en: {
    signedOut: (tool: string) =>
      `${tool} is not signed in. Run its login command in a terminal, then check again.`,
    noAnswer: (tool: string) => `${tool} did not answer: exit code 2`,
    notInstalled: (tool: string) => `${tool} is not installed. Install it, then check again.`,
    usageLater: 'Usage appears after the first turn with this tool',
  },
  es: {
    signedOut: (tool: string) =>
      `${tool} no tiene sesión iniciada. Ejecutar su comando de inicio de sesión en una terminal y volver a verificar.`,
    noAnswer: (tool: string) => `${tool} no respondió: código de salida 2`,
    notInstalled: (tool: string) => `${tool} no está instalado. Instalarlo y volver a verificar.`,
    usageLater: 'El uso aparece tras el primer turno con esta herramienta',
  },
});

export type SettingsDevWords = (typeof settingsDevStrings)['en'];
