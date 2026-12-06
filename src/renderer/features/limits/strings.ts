import { defineStrings } from '../../../shared/i18n';

/** A clock alone starts with its hour; with a day in front ("Sun 1:43 am") it takes no "at". */
const bare = (clock: string): boolean => /^[0-9]/.test(clock);
/** Spanish: "a la 1:44", "a las 2:10". */
const aLas = (clock: string): string => (/^1:/.test(clock) ? 'a la' : 'a las');

export const limitStrings = defineStrings({
  en: {
    continueAt: (clock: string) => (bare(clock) ? `Continue at ${clock}` : `Continue ${clock}`),
    continueAtTip:
      'Sends your queued message, or a short "continue", once the limit resets. Nothing is sent before.',
    continuing: (clock: string) => (bare(clock) ? `Continuing at ${clock}` : `Continuing ${clock}`),
    cancel: 'Cancel',
    switchTo: (model: string) => `Switch to ${model}`,
    switchTip: (model: string) =>
      `The limit is for this model only. The next message goes to ${model}.`,
    handOff: (tool: string) => `Hand off to ${tool}`,
    handOffTip: (tool: string) =>
      `Starts a new thread on ${tool} in the same folder, with a brief of what was done and what is left`,
    switched: (model: string) => `The next message goes to ${model}`,
    handedOff: (tool: string) => `Handed off to ${tool}`,
    failed: 'That did not work',
    copied: (command: string) => `Copied “${command}”. Run it in a terminal.`,
    openTerminal: 'Open a terminal',
    open: 'Open',
  },
  es: {
    continueAt: (clock: string) =>
      bare(clock) ? `Continuar ${aLas(clock)} ${clock}` : `Continuar el ${clock}`,
    continueAtTip:
      'Envía el mensaje en cola, o un breve «continúa», cuando el límite se restablezca. Antes no se envía nada.',
    continuing: (clock: string) =>
      bare(clock) ? `Continuará ${aLas(clock)} ${clock}` : `Continuará el ${clock}`,
    cancel: 'Cancelar',
    switchTo: (model: string) => `Cambiar a ${model}`,
    switchTip: (model: string) =>
      `El límite es solo de este modelo. El próximo mensaje va a ${model}.`,
    handOff: (tool: string) => `Pasar a ${tool}`,
    handOffTip: (tool: string) =>
      `Abre un hilo nuevo en ${tool} en la misma carpeta, con un resumen de lo hecho y lo que falta`,
    switched: (model: string) => `El próximo mensaje va a ${model}`,
    handedOff: (tool: string) => `Pasado a ${tool}`,
    failed: 'No funcionó',
    copied: (command: string) => `Copiado «${command}». Se ejecuta en una terminal.`,
    openTerminal: 'Abrir una terminal',
    open: 'Abrir',
  },
});
