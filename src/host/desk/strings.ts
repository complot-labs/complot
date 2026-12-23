import { defineStrings } from '../../shared/i18n';

/** The few words the desk writes itself; the rest of a notification is the notifications' own. */
export const deskStrings = defineStrings({
  en: {
    openInTerminal: 'This conversation is open in a terminal',
    wentToTerminal: 'Continued in a terminal',
    cameFromTerminal: 'Continues what was said in a terminal',
  },
  es: {
    openInTerminal: 'Esta conversación está abierta en una terminal',
    wentToTerminal: 'Siguió en una terminal',
    cameFromTerminal: 'Sigue lo hablado en una terminal',
  },
});
