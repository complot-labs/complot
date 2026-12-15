import { defineStrings } from '../../shared/i18n';

/** Words the accounts domain says itself: why a conversation of a removed account cannot go on. */
export const accountsHostStrings = defineStrings({
  en: {
    removed: (tool: string) =>
      `This conversation used a ${tool} account that was removed. It stays here to read.`,
  },
  es: {
    removed: (tool: string) =>
      `Esta conversación usaba una cuenta de ${tool} que se quitó. Sigue aquí para leerla.`,
  },
});
