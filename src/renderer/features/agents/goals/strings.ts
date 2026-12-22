import { aLaHora, defineStrings } from '../../../../shared/i18n';

/** The words of a plan of the chief of staff, and of work handed to Code. */
export const goalStrings = defineStrings({
  en: {
    progress: (done: number, total: number) => `${done} of ${total}`,
    done: 'Done',
    stopped: 'Stopped',
    reading: 'Checking results',
    moreActions: 'More',

    // A task's state, at the end of its row
    after: (title: string) => `After ${title}`,
    afterMany: (count: number) => `After ${count} tasks`,
    turn: 'Next in line',
    limit: 'At its plan limit',
    limitUntil: (time: string) => `Resets ${time}`,
    signIn: 'Signed out',
    paused: 'Paused',
    allowFirst: 'Waits for your OK',
    working: 'Working',
    checks: 'Running checks',
    toCheck: 'To check',
    failed: 'Failed',
    skipped: 'Not needed',

    // What the person owes the plan
    askStart: (chief: string, project: string) => `Let ${chief} start threads in ${project}?`,
    allow: 'Allow',
    deny: 'Deny',
    held: (chief: string) => `${chief} could not read the results`,
    readAgain: 'Try again',

    // A task, opened
    openTask: (title: string) => `Show ${title}`,
    doneWhen: 'Done when',
    youAdded: 'You added',
    triedLimited: (name: string) => `${name} was at its plan limit`,
    triedFailed: (name: string) => `${name} could not do it`,
    triedSentBack: 'Sent back',
    triedMoved: (name: string) => `${name} had it before`,
    files: (count: number) => (count === 1 ? '1 file' : `${count} files`),
    noFiles: 'No files changed',
    checksPassed: 'Checks passed',
    checksFailed: 'Checks failed',
    pullRequest: (number: number) => `Pull request #${number}`,

    // Changing it
    open: 'Open',
    say: 'Add a word',
    sayPlaceholder: 'What it should know',
    send: 'Send',
    give: 'Give to',
    stop: 'Stop',
    startAgain: 'Start again',
    stopAll: 'Stop everything',
    addTask: 'Add a task',
    addPlaceholder: 'What needs doing',
    add: 'Add',
    cancel: 'Cancel',
    owner: 'Who does it',
    inCode: (project: string) => `Code · ${project}`,

    // What came of today's work, from the chief's tile
    today: 'Today',

    // Above the message field while the plan is out of sight
    showPlan: (title: string) => `Show ${title}`,
    needsYou: (count: number) => (count === 1 ? '1 needs you' : `${count} need you`),

    // In Code
    startedBy: (name: string) => `Started by ${name}`,

    // The agent's details
    codeSection: 'Code',
    codeOn: 'Starts threads in Code',
    codeRunsOn: 'Runs on',
    codeAsYours: 'As your new threads',
    codeProjects: 'Without asking in',
    codeNoProjects: 'Asks the first time in each project',
    codeAddProject: 'Add a project',

    // Ready teams
    teams: 'Ready teams',
    newTeam: 'New team',
    teamTitle: 'Start a team',
    start: 'Start',
    startTeam: (team: string) => `Start ${team}`,
    chooseProject: 'Project',
    draftShip: (project: string) => `Ship in ${project}: `,
    draftResearch: 'Research and write about ',
    draftRepository: (project: string) => `In ${project}: `,
    draftInbox: 'From my mail and calendar: ',

    // Settings
    settingsAtOnce: 'Tasks at once',
    settingsAtOnceTip: 'How many tasks of its plans work at the same time',
    settingsAtOnceUnit: 'tasks',
  },
  es: {
    progress: (done: number, total: number) => `${done} de ${total}`,
    done: 'Listo',
    stopped: 'Detenido',
    reading: 'Revisando resultados',
    moreActions: 'Más',

    after: (title: string) => `Después de ${title}`,
    afterMany: (count: number) => `Después de ${count} tareas`,
    turn: 'Espera su turno',
    limit: 'En el límite del plan',
    limitUntil: (time: string) => `Se restablece ${aLaHora(time)}`,
    signIn: 'Sesión cerrada',
    paused: 'En pausa',
    allowFirst: 'Espera permiso',
    working: 'Trabajando',
    checks: 'Verificando',
    toCheck: 'Por revisar',
    failed: 'Falló',
    skipped: 'No hace falta',

    askStart: (chief: string, project: string) =>
      `¿Permitir que ${chief} inicie hilos en ${project}?`,
    allow: 'Permitir',
    deny: 'Denegar',
    held: (chief: string) => `${chief} no pudo leer los resultados`,
    readAgain: 'Reintentar',

    openTask: (title: string) => `Ver ${title}`,
    doneWhen: 'Listo cuando',
    youAdded: 'Agregado',
    triedLimited: (name: string) => `${name} estaba en el límite de su plan`,
    triedFailed: (name: string) => `${name} no pudo hacerlo`,
    triedSentBack: 'Devuelta',
    triedMoved: (name: string) => `Antes la tenía ${name}`,
    files: (count: number) => (count === 1 ? '1 archivo' : `${count} archivos`),
    noFiles: 'Sin archivos cambiados',
    checksPassed: 'Verificaciones aprobadas',
    checksFailed: 'Verificaciones fallidas',
    pullRequest: (number: number) => `Pull request #${number}`,

    open: 'Abrir',
    say: 'Agregar algo',
    sayPlaceholder: 'Lo que hay que saber',
    send: 'Enviar',
    give: 'Pasar a',
    stop: 'Detener',
    startAgain: 'Empezar de nuevo',
    stopAll: 'Detener todo',
    addTask: 'Agregar una tarea',
    addPlaceholder: 'Qué hay que hacer',
    add: 'Agregar',
    cancel: 'Cancelar',
    owner: 'Quién la hace',
    inCode: (project: string) => `Código · ${project}`,

    today: 'Hoy',

    showPlan: (title: string) => `Ver ${title}`,
    needsYou: (count: number) => (count === 1 ? '1 pendiente' : `${count} pendientes`),

    startedBy: (name: string) => `Iniciado por ${name}`,

    codeSection: 'Código',
    codeOn: 'Inicia hilos en Código',
    codeRunsOn: 'Trabaja con',
    codeAsYours: 'Como los hilos nuevos',
    codeProjects: 'Sin preguntar en',
    codeNoProjects: 'Pregunta la primera vez en cada proyecto',
    codeAddProject: 'Agregar un proyecto',

    teams: 'Equipos listos',
    newTeam: 'Nuevo equipo',
    teamTitle: 'Iniciar un equipo',
    start: 'Iniciar',
    startTeam: (team: string) => `Iniciar ${team}`,
    chooseProject: 'Proyecto',
    draftShip: (project: string) => `Publicar en ${project}: `,
    draftResearch: 'Investigar y escribir sobre ',
    draftRepository: (project: string) => `En ${project}: `,
    draftInbox: 'De mi correo y calendario: ',

    settingsAtOnce: 'Tareas a la vez',
    settingsAtOnceTip: 'Cuántas tareas de sus planes trabajan al mismo tiempo',
    settingsAtOnceUnit: 'tareas',
  },
});

export type GoalStrings = (typeof goalStrings)['en'];
