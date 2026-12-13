import { defineStrings } from '../../shared/i18n';

/**
 * Words the session engine writes itself: notices, reasons and errors that
 * reach the person. Picked in the language set at the moment they are written.
 */
export const sessionStrings = defineStrings({
  en: {
    interrupted: 'Stopped',
    hostRestarted: 'Complot restarted while this turn was running. Send a message to continue.',
    processExited: (detail: string) => `The tool stopped unexpectedly: ${detail}`,
    processExitedClean: 'The tool closed during the turn. Send a message to continue.',
    sendFailed: (detail: string) => `The message could not be sent: ${detail}`,
    openFailed: (detail: string) => `The session could not start: ${detail}`,
    stopTimedOut: 'The tool did not confirm the stop in time; the turn was closed',
    /** Messages typed while it worked wait after a turn that did not finish. */
    queueHeld: (count: number) =>
      count === 1
        ? '1 message waits in the queue. Send it when you are ready.'
        : `${count} messages wait in the queue. Send them when you are ready.`,
    stopped: 'Complot is quitting: nothing new can start now',
    probeTimedOut: 'The check did not answer in time. Try again from Settings.',
    probeFailed: (detail: string) => `The check failed: ${detail}`,
    driverFailed: (detail: string) => `This tool could not be loaded: ${detail}`,
    limitsNotReported: 'This tool does not report plan usage',
    limitsNotYet: 'Usage appears after the first turn with this tool',
    providerUnknown: (id: string) => `There is no tool named "${id}"`,
    providerNotReady: (name: string, reason: string) => `${name} is not ready: ${reason}`,
    forkUnsupported: (name: string) => `${name} cannot branch a conversation`,
    forkTitle: (title: string) => (title === '' ? 'Fork' : `Fork of “${title}”`),
    threadMissing: 'This thread no longer exists',
    requestMissing: 'This request was already answered or cancelled',
    queuedMissing: 'This queued message was already sent or removed',
    invalidChoice: 'That choice is not one the tool offered',
    invalidControl: (label: string, value: string) => `"${value}" is not an option of ${label}`,
    commitSubject: (count: number) => (count === 1 ? 'Update 1 file' : `Update ${count} files`),
    untitled: 'Changes',
  },
  es: {
    interrupted: 'Detenido',
    hostRestarted:
      'Complot se reinició mientras este turno estaba en marcha. Se retoma con un mensaje nuevo.',
    processExited: (detail: string) => `La herramienta se detuvo de forma inesperada: ${detail}`,
    processExitedClean: 'La herramienta se cerró durante el turno. Se retoma con un mensaje nuevo.',
    sendFailed: (detail: string) => `No se pudo enviar el mensaje: ${detail}`,
    openFailed: (detail: string) => `No se pudo iniciar la sesión: ${detail}`,
    stopTimedOut: 'La herramienta no confirmó la detención a tiempo; el turno se cerró',
    queueHeld: (count: number) =>
      count === 1
        ? '1 mensaje espera en la cola. Envíalo cuando quieras.'
        : `${count} mensajes esperan en la cola. Envíalos cuando quieras.`,
    stopped: 'Complot se está cerrando: ya no puede empezar nada nuevo',
    probeTimedOut:
      'La verificación no respondió a tiempo. Se puede reintentar desde Configuración.',
    probeFailed: (detail: string) => `La verificación falló: ${detail}`,
    driverFailed: (detail: string) => `No se pudo cargar esta herramienta: ${detail}`,
    limitsNotReported: 'Esta herramienta no informa del uso del plan',
    limitsNotYet: 'El uso aparece tras el primer turno con esta herramienta',
    providerUnknown: (id: string) => `No hay ninguna herramienta llamada "${id}"`,
    providerNotReady: (name: string, reason: string) => `${name} no está lista: ${reason}`,
    forkUnsupported: (name: string) => `${name} no puede ramificar una conversación`,
    forkTitle: (title: string) => (title === '' ? 'Bifurcación' : `Bifurcación de «${title}»`),
    threadMissing: 'Este hilo ya no existe',
    requestMissing: 'Esta solicitud ya se respondió o se canceló',
    queuedMissing: 'Este mensaje en cola ya se envió o se quitó',
    invalidChoice: 'Esa opción no es una de las que ofreció la herramienta',
    invalidControl: (label: string, value: string) => `"${value}" no es una opción de ${label}`,
    commitSubject: (count: number) =>
      count === 1 ? 'Actualiza 1 archivo' : `Actualiza ${count} archivos`,
    untitled: 'Cambios',
  },
});

export type SessionStrings = (typeof sessionStrings)['en'];
