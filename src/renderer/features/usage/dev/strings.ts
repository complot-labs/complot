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
    opencode: 'OpenCode reports cost, not plan usage',
    cursor: 'Cursor shows its usage only inside Cursor',
  },
  es: {
    timedOut: 'La herramienta no respondió a tiempo',
    opencode: 'OpenCode informa del costo, no del uso del plan',
    cursor: 'Cursor muestra su uso solo dentro de Cursor',
  },
});

export type UsageDevWords = (typeof usageDevStrings)['en'];
