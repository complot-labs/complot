import { defineStrings } from '../../../../shared/i18n';

/** Words of the pictures and files in a conversation, and of the viewer. */
export const mediaStrings = defineStrings({
  en: {
    more: (count: number) => `+${count}`,
    moreLabel: (count: number) => (count === 1 ? '1 more' : `${count} more`),
    notKept: 'No longer kept',
    notFound: 'File not found',
    video: 'Video',
    audio: 'Audio',
    open: (name: string) => `Open ${name}`,

    previous: 'Previous',
    next: 'Next',
    position: (index: number, total: number) => `${index} of ${total}`,
    fit: 'Fit to window',
    actualSize: 'Actual size',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    copyPicture: 'Copy picture',
    saveCopy: 'Save a copy',
    showInFolder: 'Show in folder',
    openWithApp: 'Open in its app',
    close: 'Close',

    copied: 'Picture copied',
    copyFailed: (reason: string) => `The picture was not copied: ${reason}`,
    saved: (name: string) => `Saved ${name}`,
    saveFailed: (reason: string) => `The copy was not saved: ${reason}`,
    openFailed: (reason: string) => `The file did not open: ${reason}`,
    revealFailed: (reason: string) => `The folder did not open: ${reason}`,
    unreadable: 'This file cannot be shown here.',
  },
  es: {
    more: (count: number) => `+${count}`,
    moreLabel: (count: number) => (count === 1 ? '1 más' : `${count} más`),
    notKept: 'Ya no se guarda',
    notFound: 'Archivo no encontrado',
    video: 'Vídeo',
    audio: 'Audio',
    open: (name: string) => `Abrir ${name}`,

    previous: 'Anterior',
    next: 'Siguiente',
    position: (index: number, total: number) => `${index} de ${total}`,
    fit: 'Ajustar a la ventana',
    actualSize: 'Tamaño real',
    zoomIn: 'Acercar',
    zoomOut: 'Alejar',
    copyPicture: 'Copiar imagen',
    saveCopy: 'Guardar una copia',
    showInFolder: 'Mostrar en la carpeta',
    openWithApp: 'Abrir en su app',
    close: 'Cerrar',

    copied: 'Imagen copiada',
    copyFailed: (reason: string) => `No se copió la imagen: ${reason}`,
    saved: (name: string) => `Guardado ${name}`,
    saveFailed: (reason: string) => `No se guardó la copia: ${reason}`,
    openFailed: (reason: string) => `No se abrió el archivo: ${reason}`,
    revealFailed: (reason: string) => `No se abrió la carpeta: ${reason}`,
    unreadable: 'Este archivo no se puede mostrar aquí.',
  },
});

export type MediaStrings = (typeof mediaStrings)['en'];
