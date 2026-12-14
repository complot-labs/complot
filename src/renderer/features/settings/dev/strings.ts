import { defineStrings } from '../../../../shared/i18n';

/**
 * What the fixture tools of `#/dev/settings` say: exactly the words their drivers write in each
 * language (each driver's `strings.ts`; `strings.test.ts` holds them equal), so a page walked in
 * either language shows nothing the real app would not show. A failed check's detail is the
 * process's own words, which no driver translates.
 */
export const settingsDevStrings = defineStrings({
  en: {
    // OpenCode, signed out: its driver's words name its login command.
    signedOut:
      'OpenCode has no model it can use. Run opencode auth login in a terminal, then check again.',
    // Antigravity, when its check ends before it answers.
    noAnswer: 'Antigravity did not answer: exit code 2',
    // Cursor, not installed.
    notInstalled: "Cursor's terminal agent is not installed. Install it, then check again.",
    // Codex, when its usage was not read again: the engine's words for a read that timed out.
    usageTimedOut: 'The tool did not answer in time',
  },
  es: {
    signedOut:
      'OpenCode no tiene ningún modelo que pueda usar. Ejecutar opencode auth login en una terminal y volver a verificar.',
    noAnswer: 'Antigravity no respondió: código de salida 2',
    notInstalled:
      'El agente de terminal de Cursor no está instalado. Instalarlo y volver a verificar.',
    usageTimedOut: 'La herramienta no respondió a tiempo',
  },
});

export type SettingsDevWords = (typeof settingsDevStrings)['en'];
