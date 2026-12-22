import { defineStrings } from '../../shared/i18n';
import { panelAskTitle } from '../../shared/panel/words';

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
    limitsNotReported: (tool: string) => `${tool} does not report its usage`,
    limitsTimedOut: 'The tool did not answer in time',
    providerUnknown: (id: string) => `There is no tool named "${id}"`,
    providerNotReady: (name: string, reason: string) => `${name} is not ready: ${reason}`,
    forkUnsupported: (name: string) => `${name} cannot branch a conversation`,
    forkTitle: (title: string) => (title === '' ? 'Fork' : `Fork of “${title}”`),
    threadMissing: 'This thread no longer exists',
    requestMissing: 'This request was already answered or cancelled',
    /** The person's message when they have the tool ask again what it asked before the app closed. */
    askAgain: 'Ask again',
    onlyAsk: 'Complot was closed while this waited: it can only be asked again',
    queuedMissing: 'This queued message was already sent or removed',
    invalidChoice: 'That choice is not one the tool offered',
    invalidControl: (label: string, value: string) => `"${value}" is not an option of ${label}`,
    commitSubject: (count: number) => (count === 1 ? 'Update 1 file' : `Update ${count} files`),
    untitled: 'Changes',
    /** One quiet line: the tool lost the conversation and a new session took it over. */
    sessionRenewed: 'Started a new session; the conversation so far was passed on',
    /** What the new session hears first (sent to the tool, never shown). */
    renewedIntro: (from: string) =>
      `I am taking over a conversation that began in an earlier ${from} session, which can no longer be opened. Here is what it covered; the person's new message follows.`,
    renewedLeft: 'Their message before this one',
    renewedMessage: 'The new message',
    /** One quiet line: the conversation goes on with another tool or model from here. */
    nowOn: (what: string) => `Now on ${what}`,
    /** The same, said while a turn runs: the change applies to the next message. */
    nextOn: (what: string) => `From the next message: ${what}`,
    /** A mode that was on (the tool's word for it) and that the model now picked does not have. */
    modeDropped: (mode: string, model: string) => `${mode} is off: ${model} does not have it`,
    /** A request for a side panel page tool (`name`, its input as JSON), titled in words. */
    panelAsk: (name: string, input: string | null) => panelAskTitle(name, input, 'en') ?? name,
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
        ? '1 mensaje espera en la cola, listo para enviar'
        : `${count} mensajes esperan en la cola, listos para enviar`,
    stopped: 'Complot se está cerrando: ya no puede empezar nada nuevo',
    probeTimedOut:
      'La verificación no respondió a tiempo. Se puede reintentar desde Configuración.',
    probeFailed: (detail: string) => `La verificación falló: ${detail}`,
    driverFailed: (detail: string) => `No se pudo cargar esta herramienta: ${detail}`,
    limitsNotReported: (tool: string) => `${tool} no informa de su uso`,
    limitsTimedOut: 'La herramienta no respondió a tiempo',
    providerUnknown: (id: string) => `No hay ninguna herramienta llamada "${id}"`,
    providerNotReady: (name: string, reason: string) => `${name} no está lista: ${reason}`,
    forkUnsupported: (name: string) => `${name} no puede ramificar una conversación`,
    forkTitle: (title: string) => (title === '' ? 'Bifurcación' : `Bifurcación de «${title}»`),
    threadMissing: 'Este hilo ya no existe',
    requestMissing: 'Esta solicitud ya se respondió o se canceló',
    askAgain: 'Volver a preguntar',
    onlyAsk: 'Complot se cerró mientras esto esperaba: solo se puede volver a preguntar',
    queuedMissing: 'Este mensaje en cola ya se envió o se quitó',
    invalidChoice: 'Esa opción no es una de las que ofreció la herramienta',
    invalidControl: (label: string, value: string) => `"${value}" no es una opción de ${label}`,
    commitSubject: (count: number) =>
      count === 1 ? 'Actualiza 1 archivo' : `Actualiza ${count} archivos`,
    untitled: 'Cambios',
    sessionRenewed: 'Se inició una sesión nueva; se pasó la conversación hasta aquí',
    renewedIntro: (from: string) =>
      `Retomo una conversación que empezó en una sesión anterior de ${from}, que ya no se puede abrir. Esto es lo que cubrió; sigue el mensaje nuevo de la persona.`,
    renewedLeft: 'Su mensaje anterior a este',
    renewedMessage: 'El mensaje nuevo',
    nowOn: (what: string) => `Ahora con ${what}`,
    nextOn: (what: string) => `Desde el próximo mensaje: ${what}`,
    modeDropped: (mode: string, model: string) => `${mode} se apagó: ${model} no lo tiene`,
    panelAsk: (name: string, input: string | null) => panelAskTitle(name, input, 'es') ?? name,
  },
});

export type SessionStrings = (typeof sessionStrings)['en'];
