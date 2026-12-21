import { defineStrings } from '../../shared/i18n';

/** What the goals domain says to the person outside the interface: a card's title, a notification. */
export const goalWords = defineStrings({
  en: {
    /** On the card an agent raises before its first thread in a project. */
    startIn: (project: string) => `Start threads in ${project}?`,
    asksToStart: (chief: string, project: string) => `${chief} asks to start threads in ${project}`,
  },
  es: {
    startIn: (project: string) => `¿Iniciar hilos en ${project}?`,
    asksToStart: (chief: string, project: string) => `${chief} pide iniciar hilos en ${project}`,
  },
});
