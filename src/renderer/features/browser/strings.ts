import { defineStrings } from '../../../shared/i18n';

export const browserViewStrings = defineStrings({
  en: {
    crashed: 'This page stopped working.',
    reload: 'Reload',
    loadFailed: (host: string) => `${host} could not be opened.`,
    blocked: 'This address is blocked here.',
    tryAgain: 'Try again',
    gone: 'This tab is closed.',
    nothingOpen: 'Nothing open yet.',
    previewLabel: (title: string) => `Live view of ${title}`,
  },
  es: {
    crashed: 'Esta página dejó de funcionar.',
    reload: 'Recargar',
    loadFailed: (host: string) => `No se pudo abrir ${host}.`,
    blocked: 'Esta dirección está bloqueada aquí.',
    tryAgain: 'Reintentar',
    gone: 'Esta pestaña está cerrada.',
    nothingOpen: 'Todavía no hay nada abierto.',
    previewLabel: (title: string) => `Vista en vivo de ${title}`,
  },
});
