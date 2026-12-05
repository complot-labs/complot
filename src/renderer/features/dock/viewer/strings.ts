import { defineStrings } from '../../../../shared/i18n';

/** The file viewer's words. */
export const viewerStrings = defineStrings({
  en: {
    noFile: 'No file to show',
    loading: 'Loading the file…',
    contents: (name: string) => `Contents of ${name}`,
    editing: (name: string) => `Editing ${name}`,
    unsaved: 'Unsaved',
    unsavedTip: (path: string) => `${path} · unsaved`,

    save: 'Save',
    saveFailed: (reason: string) => `Could not save the file: ${reason}`,
    edit: 'Edit',
    preview: 'Preview',
    wrap: 'Wrap lines',
    find: 'Find',
    more: 'More',
    goToLine: 'Go to line',
    goToLineHint: 'Line, or line:column',
    go: 'Go',
    closeGoTo: 'Close',
    openInEditor: 'Open in editor',
    reveal: 'Reveal in Explorer',
    copyPath: 'Copy path',
    pathCopied: 'Path copied',
    actionFailed: (reason: string) => `That did not work: ${reason}`,

    discardTitle: (name: string) => `Discard the changes to “${name}”?`,
    discardBody: 'Your unsaved edits to this file will be lost.',
    discard: 'Discard',
    reloadTitle: (name: string) => `Reload “${name}” from disk?`,
    reloadBody: 'Your unsaved edits to this file will be lost.',
    reload: 'Reload',
    changedOnDisk: 'This file changed on disk while you were editing.',
    keepMine: 'Keep mine',
    keepMineHint: 'Keep your edits; saving will overwrite the version on disk',
    deletedOnDisk: 'This file was deleted on disk. Saving writes it again.',
    discardEdits: 'Discard edits',

    notText: 'This file is not text',
    openDefault: 'Open with its default app',
    tooLarge: (size: string) => `This file is ${size}`,
    loadAnyway: 'Load anyway',
    missing: 'This file no longer exists',
    readFailed: (reason: string) => `Could not read the file: ${reason}`,
    retry: 'Retry',
    firstLines: (count: string) => `Showing the first ${count} lines`,
    imageInfo: (width: number, height: number, size: string) => `${width} × ${height} · ${size}`,

    lines: (from: number, to: number) => (from === to ? `Line ${from}` : `Lines ${from}–${to}`),
    addToMessage: 'Add to message',
    addNote: 'Add a note',
    noteOn: (from: number, to: number) =>
      from === to ? `Note on line ${from}` : `Note on lines ${from}–${to}`,
    notePlaceholder: 'What should change here?',
    add: 'Add',
    clearSelection: 'Clear the selection',
  },
  es: {
    noFile: 'No hay archivo que mostrar',
    loading: 'Cargando el archivo…',
    contents: (name: string) => `Contenido de ${name}`,
    editing: (name: string) => `Editando ${name}`,
    unsaved: 'Sin guardar',
    unsavedTip: (path: string) => `${path} · sin guardar`,

    save: 'Guardar',
    saveFailed: (reason: string) => `No se pudo guardar el archivo: ${reason}`,
    edit: 'Editar',
    preview: 'Vista previa',
    wrap: 'Ajustar líneas',
    find: 'Buscar',
    more: 'Más',
    goToLine: 'Ir a la línea',
    goToLineHint: 'Línea, o línea:columna',
    go: 'Ir',
    closeGoTo: 'Cerrar',
    openInEditor: 'Abrir en el editor',
    reveal: 'Mostrar en el Explorador',
    copyPath: 'Copiar la ruta',
    pathCopied: 'Ruta copiada',
    actionFailed: (reason: string) => `No funcionó: ${reason}`,

    discardTitle: (name: string) => `¿Descartar los cambios de «${name}»?`,
    discardBody: 'Se perderán los cambios sin guardar de este archivo.',
    discard: 'Descartar',
    reloadTitle: (name: string) => `¿Recargar «${name}» desde el disco?`,
    reloadBody: 'Se perderán los cambios sin guardar de este archivo.',
    reload: 'Recargar',
    changedOnDisk: 'Este archivo cambió en el disco mientras lo editabas.',
    keepMine: 'Conservar los míos',
    keepMineHint: 'Conserva tus cambios; al guardar se sobrescribe la versión del disco',
    deletedOnDisk: 'Este archivo se borró del disco. Al guardar se escribe de nuevo.',
    discardEdits: 'Descartar cambios',

    notText: 'Este archivo no es de texto',
    openDefault: 'Abrir con su aplicación predeterminada',
    tooLarge: (size: string) => `Este archivo ocupa ${size}`,
    loadAnyway: 'Cargar de todos modos',
    missing: 'Este archivo ya no existe',
    readFailed: (reason: string) => `No se pudo leer el archivo: ${reason}`,
    retry: 'Reintentar',
    firstLines: (count: string) => `Se muestran las primeras ${count} líneas`,
    imageInfo: (width: number, height: number, size: string) => `${width} × ${height} · ${size}`,

    lines: (from: number, to: number) => (from === to ? `Línea ${from}` : `Líneas ${from}–${to}`),
    addToMessage: 'Añadir al mensaje',
    addNote: 'Añadir una nota',
    noteOn: (from: number, to: number) =>
      from === to ? `Nota sobre la línea ${from}` : `Nota sobre las líneas ${from}–${to}`,
    notePlaceholder: '¿Qué debería cambiar aquí?',
    add: 'Añadir',
    clearSelection: 'Quitar la selección',
  },
});

/** A size in bytes as a person reads it. Units are the same in every language. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
