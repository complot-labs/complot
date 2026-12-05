import { defineStrings } from '../../shared/i18n';

/** Words the limits domain writes itself: what a continuation sends, the hand-off brief, notices. */
export const limitsStrings = defineStrings({
  en: {
    continueText: 'The usage limit has reset. Continue where you left off.',
    continued: 'Sent on after the limit reset',
    continueFailed: (error: string) => `Could not continue after the limit reset: ${error}`,
    threadGone: 'The thread no longer exists',
    handedOff: (tool: string) => `Handed off to ${tool} in a new thread`,
    briefIntro: (from: string) =>
      `I am taking over a task from ${from}, which stopped on its plan limit. Continue the work in this folder.`,
    briefTask: 'The task',
    briefDone: 'What was done so far',
    briefEdited: (path: string, added: number, removed: number) =>
      `Edited ${path} (+${added} −${removed})`,
    briefCommands: (count: number) => (count === 1 ? 'Ran 1 command' : `Ran ${count} commands`),
    briefNothing: 'Nothing was changed yet.',
    briefLast: 'Its last message',
    briefLeft: 'What is left',
    briefQueued: 'Messages that were waiting to be sent',
    briefCheck:
      'The changes above are already on disk. Look at the current state of the files before you continue.',
    unknownTool: 'another tool',
  },
  es: {
    continueText: 'El límite de uso se restableció. Sigue donde lo dejaste.',
    continued: 'Se envió al restablecerse el límite',
    continueFailed: (error: string) => `No se pudo seguir al restablecerse el límite: ${error}`,
    threadGone: 'El hilo ya no existe',
    handedOff: (tool: string) => `Se pasó a ${tool} en un hilo nuevo`,
    briefIntro: (from: string) =>
      `Retomo una tarea de ${from}, que se detuvo en el límite de su plan. Sigue el trabajo en esta carpeta.`,
    briefTask: 'La tarea',
    briefDone: 'Lo hecho hasta ahora',
    briefEdited: (path: string, added: number, removed: number) =>
      `Editó ${path} (+${added} −${removed})`,
    briefCommands: (count: number) =>
      count === 1 ? 'Ejecutó 1 comando' : `Ejecutó ${count} comandos`,
    briefNothing: 'Todavía no se cambió nada.',
    briefLast: 'Su último mensaje',
    briefLeft: 'Lo que falta',
    briefQueued: 'Mensajes que esperaban para enviarse',
    briefCheck:
      'Los cambios de arriba ya están en disco. Mira el estado actual de los archivos antes de seguir.',
    unknownTool: 'otra herramienta',
  },
});
