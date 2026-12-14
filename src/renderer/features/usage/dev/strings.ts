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
    opencode: 'OpenCode does not report its usage',
    cursor: 'Cursor does not report its usage. See it in Cursor.',
    antigravity: 'Antigravity does not report its usage. See it in Antigravity.',
  },
  es: {
    timedOut: 'La herramienta no respondió a tiempo',
    opencode: 'OpenCode no informa de su uso',
    cursor: 'Cursor no informa de su uso. Se puede ver en Cursor.',
    antigravity: 'Antigravity no informa de su uso. Se puede ver en Antigravity.',
  },
});

export type UsageDevWords = (typeof usageDevStrings)['en'];
