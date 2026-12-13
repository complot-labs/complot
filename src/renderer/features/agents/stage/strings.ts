import { defineStrings } from '../../../../shared/i18n';

/** The agent's computer: its one card in the side panel, and the conversation beside its page. */
export const computerStrings = defineStrings({
  en: {
    // The one card: how many pages are open besides the one it shows.
    morePages: (count: number) => (count === 1 ? '1 more page' : `${count} more pages`),
    // The conversation beside the page, large.
    showChat: 'Show conversation',
    hideChat: 'Hide conversation',
    resizeChat: 'Resize the conversation',
    conversation: 'Conversation',
  },
  es: {
    morePages: (count: number) => (count === 1 ? '1 página más' : `${count} páginas más`),
    showChat: 'Mostrar conversación',
    hideChat: 'Ocultar conversación',
    resizeChat: 'Cambiar el ancho de la conversación',
    conversation: 'Conversación',
  },
});

export type ComputerStrings = (typeof computerStrings)['en'];
