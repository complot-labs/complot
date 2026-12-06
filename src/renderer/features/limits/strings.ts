import { defineStrings } from '../../../shared/i18n';

export const limitStrings = defineStrings({
  en: {
    continueAt: (clock: string) => `Continue at ${clock}`,
    continueAtTip:
      'Sends your queued message, or a short "continue", once the limit resets. Nothing is sent before.',
    continuing: (clock: string) => `Continuing at ${clock}`,
    cancel: 'Cancel',
    switchTo: (model: string) => `Switch to ${model}`,
    switchTip: (model: string) =>
      `The limit is for this model only. The next message goes to ${model}.`,
    handOff: (tool: string) => `Hand off to ${tool}`,
    handOffTip: (tool: string) =>
      `Starts a new thread on ${tool} in the same folder, with a brief of what was done and what is left`,
    scheduled: (clock: string) => `The thread continues at ${clock}`,
    switched: (model: string) => `The next message goes to ${model}`,
    handedOff: (tool: string) => `Handed off to ${tool}`,
    failed: 'That did not work',
    copied: (command: string) => `Copied “${command}”. Run it in a terminal.`,
    openTerminal: 'Open a terminal',
    open: 'Open',
  },
  es: {
    continueAt: (clock: string) => `Continuar a las ${clock}`,
    continueAtTip:
      'Envía el mensaje en cola, o un breve «continúa», cuando el límite se restablezca. Antes no se envía nada.',
    continuing: (clock: string) => `Continuará a las ${clock}`,
    cancel: 'Cancelar',
    switchTo: (model: string) => `Cambiar a ${model}`,
    switchTip: (model: string) =>
      `El límite es solo de este modelo. El próximo mensaje va a ${model}.`,
    handOff: (tool: string) => `Pasar a ${tool}`,
    handOffTip: (tool: string) =>
      `Abre un hilo nuevo en ${tool} en la misma carpeta, con un resumen de lo hecho y lo que falta`,
    scheduled: (clock: string) => `El hilo continuará a las ${clock}`,
    switched: (model: string) => `El próximo mensaje va a ${model}`,
    handedOff: (tool: string) => `Pasado a ${tool}`,
    failed: 'No funcionó',
    copied: (command: string) => `Copiado «${command}». Se ejecuta en una terminal.`,
    openTerminal: 'Abrir una terminal',
    open: 'Abrir',
  },
});
