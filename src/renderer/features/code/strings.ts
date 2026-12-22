import { defineStrings } from '../../../shared/i18n';

/**
 * The Code section's own words. What a tool reports (model names, effort
 * levels, access modes, its notices) is shown as the tool wrote it and never
 * passes through here.
 */
export const codeStrings = defineStrings({
  en: {
    threads: 'Threads',
    newThread: 'New thread',
    newThreadIn: (project: string) => `New thread in ${project}`,
    newThreadNoProject: 'New thread, no project',
    newScratch: 'New thread, no project',
    search: 'Search',
    searchPlaceholder: 'Search threads and projects',
    noResults: 'Nothing matches',
    needsYou: 'Needs you',
    working: 'Working',
    failed: 'Failed',
    projects: 'Projects',
    noProject: 'No project',
    addProject: 'Add project',
    filter: 'Filter',
    showArchived: 'Show archived',
    archived: 'Archived',
    threadsArchived: (count: number) => `${count} threads archived`,
    emptyProjects: 'No projects yet',
    noThreadsHere: 'No threads yet',
    onlyArchived: 'Show the archived threads',
    more: 'More',
    rename: 'Rename',
    pin: 'Pin',
    unpin: 'Unpin',
    markUnread: 'Mark as unread',
    markRead: 'Mark as read',
    copyBranch: 'Copy branch name',
    openFolder: 'Open folder',
    openInEditor: 'Open in editor',
    archive: 'Archive',
    restore: 'Restore',
    delete: 'Delete',
    archiveCount: (count: number) => `Archive ${count} threads`,
    deleteCount: (count: number) => `Delete ${count} threads`,
    removeProject: 'Remove',
    folderMissing: 'The folder is missing',
    collapse: 'Collapse',
    expand: 'Expand',
    dropFolder: 'Drop a folder to add it as a project',
    copied: 'Copied',
    unread: 'Unread',
    /** How a thread's pull request stands, at the end of its row, beside its glyph: a word, short. */
    pullConflicts: 'Conflicts',
    pullFailed: 'Checks failed',
    pullChanges: 'Changes asked',
    pullReady: 'Ready',
    pullMerged: 'Merged',
    /** In the row's tip, where there is room for more than a word. */
    pullOpen: 'Pull request open',
    pullDraft: 'Draft pull request',
    pullClosed: 'Pull request closed',
    pullRequest: 'Pull request',

    deleteThreadTitle: (title: string) => `Delete the thread “${title}”?`,
    deleteThreadsTitle: (count: number) => `Delete ${count} threads?`,
    deleteLost: (threads: number, worktrees: number, files: number) => {
      const what = threads === 1 ? 'The conversation' : 'The conversations';
      const trees =
        worktrees === 0
          ? ''
          : worktrees === 1
            ? ' and its worktree'
            : ` and ${worktrees} worktrees`;
      const lost =
        files === 0
          ? ''
          : files === 1
            ? ', with 1 uncommitted file'
            : `, with ${files} uncommitted files`;
      return `${what}${trees} ${threads === 1 && worktrees === 0 ? 'is' : 'are'} deleted${lost}. This cannot be undone.`;
    },
    removeProjectTitle: (name: string) => `Remove the project “${name}”?`,
    removeProjectKeeps: 'The folder and its files stay where they are',
    removeProjectLost: (threads: number, worktrees: number, files: number) => {
      const count = threads === 1 ? 'Its thread is' : `Its ${threads} threads are`;
      const trees =
        worktrees === 0
          ? ''
          : worktrees === 1
            ? ', with 1 worktree'
            : `, with ${worktrees} worktrees`;
      const lost =
        files === 0
          ? ''
          : files === 1
            ? ' and 1 uncommitted file'
            : ` and ${files} uncommitted files`;
      return `The folder and its files stay where they are. ${count} deleted${trees}${lost}.`;
    },
    remove: 'Remove',
    /** Under what a deletion takes with it, while the worktrees are read. */
    checkingFiles: 'Checking for uncommitted files…',
    /** The same line once they are read: what is lost with the worktrees that go. */
    uncommittedLost: (files: number, worktrees: number) => {
      const them = worktrees === 1 ? 'it' : 'them';
      if (files === 0) {
        return worktrees === 1 ? 'It holds no uncommitted files' : 'They hold no uncommitted files';
      }
      return files === 1
        ? `1 uncommitted file is lost with ${them}`
        : `${files} uncommitted files are lost with ${them}`;
    },
    /** In place of the count, or after it: worktrees git cannot read, so what they hold is not known. */
    uncommittedUnknown: (worktrees: number) =>
      worktrees === 1
        ? 'One worktree could not be read: it may hold uncommitted files'
        : `${worktrees} worktrees could not be read: they may hold uncommitted files`,
    /** A deleted thread's folder that something still held: said once, with the folder named before it. */
    folderLeft: 'This folder could not be deleted',
    showFolder: 'Show',

    notAFolder: 'That is not a folder',
    projectExists: 'That folder is already a project',
    noTool: 'No coding tool is ready. Connect one in Settings.',
    chooseWorkspaceFirst: 'Choose where this thread runs first',
    fileNotFound: (path: string) => `${path} was not found`,
    commandCopied: 'Command copied. Run it in a terminal.',
    filesPutBack: (count: number) => (count === 1 ? '1 file put back' : `${count} files put back`),
    undo: 'Undo',
    redo: 'Redo',
    /** After a redo: the changes an undo took away are in the files again. */
    changesBack: (count: number) =>
      count === 0
        ? 'The changes are in the files already'
        : count === 1
          ? 'Changes back in 1 file'
          : `Changes back in ${count} files`,
    // Every file was already put back by hand: there is nothing left to undo.
    nothingToUndo: 'The files are already as before the turn',
    stopBeforeUndo: 'Stop the turn before undoing its changes',
    folderAtWork: 'Another thread is working in this folder',
    couldNot: (reason: string) => `That did not work: ${reason}`,
    /** On the line of a tool's setup left for later: the tool asks again before the next message. */
    setupAgain: 'Ask again',
    setupNothing: 'Nothing to set up now',

    noPackages: 'The dependencies of this project are not installed here',
    installPackages: 'Install dependencies',
    installingPackages: 'Installing dependencies',
    installFailed: 'The install did not finish',
    showInstall: 'Show terminal',
    stepFetch: 'Fetching the base branch',
    stepWorktree: 'Making your copy of the project',
    stepFiles: 'Copying environment files',
    stepFilesChosen: 'Copying the files you chose',
    stepChanges: 'Bringing your uncommitted changes',
    stepSetup: 'Running the setup script',
    stepTool: (tool: string) => `Starting ${tool}`,
    runningSetup: 'Running the setup script…',
    output: 'Output',
    startNow: 'Start now',
    stop: 'Stop',
    tryAgain: 'Try again',
    startInFolder: 'Use the project folder',
    prepInterrupted: 'The app closed while the worktree was being created',
    prepCancelled: 'The worktree was not created',
    prepFolderMissing: 'The worktree of this thread was removed',
    prepBaseMissing: 'The base branch was not found',
    prepNoCommit: 'This project has no commit yet, so there is nothing to copy',
    prepBusy: 'The repository was busy with another action',
    prepNoRemote: 'The repository has no remote to fetch from',
    prepFailed: 'The worktree could not be created',
    prepNotSent: (reason: string) => `The message was not sent · ${reason}`,

    /** After a thread's name, on the new-thread screen: why it is offered. */
    stepChanged: 'Changes to review',
    stepLast: 'Last thread',
    reviewChanges: (project: string) => `Review the changes in ${project}`,
    reviewPrompt:
      'Review the uncommitted changes in this project. Say what they do and point out anything that looks wrong.',

    forkThread: 'Fork this thread',
    // The named act: a new thread on another tool, opened with a brief of this one.
    handOffTo: (tool: string) => `Hand off to ${tool} in a new thread`,
    archiveThread: 'Archive this thread',
    earlierSessions: 'Earlier sessions',
    noEarlierSessions: 'No earlier sessions in this project',
    untitledSession: 'Untitled session',
    earlierFailed: 'The sessions could not be read',

    turnChanges: 'Changes in this turn',
    noTurnChanges: 'This turn changed no files',
    undoChanges: 'Undo changes',
    undoTurnTitle: 'Undo the file changes of this turn?',
    undoTurnBody: (count: number) =>
      count === 1
        ? '1 file goes back to how it was before the turn'
        : `${count} files go back to how they were before the turn`,
    restoreFilesTitle: 'Put the files back too?',
    restoreFilesBody: (count: number) =>
      count === 1
        ? 'Since this message 1 file changed. It can go back to how it was before it.'
        : `Since this message ${count} files changed. They can go back to how they were before it.`,
    restoreFiles: 'Put files back',
    keepFiles: 'Keep files',
    close: 'Close',

    focusComposer: 'Focus the message box',
    stopTurn: 'Stop the turn',
    nextThread: 'Next thread',
    previousThread: 'Previous thread',
    goToThread: (position: number) => `Go to thread ${position}`,
    searchThreads: 'Search threads',
    groupCode: 'Code',
    groupThreads: 'Threads',
    groupTool: 'This thread',
    setControl: (control: string, value: string) => `${control} → ${value}`,
  },
  es: {
    threads: 'Hilos',
    newThread: 'Nuevo hilo',
    newThreadIn: (project: string) => `Nuevo hilo en ${project}`,
    newThreadNoProject: 'Nuevo hilo sin proyecto',
    newScratch: 'Nuevo hilo sin proyecto',
    search: 'Buscar',
    searchPlaceholder: 'Buscar hilos y proyectos',
    noResults: 'Nada coincide',
    needsYou: 'Requiere atención',
    working: 'Trabajando',
    failed: 'Falló',
    projects: 'Proyectos',
    noProject: 'Sin proyecto',
    addProject: 'Agregar proyecto',
    filter: 'Filtrar',
    showArchived: 'Mostrar archivados',
    archived: 'Archivado',
    threadsArchived: (count: number) => `${count} hilos archivados`,
    emptyProjects: 'Todavía no hay proyectos',
    noThreadsHere: 'Todavía no hay hilos',
    onlyArchived: 'Mostrar los hilos archivados',
    more: 'Más',
    rename: 'Renombrar',
    pin: 'Fijar',
    unpin: 'Desfijar',
    markUnread: 'Marcar como no leído',
    markRead: 'Marcar como leído',
    copyBranch: 'Copiar nombre de la rama',
    openFolder: 'Abrir carpeta',
    openInEditor: 'Abrir en el editor',
    archive: 'Archivar',
    restore: 'Restaurar',
    delete: 'Eliminar',
    archiveCount: (count: number) => `Archivar ${count} hilos`,
    deleteCount: (count: number) => `Eliminar ${count} hilos`,
    removeProject: 'Quitar',
    folderMissing: 'Falta la carpeta',
    collapse: 'Contraer',
    expand: 'Expandir',
    dropFolder: 'Soltar una carpeta para agregarla como proyecto',
    copied: 'Copiado',
    unread: 'No leído',
    pullConflicts: 'Conflictos',
    pullFailed: 'Verificación fallida',
    pullChanges: 'Cambios pedidos',
    pullReady: 'Listo',
    pullMerged: 'Fusionado',
    pullOpen: 'Pull request abierto',
    pullDraft: 'Pull request en borrador',
    pullClosed: 'Pull request cerrado',
    pullRequest: 'Pull request',

    deleteThreadTitle: (title: string) => `¿Eliminar el hilo «${title}»?`,
    deleteThreadsTitle: (count: number) => `¿Eliminar ${count} hilos?`,
    deleteLost: (threads: number, worktrees: number, files: number) => {
      const what = threads === 1 ? 'La conversación' : 'Las conversaciones';
      const trees =
        worktrees === 0 ? '' : worktrees === 1 ? ' y su worktree' : ` y ${worktrees} worktrees`;
      const lost =
        files === 0
          ? ''
          : files === 1
            ? ', con 1 archivo sin commit'
            : `, con ${files} archivos sin commit`;
      return `${what}${trees} se ${threads === 1 && worktrees === 0 ? 'elimina' : 'eliminan'}${lost}. No se puede deshacer.`;
    },
    removeProjectTitle: (name: string) => `¿Quitar el proyecto «${name}»?`,
    removeProjectKeeps: 'La carpeta y sus archivos se quedan donde están',
    removeProjectLost: (threads: number, worktrees: number, files: number) => {
      const count = threads === 1 ? 'Su hilo se elimina' : `Sus ${threads} hilos se eliminan`;
      const trees =
        worktrees === 0
          ? ''
          : worktrees === 1
            ? ', con 1 worktree'
            : `, con ${worktrees} worktrees`;
      const lost =
        files === 0
          ? ''
          : files === 1
            ? ' y 1 archivo sin commit'
            : ` y ${files} archivos sin commit`;
      return `La carpeta y sus archivos se quedan donde están. ${count}${trees}${lost}.`;
    },
    remove: 'Quitar',
    checkingFiles: 'Buscando archivos sin commit…',
    uncommittedLost: (files: number, worktrees: number) => {
      if (files === 0) {
        return worktrees === 1 ? 'No tiene archivos sin commit' : 'No tienen archivos sin commit';
      }
      return files === 1
        ? 'Se pierde 1 archivo sin commit'
        : `Se pierden ${files} archivos sin commit`;
    },
    uncommittedUnknown: (worktrees: number) =>
      worktrees === 1
        ? 'No se pudo leer un worktree: puede tener archivos sin commit'
        : `No se pudieron leer ${worktrees} worktrees: pueden tener archivos sin commit`,
    folderLeft: 'No se pudo eliminar esta carpeta',
    showFolder: 'Mostrar',

    notAFolder: 'Eso no es una carpeta',
    projectExists: 'Esa carpeta ya es un proyecto',
    noTool: 'Ninguna herramienta de código está lista. Conectar una en Configuración.',
    chooseWorkspaceFirst: 'Primero hay que elegir dónde se ejecuta este hilo',
    fileNotFound: (path: string) => `No se encontró ${path}`,
    commandCopied: 'Comando copiado. Se ejecuta en una terminal.',
    filesPutBack: (count: number) =>
      count === 1 ? '1 archivo restaurado' : `${count} archivos restaurados`,
    undo: 'Deshacer',
    redo: 'Rehacer',
    changesBack: (count: number) =>
      count === 0
        ? 'Los cambios ya están en los archivos'
        : count === 1
          ? 'Los cambios vuelven a estar en 1 archivo'
          : `Los cambios vuelven a estar en ${count} archivos`,
    nothingToUndo: 'Los archivos ya están como antes del turno',
    stopBeforeUndo: 'Detener el turno antes de deshacer sus cambios',
    folderAtWork: 'Otro hilo está trabajando en esta carpeta',
    couldNot: (reason: string) => `No funcionó: ${reason}`,
    setupAgain: 'Volver a preguntar',
    setupNothing: 'No hay nada que configurar ahora',

    noPackages: 'Las dependencias de este proyecto no están instaladas aquí',
    installPackages: 'Instalar dependencias',
    installingPackages: 'Instalando dependencias',
    installFailed: 'La instalación no terminó',
    showInstall: 'Mostrar terminal',
    stepFetch: 'Trayendo la rama base',
    stepWorktree: 'Creando la copia del proyecto',
    stepFiles: 'Copiando los archivos de entorno',
    stepFilesChosen: 'Copiando los archivos que elegiste',
    stepChanges: 'Trayendo los cambios sin confirmar',
    stepSetup: 'Ejecutando el script de preparación',
    stepTool: (tool: string) => `Iniciando ${tool}`,
    runningSetup: 'Ejecutando el script de preparación…',
    output: 'Salida',
    startNow: 'Empezar ya',
    stop: 'Detener',
    tryAgain: 'Reintentar',
    startInFolder: 'Usar la carpeta del proyecto',
    prepInterrupted: 'La app se cerró mientras se creaba el worktree',
    prepCancelled: 'El worktree no se creó',
    prepFolderMissing: 'El worktree de este hilo se eliminó',
    prepBaseMissing: 'No se encontró la rama base',
    prepNoCommit: 'Este proyecto aún no tiene ningún commit, así que no hay nada que copiar',
    prepBusy: 'El repositorio estaba ocupado con otra acción',
    prepNoRemote: 'El repositorio no tiene un remoto del que traer cambios',
    prepFailed: 'No se pudo crear el worktree',
    prepNotSent: (reason: string) => `El mensaje no se envió · ${reason}`,

    stepChanged: 'Cambios por revisar',
    stepLast: 'Último hilo',
    reviewChanges: (project: string) => `Revisar los cambios en ${project}`,
    reviewPrompt:
      'Revisa los cambios sin commit de este proyecto. Di qué hacen y señala lo que parezca incorrecto.',

    forkThread: 'Bifurcar este hilo',
    handOffTo: (tool: string) => `Pasar a ${tool} en un hilo nuevo`,
    archiveThread: 'Archivar este hilo',
    earlierSessions: 'Sesiones anteriores',
    noEarlierSessions: 'No hay sesiones anteriores en este proyecto',
    untitledSession: 'Sesión sin título',
    earlierFailed: 'No se pudieron leer las sesiones',

    turnChanges: 'Cambios de este turno',
    noTurnChanges: 'Este turno no cambió archivos',
    undoChanges: 'Deshacer cambios',
    undoTurnTitle: '¿Deshacer los cambios de archivos de este turno?',
    undoTurnBody: (count: number) =>
      count === 1
        ? '1 archivo vuelve a como estaba antes del turno'
        : `${count} archivos vuelven a como estaban antes del turno`,
    restoreFilesTitle: '¿Restaurar también los archivos?',
    restoreFilesBody: (count: number) =>
      count === 1
        ? 'Desde este mensaje cambió 1 archivo. Puede volver a como estaba antes.'
        : `Desde este mensaje cambiaron ${count} archivos. Pueden volver a como estaban antes.`,
    restoreFiles: 'Restaurar archivos',
    keepFiles: 'Conservar archivos',
    close: 'Cerrar',

    focusComposer: 'Ir al cuadro de mensaje',
    stopTurn: 'Detener el turno',
    nextThread: 'Hilo siguiente',
    previousThread: 'Hilo anterior',
    goToThread: (position: number) => `Ir al hilo ${position}`,
    searchThreads: 'Buscar hilos',
    groupCode: 'Código',
    groupThreads: 'Hilos',
    groupTool: 'Este hilo',
    setControl: (control: string, value: string) => `${control} → ${value}`,
  },
});
