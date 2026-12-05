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
    newThreadNoProject: 'New thread without a project',
    newScratch: 'New thread without a project',
    search: 'Search',
    searchPlaceholder: 'Search threads and projects',
    noResults: 'Nothing matches.',
    needsYou: 'Needs you',
    working: 'Working',
    projects: 'Projects',
    noProject: 'No project',
    addProject: 'Add project',
    filter: 'Filter',
    showArchived: 'Show archived',
    archived: 'Archived',
    emptyProjects: 'Add a project folder to work on its code.',
    noThreadsHere: 'No threads yet',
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
    removeProject: 'Remove project',
    folderMissing: 'The folder is missing',
    collapse: 'Collapse',
    expand: 'Expand',
    dropFolder: 'Drop a folder to add it as a project',
    copied: 'Copied',
    unread: 'Unread',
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
    removeProjectKeeps: 'The folder and its files stay where they are.',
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

    notAFolder: 'That is not a folder.',
    projectExists: 'That folder is already a project.',
    noTool: 'No coding tool is ready. Connect one in Settings.',
    waitForWorkspace: 'The worktree is still being created.',
    chooseWorkspaceFirst: 'Choose where this thread runs first.',
    fileNotFound: (path: string) => `${path} was not found.`,
    commandCopied: 'Command copied. Run it in a terminal.',
    filesPutBack: (count: number) =>
      count === 1 ? '1 file put back.' : `${count} files put back.`,
    stopBeforeUndo: 'Stop the turn before undoing its changes.',
    couldNot: (reason: string) => `That did not work: ${reason}`,

    creatingWorktree: 'Creating worktree…',
    runningSetup: 'Running the setup script…',
    output: 'Output',
    startNow: 'Start now',
    stop: 'Stop',
    tryAgain: 'Try again',
    startInFolder: 'Start in the project folder',
    prepInterrupted: 'The app closed while the worktree was being created.',
    prepCancelled: 'The worktree was not created.',
    prepFolderMissing: 'The worktree of this thread was removed.',
    prepBaseMissing: 'The base branch was not found.',
    prepBusy: 'The repository was busy with another action.',
    prepNoRemote: 'The repository has no remote to fetch from.',
    prepFailed: (reason: string) => `The worktree could not be created: ${reason}`,

    continueBranch: (branch: string) => `Continue ${branch}`,
    reviewChanges: (project: string) => `Review the changes in ${project}`,
    fixChecks: (number: number) => `Fix the failing checks on #${number}`,
    reviewPrompt:
      'Review the uncommitted changes in this project. Say what they do and point out anything that looks wrong.',
    checksPrompt: (number: number) =>
      `The checks on pull request #${number} are failing. Find out why and fix them.`,

    forkThread: 'Fork this thread',
    archiveThread: 'Archive this thread',

    turnChanges: 'Changes in this turn',
    noTurnChanges: 'This turn changed no files.',
    undoChanges: 'Undo changes',
    undoTurnTitle: 'Undo the file changes of this turn?',
    undoTurnBody: (count: number) =>
      count === 1
        ? '1 file goes back to how it was before the turn.'
        : `${count} files go back to how they were before the turn.`,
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
    setControl: (control: string, value: string) => `${control}: ${value}`,
  },
  es: {
    threads: 'Hilos',
    newThread: 'Nuevo hilo',
    newThreadIn: (project: string) => `Nuevo hilo en ${project}`,
    newThreadNoProject: 'Nuevo hilo sin proyecto',
    newScratch: 'Nuevo hilo sin proyecto',
    search: 'Buscar',
    searchPlaceholder: 'Buscar hilos y proyectos',
    noResults: 'Nada coincide.',
    needsYou: 'Te necesita',
    working: 'Trabajando',
    projects: 'Proyectos',
    noProject: 'Sin proyecto',
    addProject: 'Agregar proyecto',
    filter: 'Filtrar',
    showArchived: 'Mostrar archivados',
    archived: 'Archivado',
    emptyProjects: 'Agrega la carpeta de un proyecto para trabajar en su código.',
    noThreadsHere: 'Todavía no hay hilos',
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
    removeProject: 'Quitar proyecto',
    folderMissing: 'Falta la carpeta',
    collapse: 'Contraer',
    expand: 'Expandir',
    dropFolder: 'Suelta una carpeta para agregarla como proyecto',
    copied: 'Copiado',
    unread: 'No leído',
    pullRequest: 'Pull request',

    deleteThreadTitle: (title: string) => `¿Eliminar el hilo “${title}”?`,
    deleteThreadsTitle: (count: number) => `¿Eliminar ${count} hilos?`,
    deleteLost: (threads: number, worktrees: number, files: number) => {
      const what = threads === 1 ? 'La conversación' : 'Las conversaciones';
      const trees =
        worktrees === 0 ? '' : worktrees === 1 ? ' y su worktree' : ` y ${worktrees} worktrees`;
      const lost =
        files === 0
          ? ''
          : files === 1
            ? ', con 1 archivo sin confirmar'
            : `, con ${files} archivos sin confirmar`;
      return `${what}${trees} se ${threads === 1 && worktrees === 0 ? 'elimina' : 'eliminan'}${lost}. No se puede deshacer.`;
    },
    removeProjectTitle: (name: string) => `¿Quitar el proyecto “${name}”?`,
    removeProjectKeeps: 'La carpeta y sus archivos se quedan donde están.',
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
            ? ' y 1 archivo sin confirmar'
            : ` y ${files} archivos sin confirmar`;
      return `La carpeta y sus archivos se quedan donde están. ${count}${trees}${lost}.`;
    },
    remove: 'Quitar',

    notAFolder: 'Eso no es una carpeta.',
    projectExists: 'Esa carpeta ya es un proyecto.',
    noTool: 'Ninguna herramienta de código está lista. Conecta una en Ajustes.',
    waitForWorkspace: 'El worktree todavía se está creando.',
    chooseWorkspaceFirst: 'Primero elige dónde se ejecuta este hilo.',
    fileNotFound: (path: string) => `No se encontró ${path}.`,
    commandCopied: 'Comando copiado. Ejecútalo en una terminal.',
    filesPutBack: (count: number) =>
      count === 1 ? '1 archivo restaurado.' : `${count} archivos restaurados.`,
    stopBeforeUndo: 'Detén el turno antes de deshacer sus cambios.',
    couldNot: (reason: string) => `No funcionó: ${reason}`,

    creatingWorktree: 'Creando worktree…',
    runningSetup: 'Ejecutando el script de preparación…',
    output: 'Salida',
    startNow: 'Empezar ya',
    stop: 'Detener',
    tryAgain: 'Reintentar',
    startInFolder: 'Empezar en la carpeta del proyecto',
    prepInterrupted: 'La app se cerró mientras se creaba el worktree.',
    prepCancelled: 'El worktree no se creó.',
    prepFolderMissing: 'El worktree de este hilo se eliminó.',
    prepBaseMissing: 'No se encontró la rama base.',
    prepBusy: 'El repositorio estaba ocupado con otra acción.',
    prepNoRemote: 'El repositorio no tiene un remoto del que traer cambios.',
    prepFailed: (reason: string) => `No se pudo crear el worktree: ${reason}`,

    continueBranch: (branch: string) => `Continuar ${branch}`,
    reviewChanges: (project: string) => `Revisar los cambios en ${project}`,
    fixChecks: (number: number) => `Arreglar las comprobaciones fallidas de #${number}`,
    reviewPrompt:
      'Revisa los cambios sin confirmar de este proyecto. Di qué hacen y señala lo que parezca incorrecto.',
    checksPrompt: (number: number) =>
      `Las comprobaciones del pull request #${number} están fallando. Averigua por qué y arréglalas.`,

    forkThread: 'Bifurcar este hilo',
    archiveThread: 'Archivar este hilo',

    turnChanges: 'Cambios de este turno',
    noTurnChanges: 'Este turno no cambió archivos.',
    undoChanges: 'Deshacer cambios',
    undoTurnTitle: '¿Deshacer los cambios de archivos de este turno?',
    undoTurnBody: (count: number) =>
      count === 1
        ? '1 archivo vuelve a como estaba antes del turno.'
        : `${count} archivos vuelven a como estaban antes del turno.`,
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
    setControl: (control: string, value: string) => `${control}: ${value}`,
  },
});
