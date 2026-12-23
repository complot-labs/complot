import { defineStrings } from '../../shared/i18n';

/**
 * What a notification on the phone says: who, and what kind of thing it is. It can be read on a
 * locked screen: never a word of a conversation, of a file or of a command.
 */
export const pocketStrings = defineStrings({
  en: {
    asksLeave: 'Asks for permission',
    asks: 'Asks you something',
    plan: 'Has a plan to read',
    needs: 'Needs you',
    done: 'Finished',
    failed: 'Stopped on an error',
    news: 'Has news',
    pull: (number: number) => `Pull request #${number}`,
    terminal: 'Terminal',
    computer: 'Complot',
  },
  es: {
    asksLeave: 'Pide permiso',
    asks: 'Tiene una pregunta',
    plan: 'Tiene un plan por leer',
    needs: 'Espera respuesta',
    done: 'Terminó',
    failed: 'Se detuvo por un error',
    news: 'Tiene novedades',
    pull: (number: number) => `Pull request #${number}`,
    terminal: 'Terminal',
    computer: 'Complot',
  },
});
