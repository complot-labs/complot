import { defineStrings } from '../../shared/i18n';

/** Words the limits domain writes itself: what a continuation sends, the hand-off brief, notices. */
export const limitsStrings = defineStrings({
  en: {
    continueText: 'The usage limit has reset. Continue where you left off.',
    continued: 'Sent on after the limit reset',
    continueFailed: (error: string) => `Could not continue after the limit reset: ${error}`,
    threadGone: 'The thread no longer exists',
    handedOff: (tool: string) => `Handed off to ${tool} in a new thread`,
    agentMoved: (tool: string) => `Continued on ${tool} in a new conversation`,
    briefIntro: (from: string) =>
      `I am taking over a task from ${from}, which stopped on its plan limit. Continue the work in this folder.`,
    briefIntroSwitch: (from: string) =>
      `This conversation continues here from ${from}. Below is where it stands, in this same folder.`,
    briefIntroAgent: (from: string) =>
      `Until now this conversation ran on ${from}. Below is where it stands; continue from it.`,
    briefWait: 'Say in one line that you have the context, then wait for my next message',
    briefAsked: 'The last request',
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
    agentMoved: (tool: string) => `Sigue con ${tool} en una conversación nueva`,
    briefIntro: (from: string) =>
      `Retomo una tarea de ${from}, que se detuvo en el límite de su plan. Sigue el trabajo en esta carpeta.`,
    briefIntroSwitch: (from: string) =>
      `Esta conversación sigue aquí desde ${from}. Abajo está dónde quedó, en esta misma carpeta.`,
    briefIntroAgent: (from: string) =>
      `Hasta ahora esta conversación fue con ${from}. Abajo está dónde quedó; sigue desde ahí.`,
    briefWait: 'Di en una línea que tienes el contexto y espera mi próximo mensaje',
    briefAsked: 'Lo último que se pidió',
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
