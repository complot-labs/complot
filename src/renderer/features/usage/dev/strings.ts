import { defineStrings } from '../../../../shared/i18n';

/**
 * What the fixture tools of `#/dev/usage` say about their plan usage: exactly
 * the words their drivers and the engine write in each language
 * (`strings.test.ts` holds them equal), so the page shows nothing the real
 * app would not.
 */
export const usageDevStrings = defineStrings({
  en: {
    // The engine, when a tool's read timed out.
    timedOut: 'The tool did not answer in time',
    opencode: 'OpenCode reports no plan usage over its agent protocol',
    cursor: 'Cursor shows plan usage only inside its own screen, not to the app',
    antigravity:
      'Antigravity tells its plan usage only through its own usage command, which the app does not read yet',
  },
  es: {
    timedOut: 'La herramienta no respondió a tiempo',
    opencode: 'OpenCode no informa del uso del plan por su protocolo de agentes',
    cursor: 'Cursor muestra el uso del plan solo en su propia pantalla, no a la app',
    antigravity:
      'Antigravity indica el uso del plan solo con su propio comando de uso, que la app todavía no lee',
  },
});

export type UsageDevWords = (typeof usageDevStrings)['en'];
