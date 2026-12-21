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
    carryIntro: (from: string) =>
      `You continue this conversation. Until now it ran on ${from}; from here on it is yours. Below is everything said so far, in order, in the words that were used.`,
    carryHeading: 'The conversation so far',
    carryPerson: 'The person',
    carryYou: 'You',
    carryAgent: (name: string) => `Message from ${name}`,
    carryRoutine: (name: string) => `Routine “${name}”`,
    carryWatch: (name: string) => `Watch “${name}”`,
    carryRoom: (name: string, room: string) => `${name} in ${room}`,
    carryAnswer: 'The person’s answer',
    carryAttached: (names: string) => `Attached earlier (not sent again): ${names}`,
    carrySelection: (path: string, from: number, to: number) => `lines ${from}–${to} of ${path}`,
    carryRan: (command: string) => `Ran \`${command}\``,
    carryRead: (path: string) => `Read ${path}`,
    carrySearched: (query: string) => `Searched “${query}”`,
    carryOpened: (url: string) => `Opened ${url}`,
    carryFailed: ' (failed)',
    carryRefused: ' (refused)',
    carryMore: (count: number) => `… and ${count} more steps`,
    carryAsked: (title: string, answer: string | null) =>
      answer === null ? `Asked: ${title}` : `Asked: ${title} → ${answer}`,
    carryLeftOut: (count: number) =>
      count === 1
        ? '1 earlier exchange is left out here.'
        : `${count} earlier exchanges are left out here.`,
    carryNoRedo:
      'What is above is done: do not redo it. Go on from the new message below, in the same conversation.',
    // Where a Code thread's work stands, before the conversation (`CarryContext`).
    carryWhere: 'Where the work stands',
    carryFolder: (folder: string) => `Folder: ${folder}`,
    carryBranch: (branch: string) => `Branch: ${branch}`,
    carryFiles: 'Files this thread has changed so far, as they are on disk now:',
    carryFileAdded: ' (new)',
    carryFileDeleted: ' (deleted)',
    carryFilesMore: (count: number) =>
      count === 1 ? '… and 1 more file' : `… and ${count} more files`,
    /** One quiet line in a conversation: its tool runs on another account from here. */
    otherAccount: 'Goes on with another account',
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
    carryIntro: (from: string) =>
      `Sigues esta conversación. Hasta ahora fue con ${from}; desde aquí la llevas tú. Abajo está todo lo dicho hasta ahora, en orden y con las palabras que se usaron.`,
    carryHeading: 'La conversación hasta ahora',
    carryPerson: 'La persona',
    carryYou: 'Tú',
    carryAgent: (name: string) => `Mensaje de ${name}`,
    carryRoutine: (name: string) => `Rutina «${name}»`,
    carryWatch: (name: string) => `Vigilancia «${name}»`,
    carryRoom: (name: string, room: string) => `${name} en ${room}`,
    carryAnswer: 'La respuesta de la persona',
    carryAttached: (names: string) => `Adjuntó antes (no se envía de nuevo): ${names}`,
    carrySelection: (path: string, from: number, to: number) => `líneas ${from}–${to} de ${path}`,
    carryRan: (command: string) => `Ejecutó \`${command}\``,
    carryRead: (path: string) => `Leyó ${path}`,
    carrySearched: (query: string) => `Buscó «${query}»`,
    carryOpened: (url: string) => `Abrió ${url}`,
    carryFailed: ' (falló)',
    carryRefused: ' (rechazado)',
    carryMore: (count: number) => `… y ${count} pasos más`,
    carryAsked: (title: string, answer: string | null) =>
      answer === null ? `Preguntó: ${title}` : `Preguntó: ${title} → ${answer}`,
    carryLeftOut: (count: number) =>
      count === 1
        ? 'Aquí se deja fuera 1 intercambio anterior.'
        : `Aquí se dejan fuera ${count} intercambios anteriores.`,
    carryNoRedo:
      'Lo de arriba ya está hecho: no lo repitas. Sigue desde el mensaje nuevo de abajo, en la misma conversación.',
    carryWhere: 'Dónde está el trabajo',
    carryFolder: (folder: string) => `Carpeta: ${folder}`,
    carryBranch: (branch: string) => `Rama: ${branch}`,
    carryFiles: 'Archivos que este hilo cambió hasta ahora, como están ahora en disco:',
    carryFileAdded: ' (nuevo)',
    carryFileDeleted: ' (borrado)',
    carryFilesMore: (count: number) =>
      count === 1 ? '… y 1 archivo más' : `… y ${count} archivos más`,
    otherAccount: 'Sigue con otra cuenta',
  },
});
