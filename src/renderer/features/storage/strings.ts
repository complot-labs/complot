import { defineStrings } from '../../../shared/i18n';

export const storageStrings = defineStrings({
  en: {
    damaged: 'The conversations could not be opened',
    update: 'This version could not update the conversations',
    full: 'There is no space left on the disk',
    stopped: 'Complot stopped several times in a row',
    copies: 'Copies',
    restore: 'Restore',
    again: 'Try again',
    folder: 'Open folder',
    refusedDamaged: 'That copy cannot be read either',
    refusedFull: 'There is no space to restore it',
    refusedFailed: 'It could not be restored',
  },
  es: {
    damaged: 'No se pudieron abrir las conversaciones',
    update: 'Esta versión no pudo actualizar las conversaciones',
    full: 'No queda espacio en el disco',
    stopped: 'Complot se detuvo varias veces seguidas',
    copies: 'Copias',
    restore: 'Restaurar',
    again: 'Reintentar',
    folder: 'Abrir carpeta',
    refusedDamaged: 'Esa copia tampoco se puede leer',
    refusedFull: 'No hay espacio para restaurarla',
    refusedFailed: 'No se pudo restaurar',
  },
});
