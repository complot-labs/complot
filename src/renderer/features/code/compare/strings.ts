import { defineStrings } from '../../../../shared/i18n';

/**
 * One request on several tools, and the screen that compares them. Tool
 * names, model names and their modes are the tools' own and never pass here.
 */
export const compareStrings = defineStrings({
  en: {
    addRun: 'Run on several tools',
    alsoOn: 'Also on',
    removeRun: 'Remove',
    runs: (count: number) => (count === 1 ? '1 run' : `${count} runs`),
    preparing: 'Preparing',
    working: 'Working',
    needsYou: 'Needs you',
    done: 'Done',
    failed: 'Failed',
    stopped: 'Stopped',
    archived: 'Archived',
    notStarted: 'Did not start',
    notReady: (tool: string) => `${tool} is not ready`,
    atLimit: (tool: string) => `${tool} is at its plan’s limit`,
    couldNotStart: (why: string) => `Could not start · ${why}`,
    nothingChanged: 'No changes',
    filesChanged: (count: number) => (count === 1 ? '1 file' : `${count} files`),
    unreadable: 'Its folder could not be read',
    noAnswer: 'No answer',
    /** At rest with neither an answer nor a change. */
    cameToNothing: 'No answer and no changes',
    open: 'Open',
    keep: 'Keep this one',
    changes: 'Changes',
    noChanges: 'No run changed a file yet',
    pickRun: 'Run',
    notInRun: 'Not changed here',
    binary: 'Binary file',
    tooLarge: 'Too large to show here',
    loading: 'Reading…',
    readFailed: 'This change could not be read',
    from: (ref: string) => `From ${ref}`,
    /** The one confirmation: what keeping deletes. */
    keepTitle: (run: string) => `Keep ${run}?`,
    keepBody: 'The other runs are archived. Their worktrees and branches are deleted.',
    alsoKeep: 'Keep too',
    worktreeOf: (branch: string, files: number | null) =>
      files === null
        ? `${branch} · could not be read`
        : files === 0
          ? `${branch} · no changes`
          : `${branch} · ${files === 1 ? '1 changed file' : `${files} changed files`}`,
    worktreeGone: 'Its worktree is already gone',
    keepAndDelete: (count: number) =>
      count === 0
        ? 'Keep'
        : count === 1
          ? 'Keep and delete 1 worktree'
          : `Keep and delete ${count} worktrees`,
    cancel: 'Cancel',
    keepFailed: (why: string) => `The runs were not put away · ${why}`,
    messageAll: (count: number) =>
      count === 1 ? 'Message this run' : count === 2 ? 'Message both' : `Message all ${count}`,
    sentToAll: (count: number) => (count === 1 ? 'Sent to 1 run' : `Sent to ${count} runs`),
    sendFailed: (why: string) => `Not sent to every run · ${why}`,
  },
  es: {
    addRun: 'Ejecutar en varias herramientas',
    alsoOn: 'También en',
    removeRun: 'Quitar',
    runs: (count: number) => (count === 1 ? '1 ejecución' : `${count} ejecuciones`),
    preparing: 'Preparando',
    working: 'Trabajando',
    needsYou: 'Requiere atención',
    done: 'Terminado',
    failed: 'Falló',
    stopped: 'Detenido',
    archived: 'Archivado',
    notStarted: 'No empezó',
    notReady: (tool: string) => `${tool} no está listo`,
    atLimit: (tool: string) => `${tool} llegó al límite de su plan`,
    couldNotStart: (why: string) => `No pudo empezar · ${why}`,
    nothingChanged: 'Sin cambios',
    filesChanged: (count: number) => (count === 1 ? '1 archivo' : `${count} archivos`),
    unreadable: 'No se pudo leer su carpeta',
    noAnswer: 'Sin respuesta',
    cameToNothing: 'Sin respuesta y sin cambios',
    open: 'Abrir',
    keep: 'Quedarse con esta',
    changes: 'Cambios',
    noChanges: 'Ninguna ejecución cambió archivos todavía',
    pickRun: 'Ejecución',
    notInRun: 'Sin cambios aquí',
    binary: 'Archivo binario',
    tooLarge: 'Demasiado grande para mostrarlo aquí',
    loading: 'Leyendo…',
    readFailed: 'No se pudo leer este cambio',
    from: (ref: string) => `Desde ${ref}`,
    keepTitle: (run: string) => `¿Quedarse con ${run}?`,
    keepBody: 'Las demás ejecuciones se archivan. Sus worktrees y ramas se eliminan.',
    alsoKeep: 'Quedarse también',
    worktreeOf: (branch: string, files: number | null) =>
      files === null
        ? `${branch} · no se pudo leer`
        : files === 0
          ? `${branch} · sin cambios`
          : `${branch} · ${files === 1 ? '1 archivo cambiado' : `${files} archivos cambiados`}`,
    worktreeGone: 'Su worktree ya no está',
    keepAndDelete: (count: number) =>
      count === 0
        ? 'Quedarse'
        : count === 1
          ? 'Quedarse y eliminar 1 worktree'
          : `Quedarse y eliminar ${count} worktrees`,
    cancel: 'Cancelar',
    keepFailed: (why: string) => `No se guardaron las ejecuciones · ${why}`,
    messageAll: (count: number) =>
      count === 1 ? 'Escribir a esta ejecución' : `Escribir a las ${count === 2 ? 'dos' : count}`,
    sentToAll: (count: number) =>
      count === 1 ? 'Enviado a 1 ejecución' : `Enviado a ${count} ejecuciones`,
    sendFailed: (why: string) => `No se envió a todas las ejecuciones · ${why}`,
  },
});
