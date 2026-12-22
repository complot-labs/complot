import { defineStrings } from '../../../shared/i18n';

/**
 * The composer's own words. Whatever belongs to a tool (its model names, the
 * nouns and values of its controls, its commands, its reasons) is shown as the
 * tool gives it and never appears here.
 */

/** A note stands alone with its capital and follows a noun without it: "Model · from the next turn". */
const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/** A control's noun in the middle of a sentence: its own word, without the capital it starts with. */
const inside = (noun: string): string => (/^\p{Lu}\p{Lu}/u.test(noun) ? noun : lowerFirst(noun));

export const composerStrings = defineStrings({
  en: {
    placeholder: 'Ask anything',
    message: 'Message',

    add: 'Add',
    attachFiles: 'Attach files',
    attachImage: 'Attach pictures and videos',
    mentionFile: 'Mention a file',
    commands: 'Commands',
    moreControls: 'More settings',

    send: 'Send',
    stop: 'Stop',
    queue: 'Queue',
    steer: 'Steer',
    queueHint: 'Send when this turn ends',
    steerHint: 'Send into the running turn',
    sendOptions: 'Queue or steer',
    sending: 'Sending',

    searchModels: 'Search models',
    noModels: 'No models match',
    recent: 'Recent',
    tools: 'Tools',
    nextTurn: 'From the next turn',
    newSession: 'In a new session',
    withNote: (noun: string, note: string) => `${noun} · ${lowerFirst(note)}`,
    valueOf: (noun: string, value: string) => `${noun}: ${value}`,

    contextDetail: (used: string, window: string, percent: number) =>
      `Context ${used} of ${window} tokens · ${percent} %`,

    confirmTitle: (noun: string, value: string) => `Switch ${inside(noun)} to “${value}”?`,
    confirmBody: (tool: string) =>
      `${tool} will be able to run any command, change or delete any file and use the network without asking you first`,
    confirmAction: (value: string) => `Use “${value}”`,
    noApprovals: (tool: string, reason: string) => `${tool} cannot ask before it acts · ${reason}`,
    actsUnasked: 'Acts without asking',

    noTool: 'No coding tool is set up',
    notInstalled: (tool: string) => `${tool} is not installed`,
    signedOut: (tool: string) => `${tool} is signed out`,
    unsupported: (tool: string) => `This version of ${tool} is not supported`,
    toolError: (tool: string) => `${tool} could not start`,
    signIn: 'Sign in',
    setUp: 'Set up',
    openSettings: 'Open settings',

    files: 'Files and folders',
    searching: 'Searching',
    noFiles: 'No files match',
    noCommands: 'Nothing matches',

    pastedText: 'Pasted text',
    pastedDetail: (chars: string, lines: string) => `${chars} characters · ${lines} lines`,
    expand: 'Expand',
    removeChip: (name: string) => `Remove ${name}`,
    viewPicture: (name: string) => `Open ${name}`,
    file: 'File',
    folder: 'Folder',
    alsoRunOn: (tool: string) => `Also run on ${tool}`,
    editing: 'Editing message',
    stopEditing: 'Stop editing',

    dropHere: 'Drop to attach',
    noImages: (tool: string) => `${tool} cannot take images`,
    noImagesBecause: (tool: string, reason: string) => `${tool} cannot take images · ${reason}`,
    tooLarge: (name: string, megabytes: string) =>
      `“${name}” is larger than ${megabytes} MB, the most an image can be`,
    tooMany: (max: number) => `A message holds up to ${max} attachments`,
    noPath: (name: string) => `“${name}” is not a file on this computer`,
    pasteTooLong: (count: string, max: string) =>
      `That paste has ${count} characters; a message holds ${max}`,
    messageTooLong: (count: string, max: string) =>
      `This message has ${count} characters; it can hold ${max}`,
    imageFailed: (name: string, reason: string) => `“${name}” could not be attached · ${reason}`,
    imageUnreadable: (name: string) => `“${name}” could not be read as a picture`,
    sendFailed: (reason: string) => `The message was not sent · ${reason}`,
    stopFailed: (reason: string) => `The turn could not be stopped · ${reason}`,

    project: 'Project',
    chooseProject: 'Choose a project',
    addFolder: 'Add project',
    filterProjects: 'Filter projects',
    workspace: 'Workspace',
    workspaceRoot: 'Project folder',
    workspaceWorktree: 'New worktree',
    readingFolder: 'Reading the folder…',
    baseBranch: 'Base branch',
    chooseBranch: 'Choose a branch',
    filterBranches: 'Filter branches',
    noProjects: 'No projects yet',
    noBranches: 'No branches',
    listFailed: (reason: string) => `The list could not be read · ${reason}`,
    /** Under the box of a begun conversation: the project opens the folder the thread works in. */
    openFolder: (project: string) => `Open ${project}`,
    /** …and the branch opens the side panel, where its changes are. */
    openPanel: 'Open the side panel',
    closePanel: 'Close the side panel',
    /** Under a begun conversation, once it takes a good part of what the tool can hold. */
    contextWord: (percent: number) => `Context ${percent} %`,

    settingsSection: 'Composer',
    sendKey: 'Send with',
    sendKeyEnter: 'Enter',
    sendKeyShiftEnter: 'Shift+Enter',
  },
  es: {
    placeholder: 'Preguntar cualquier cosa',
    message: 'Mensaje',

    add: 'Agregar',
    attachFiles: 'Adjuntar archivos',
    attachImage: 'Adjuntar imágenes y videos',
    mentionFile: 'Mencionar un archivo',
    commands: 'Comandos',
    moreControls: 'Más opciones',

    send: 'Enviar',
    stop: 'Detener',
    queue: 'Poner en cola',
    steer: 'Intervenir',
    queueHint: 'Enviar cuando termine este turno',
    steerHint: 'Enviar al turno en curso',
    sendOptions: 'Poner en cola o intervenir',
    sending: 'Enviando',

    searchModels: 'Buscar modelos',
    noModels: 'Ningún modelo coincide',
    recent: 'Recientes',
    tools: 'Herramientas',
    nextTurn: 'Desde el próximo turno',
    newSession: 'En una sesión nueva',
    withNote: (noun: string, note: string) => `${noun} · ${lowerFirst(note)}`,
    valueOf: (noun: string, value: string) => `${noun}: ${value}`,

    contextDetail: (used: string, window: string, percent: number) =>
      `Contexto ${used} de ${window} tokens · ${percent} %`,

    confirmTitle: (noun: string, value: string) => `¿Cambiar ${inside(noun)} a «${value}»?`,
    confirmBody: (tool: string) =>
      `${tool} podrá ejecutar cualquier comando, cambiar o eliminar cualquier archivo y usar la red sin preguntar antes`,
    confirmAction: (value: string) => `Usar «${value}»`,
    noApprovals: (tool: string, reason: string) =>
      `${tool} no puede preguntar antes de actuar · ${reason}`,
    actsUnasked: 'Actúa sin preguntar',

    noTool: 'No hay ninguna herramienta de código configurada',
    notInstalled: (tool: string) => `${tool} no está instalado`,
    signedOut: (tool: string) => `${tool} no tiene la sesión iniciada`,
    unsupported: (tool: string) => `Esta versión de ${tool} no es compatible`,
    toolError: (tool: string) => `${tool} no pudo iniciarse`,
    signIn: 'Iniciar sesión',
    setUp: 'Configurar',
    openSettings: 'Abrir configuración',

    files: 'Archivos y carpetas',
    searching: 'Buscando',
    noFiles: 'Ningún archivo coincide',
    noCommands: 'Nada coincide',

    pastedText: 'Texto pegado',
    pastedDetail: (chars: string, lines: string) => `${chars} caracteres · ${lines} líneas`,
    expand: 'Expandir',
    removeChip: (name: string) => `Quitar ${name}`,
    viewPicture: (name: string) => `Abrir ${name}`,
    file: 'Archivo',
    folder: 'Carpeta',
    alsoRunOn: (tool: string) => `Ejecutar también en ${tool}`,
    editing: 'Editando el mensaje',
    stopEditing: 'Dejar de editar',

    dropHere: 'Soltar para adjuntar',
    noImages: (tool: string) => `${tool} no admite imágenes`,
    noImagesBecause: (tool: string, reason: string) => `${tool} no admite imágenes · ${reason}`,
    tooLarge: (name: string, megabytes: string) =>
      `«${name}» supera los ${megabytes} MB, el máximo para una imagen`,
    tooMany: (max: number) => `Un mensaje admite hasta ${max} adjuntos`,
    noPath: (name: string) => `«${name}» no es un archivo de este equipo`,
    pasteTooLong: (count: string, max: string) =>
      `Ese texto tiene ${count} caracteres; un mensaje admite ${max}`,
    messageTooLong: (count: string, max: string) =>
      `Este mensaje tiene ${count} caracteres; admite ${max}`,
    imageFailed: (name: string, reason: string) => `No se pudo adjuntar «${name}» · ${reason}`,
    imageUnreadable: (name: string) => `No se pudo leer «${name}» como imagen`,
    sendFailed: (reason: string) => `El mensaje no se envió · ${reason}`,
    stopFailed: (reason: string) => `No se pudo detener el turno · ${reason}`,

    project: 'Proyecto',
    chooseProject: 'Elegir un proyecto',
    addFolder: 'Agregar proyecto',
    filterProjects: 'Filtrar proyectos',
    workspace: 'Espacio de trabajo',
    workspaceRoot: 'Carpeta del proyecto',
    workspaceWorktree: 'Nuevo worktree',
    readingFolder: 'Leyendo la carpeta…',
    baseBranch: 'Rama base',
    chooseBranch: 'Elegir una rama',
    filterBranches: 'Filtrar ramas',
    noProjects: 'Todavía no hay proyectos',
    noBranches: 'No hay ramas',
    listFailed: (reason: string) => `No se pudo leer la lista · ${reason}`,
    openFolder: (project: string) => `Abrir ${project}`,
    openPanel: 'Abrir el panel lateral',
    closePanel: 'Cerrar el panel lateral',
    contextWord: (percent: number) => `Contexto ${percent} %`,

    settingsSection: 'Editor de mensajes',
    sendKey: 'Enviar con',
    sendKeyEnter: 'Enter',
    sendKeyShiftEnter: 'Shift+Enter',
  },
});
