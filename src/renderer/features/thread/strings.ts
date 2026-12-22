import { aLaHora, defineStrings } from '../../../shared/i18n';

/**
 * Words the thread says by itself. Anything a tool reports (its tool names,
 * model names, the labels of its choices, the text of its notices) is shown
 * as the tool wrote it and never passes through here.
 */
export const threadStrings = defineStrings({
  en: {
    conversation: 'Conversation',
    jumpToLatest: 'Jump to latest',
    // The map of the scroll at the column's left edge, and a tick of a message without words.
    messagesMap: 'Your messages',
    yourMessage: 'Your message',
    loadingEarlier: 'Loading earlier messages',

    working: 'Working',
    thinking: 'Thinking',
    writing: 'Writing',
    thought: 'Thought',
    thoughtFor: (time: string) => `Thought for ${time}`,
    steps: (count: number) => (count === 1 ? '1 step' : `${count} steps`),
    plan: 'Plan',
    planProgress: (done: number, total: number) => `${done} of ${total}`,
    tasks: 'Tasks',
    tasksOf: (done: number, total: number) =>
      `${done} of ${total} ${total === 1 ? 'task' : 'tasks'}`,
    tasksShort: (done: number, total: number) =>
      `${done}/${total} ${total === 1 ? 'task' : 'tasks'}`,
    subagents: 'Sub-agents',
    subagentsWorking: (count: number) =>
      count === 1 ? '1 sub-agent working' : `${count} sub-agents working`,
    // The chip of the sub-agents at work, beside the status: its own words, never "Working" again.
    subagentsCount: (count: number) => (count === 1 ? '1 sub-agent' : `${count} sub-agents`),
    // A conversation carried over from another tool: the brief the app wrote, folded behind it.
    continuedFrom: (tool: string) => `Continued from ${tool}`,
    // Over a message an agent wrote in a thread it started.
    messageFrom: (name: string) => `From ${name}`,
    mainChat: 'Main chat',
    subagentTask: 'Task',
    subagentResult: 'Result',
    stepDone: 'Done',
    stepActive: 'In progress',
    stepPending: 'Not started',
    denied: 'Denied',
    failed: 'Failed',
    stopped: 'Stopped',
    exitCode: (code: number) => `Exit ${code}`,
    matches: (count: number) => (count === 1 ? '1 match' : `${count} matches`),
    noOutput: 'No output',
    copyOutput: 'Copy output',
    copyCommand: 'Copy command',
    earlierLines: (count: number) => (count === 1 ? '1 earlier line' : `${count} earlier lines`),
    earlierOutputCut: 'Earlier output was cut',
    showAllOutput: 'Show all output',
    openInChanges: 'Open in changes',
    noPatch: 'The tool gave no diff for this edit',
    input: 'Input',
    output: 'Output',
    inFolder: (path: string) => `In ${path}`,
    tookTime: (time: string) => `Took ${time}`,
    stillRunning: 'Still running',
    openFile: 'Open file',
    openLink: 'Open in the browser',
    details: 'Details',

    copyCode: 'Copy code',
    wrapLines: 'Wrap lines',
    showAllLines: (count: number) => `Show all ${count} lines`,
    showLess: 'Show less',
    showMore: 'Show more',
    moreFields: (count: number) => (count === 1 ? '1 more' : `${count} more`),
    imageUnavailable: 'Image not available',
    closeViewer: 'Close',

    copyMessage: 'Copy message',
    editMessage: 'Edit message',
    lineRange: (start: number, end: number) =>
      start === end ? `Line ${start}` : `Lines ${start}\u2013${end}`,
    removedLineRange: (start: number, end: number) =>
      start === end ? `Removed line ${start}` : `Removed lines ${start}\u2013${end}`,

    requestAllowed: 'Allowed',
    requestDenied: 'Denied',
    requestAnswered: 'Answered',
    requestCancelled: 'Cancelled',
    // The tool closed its own request while it went on: nobody answered it.
    requestUnanswered: 'Closed by the tool, not answered',
    /** What was asked when the app closed, once the person let it go or had it asked again. */
    requestLapsed: 'Not answered',
    /** On the card of what was asked when the app closed. */
    closedMeanwhile: 'Complot was closed meanwhile',
    askAgain: 'Ask again',
    dismissAsk: 'Dismiss',
    sendAnswer: 'Send answer',
    ownAnswer: 'Something else',
    typeAnswer: 'Type your answer',
    secretAnswer: 'Hidden as you type',
    showSecret: 'Show',
    hideSecret: 'Hide',
    insteadPlaceholder: 'Or say what to do instead',
    /** The quiet way from an approval to where the level of asking is set. */
    openLevel: 'Permission',
    needsYou: 'Needs you',

    files: (count: number) => (count === 1 ? '1 file' : `${count} files`),
    openTurnChanges: 'Open the changes of this turn',
    copyAnswer: 'Copy answer',
    forkHere: 'Fork from here',
    turnFailed: 'Failed',
    turnInterrupted: 'Stopped',
    retry: 'Retry',

    notices: (count: number) => (count === 1 ? '1 notice' : `${count} notices`),
    pullNumber: (number: string) => `Pull request #${number}`,
    pullChecksFailed: 'checks failed',
    pullConflicts: 'conflicts',
    pullChangesRequested: 'changes requested',
    pullNotMerged: 'not merged',
    pullComments: 'new comments',
    resets: (time: string) => `resets ${time}`,
    youRunIt: (command: string) => `You run it in a terminal: ${command}`,

    statusWaiting: 'Waiting for you',
    statusQueued: (count: number) => `${count} queued`,
    stop: 'Stop',
    queuedMessages: 'Queued messages',
    editQueued: 'Edit',
    removeQueued: 'Remove',
    sendQueuedNow: 'Send now',
    /** While messages wait for the agent's turn: when they go. */
    queueSendsWhen: (name: string, _count: number) => `Sends when ${name} finishes`,
    /** After a turn that did not finish: what waits, said once, beside the control that sends it. */
    queueHeld: (count: number) => (count === 1 ? '1 message held' : `${count} messages held`),
    sendHeld: 'Send',

    greeting: 'What are we building?',
    /** A new thread's question, naming the project its first message goes to. */
    greetingIn: (project: string) => `What are we building in ${project}?`,
    /** A new thread without a project: a conversation without a folder. */
    greetingFree: 'Where do we start?',
    suggestions: 'Suggestions',
  },
  es: {
    conversation: 'Conversación',
    jumpToLatest: 'Ir a lo último',
    messagesMap: 'Mensajes enviados',
    yourMessage: 'Mensaje enviado',
    loadingEarlier: 'Cargando mensajes anteriores',

    working: 'Trabajando',
    thinking: 'Pensando',
    writing: 'Escribiendo',
    thought: 'Pensó',
    thoughtFor: (time: string) => `Pensó ${time}`,
    steps: (count: number) => (count === 1 ? '1 paso' : `${count} pasos`),
    plan: 'Plan',
    planProgress: (done: number, total: number) => `${done} de ${total}`,
    tasks: 'Tareas',
    tasksOf: (done: number, total: number) =>
      `${done} de ${total} ${total === 1 ? 'tarea' : 'tareas'}`,
    tasksShort: (done: number, total: number) =>
      `${done}/${total} ${total === 1 ? 'tarea' : 'tareas'}`,
    subagents: 'Subagentes',
    subagentsWorking: (count: number) =>
      count === 1 ? '1 subagente trabajando' : `${count} subagentes trabajando`,
    subagentsCount: (count: number) => (count === 1 ? '1 subagente' : `${count} subagentes`),
    continuedFrom: (tool: string) => `Continúa desde ${tool}`,
    messageFrom: (name: string) => `De ${name}`,
    mainChat: 'Chat principal',
    subagentTask: 'Encargo',
    subagentResult: 'Resultado',
    stepDone: 'Hecho',
    stepActive: 'En curso',
    stepPending: 'Sin empezar',
    denied: 'Denegado',
    failed: 'Falló',
    stopped: 'Detenido',
    exitCode: (code: number) => `Salida ${code}`,
    matches: (count: number) => (count === 1 ? '1 coincidencia' : `${count} coincidencias`),
    noOutput: 'Sin salida',
    copyOutput: 'Copiar salida',
    copyCommand: 'Copiar comando',
    earlierLines: (count: number) =>
      count === 1 ? '1 línea anterior' : `${count} líneas anteriores`,
    earlierOutputCut: 'Se recortó la salida anterior',
    showAllOutput: 'Mostrar toda la salida',
    openInChanges: 'Abrir en cambios',
    noPatch: 'La herramienta no entregó el diff de esta edición',
    input: 'Entrada',
    output: 'Salida',
    inFolder: (path: string) => `En ${path}`,
    tookTime: (time: string) => `Tardó ${time}`,
    stillRunning: 'Sigue en curso',
    openFile: 'Abrir archivo',
    openLink: 'Abrir en el navegador',
    details: 'Detalles',

    copyCode: 'Copiar código',
    wrapLines: 'Ajustar líneas',
    showAllLines: (count: number) => `Mostrar las ${count} líneas`,
    showLess: 'Mostrar menos',
    showMore: 'Mostrar más',
    moreFields: (count: number) => (count === 1 ? '1 más' : `${count} más`),
    imageUnavailable: 'Imagen no disponible',
    closeViewer: 'Cerrar',

    copyMessage: 'Copiar mensaje',
    editMessage: 'Editar mensaje',
    lineRange: (start: number, end: number) =>
      start === end ? `Línea ${start}` : `Líneas ${start}\u2013${end}`,
    removedLineRange: (start: number, end: number) =>
      start === end ? `Línea quitada ${start}` : `Líneas quitadas ${start}\u2013${end}`,

    requestAllowed: 'Permitido',
    requestDenied: 'Denegado',
    requestAnswered: 'Respondido',
    requestCancelled: 'Cancelado',
    requestUnanswered: 'Cerrado por la herramienta, sin respuesta',
    requestLapsed: 'Sin respuesta',
    closedMeanwhile: 'Complot se cerró mientras tanto',
    askAgain: 'Volver a preguntar',
    dismissAsk: 'Descartar',
    sendAnswer: 'Enviar respuesta',
    ownAnswer: 'Otra respuesta',
    typeAnswer: 'Escribir una respuesta',
    secretAnswer: 'Oculto al escribir',
    showSecret: 'Mostrar',
    hideSecret: 'Ocultar',
    insteadPlaceholder: 'O decir qué hacer en su lugar',
    openLevel: 'Permiso',
    needsYou: 'Requiere atención',

    files: (count: number) => (count === 1 ? '1 archivo' : `${count} archivos`),
    openTurnChanges: 'Abrir los cambios de este turno',
    copyAnswer: 'Copiar respuesta',
    forkHere: 'Bifurcar desde aquí',
    turnFailed: 'Falló',
    turnInterrupted: 'Detenido',
    retry: 'Reintentar',

    notices: (count: number) => (count === 1 ? '1 aviso' : `${count} avisos`),
    pullNumber: (number: string) => `Pull request #${number}`,
    pullChecksFailed: 'fallaron verificaciones',
    pullConflicts: 'hay conflictos',
    pullChangesRequested: 'se pidieron cambios',
    pullNotMerged: 'no se fusionó',
    pullComments: 'comentarios nuevos',
    resets: (time: string) => `se restablece ${aLaHora(time)}`,
    youRunIt: (command: string) => `Se ejecuta a mano en una terminal: ${command}`,

    statusWaiting: 'Espera respuesta',
    statusQueued: (count: number) => `${count} en cola`,
    stop: 'Detener',
    queuedMessages: 'Mensajes en cola',
    editQueued: 'Editar',
    removeQueued: 'Quitar',
    sendQueuedNow: 'Enviar ahora',
    queueSendsWhen: (name: string, count: number) =>
      count === 1 ? `Se envía cuando ${name} termine` : `Se envían cuando ${name} termine`,
    queueHeld: (count: number) =>
      count === 1 ? '1 mensaje retenido' : `${count} mensajes retenidos`,
    sendHeld: 'Enviar',

    greeting: '¿Qué construimos?',
    greetingIn: (project: string) => `¿Qué construimos en ${project}?`,
    greetingFree: '¿Por dónde empezamos?',
    suggestions: 'Sugerencias',
  },
});

/** The thread's words in one language, as `useStrings(threadStrings)` returns them. */
export type ThreadStrings = (typeof threadStrings)['en'];
