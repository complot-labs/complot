import { aLaHora, defineStrings } from '../../../shared/i18n';

/** A clock alone starts with its hour; with a day in front ("Sun 1:43 am") it takes no "at". */
const bare = (clock: string): boolean => /^[0-9]/.test(clock);

export const limitStrings = defineStrings({
  en: {
    continueAt: (clock: string) => (bare(clock) ? `Continue at ${clock}` : `Continue ${clock}`),
    // Beside a notice that already writes when the limit resets: the time is said once.
    continueThen: 'Continue then',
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
    // An agent's conversation goes on in place: nothing is handed anywhere.
    goOnWith: (tool: string) => `Go on with ${tool}`,
    otherAccount: 'Use another account',
    failed: 'That did not work',
    copied: (command: string) => `Copied “${command}”. Run it in a terminal.`,
    openTerminal: 'Open a terminal',
    open: 'Open',
  },
  es: {
    continueAt: (clock: string) => `Continuar ${aLaHora(clock)}`,
    continueThen: 'Continuar a esa hora',
    continueAtTip:
      'Envía el mensaje en cola, o un breve «continúa», cuando el límite se restablezca. Antes no se envía nada.',
    continuing: (clock: string) => `Continuará ${aLaHora(clock)}`,
    cancel: 'Cancelar',
    switchTo: (model: string) => `Cambiar a ${model}`,
    switchTip: (model: string) =>
      `El límite es solo de este modelo. El próximo mensaje va a ${model}.`,
    handOff: (tool: string) => `Pasar a ${tool}`,
    handOffTip: (tool: string) =>
      `Abre un hilo nuevo en ${tool} en la misma carpeta, con un resumen de lo hecho y lo que falta`,
    switched: (model: string) => `El próximo mensaje va a ${model}`,
    handedOff: (tool: string) => `Pasado a ${tool}`,
    goOnWith: (tool: string) => `Seguir con ${tool}`,
    otherAccount: 'Usar otra cuenta',
    failed: 'No funcionó',
    copied: (command: string) => `Copiado «${command}». Se ejecuta en una terminal.`,
    openTerminal: 'Abrir una terminal',
    open: 'Abrir',
  },
});
