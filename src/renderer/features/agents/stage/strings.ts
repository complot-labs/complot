import { defineStrings } from '../../../../shared/i18n';

/** The agent's computer: its one card in the side panel, and the conversation beside its page. */
export const computerStrings = defineStrings({
  en: {
    // The one card: how many pages are open besides the one it shows.
    morePages: (count: number) => (count === 1 ? '1 more page' : `${count} more pages`),
    watchedPages: (count: number) => `${count} watched`,
    watchedPagesLabel: (count: number) =>
      count === 1 ? 'A watch keeps 1 page open' : `Watches keep ${count} pages open`,
    // The tab row: the pages it has no room for, in a menu at its end.
    moreTabs: (count: number) => `${count} more`,
    // The conversation beside the page, large.
    showChat: 'Show conversation',
    hideChat: 'Hide conversation',
    resizeChat: 'Resize the conversation',
    conversation: 'Conversation',
    // The conversation over the page, while the column is hidden: folded, one pill.
    layerFold: 'Fold',
    layerOpen: 'Open the conversation',
    layerToStart: 'Move to the left',
    layerToEnd: 'Move to the right',
    // Google's own page refusing a sign-in in this browser: Gmail is connected from the person's own.
    googleRefused: 'Google does not allow signing in here',
    connectGmail: 'Connect Gmail',
    showAll: 'Show all',
    showLess: 'Show less',
    unread: 'Unread',
  },
  es: {
    morePages: (count: number) => (count === 1 ? '1 página más' : `${count} páginas más`),
    watchedPages: (count: number) => (count === 1 ? '1 vigilada' : `${count} vigiladas`),
    watchedPagesLabel: (count: number) =>
      count === 1
        ? 'Una vigilancia mantiene 1 página abierta'
        : `Las vigilancias mantienen ${count} páginas abiertas`,
    moreTabs: (count: number) => `${count} más`,
    showChat: 'Mostrar conversación',
    hideChat: 'Ocultar conversación',
    resizeChat: 'Cambiar el ancho de la conversación',
    conversation: 'Conversación',
    layerFold: 'Plegar',
    layerOpen: 'Abrir la conversación',
    layerToStart: 'Mover a la izquierda',
    layerToEnd: 'Mover a la derecha',
    googleRefused: 'Google no permite iniciar sesión aquí',
    connectGmail: 'Conectar Gmail',
    showAll: 'Ver todo',
    showLess: 'Ver menos',
    unread: 'Sin leer',
  },
});

export type ComputerStrings = (typeof computerStrings)['en'];
