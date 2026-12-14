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
    // The exchange that floats over the page after a send from the field under it.
    exchange: 'Last message',
    sent: 'Sent',
    queued: 'Queued',
    // Opens the conversation beside the page, at this answer.
    wholeAnswer: 'Whole answer',
    showAnswer: 'Show the answer',
    pictures: (count: number) => (count === 1 ? '1 picture' : `${count} pictures`),
    files: (count: number) => (count === 1 ? '1 file' : `${count} files`),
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
    exchange: 'Último mensaje',
    sent: 'Enviado',
    queued: 'En cola',
    wholeAnswer: 'Respuesta completa',
    showAnswer: 'Mostrar la respuesta',
    pictures: (count: number) => (count === 1 ? '1 imagen' : `${count} imágenes`),
    files: (count: number) => (count === 1 ? '1 archivo' : `${count} archivos`),
  },
});

export type ComputerStrings = (typeof computerStrings)['en'];
