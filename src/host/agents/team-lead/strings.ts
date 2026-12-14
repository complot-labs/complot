import { aLaHora, defineStrings } from '../../../shared/i18n';

/**
 * What the chief of staff's work says to the person from the engine: the line
 * kept with an agent it created, the news it was woken for, and a question it
 * answered for the person. The interface draws these things from their data;
 * these words are what a conversation keeps as their text.
 */
export const chiefWords = defineStrings({
  en: {
    /** An agent the chief created, as its conversation keeps it. */
    agentMade: (name: string, role: string) =>
      role === '' ? `New agent: ${name}` : `New agent: ${name} · ${role}`,
    /** The person's words for what woke the chief (one line each). */
    newsQuestion: (name: string, question: string) => `${name} waits for your answer · ${question}`,
    newsApproval: (name: string, what: string) => `${name} waits for you to allow it · ${what}`,
    newsLimit: (name: string, time: string | null) =>
      time === null
        ? `${name} reached its plan limit`
        : `${name} reached its plan limit · resets ${time}`,
    /** A question the chief answered for the person, as the asking agent's conversation keeps it. */
    answeredBy: (chief: string, question: string, answer: string) =>
      `${chief} answered · ${question} · ${answer}`,
  },
  es: {
    agentMade: (name: string, role: string) =>
      role === '' ? `Agente nuevo: ${name}` : `Agente nuevo: ${name} · ${role}`,
    newsQuestion: (name: string, question: string) => `${name} espera respuesta · ${question}`,
    newsApproval: (name: string, what: string) => `${name} espera autorización · ${what}`,
    newsLimit: (name: string, time: string | null) =>
      time === null
        ? `${name} alcanzó el límite de su plan`
        : `${name} alcanzó el límite de su plan · se restablece ${aLaHora(time)}`,
    answeredBy: (chief: string, question: string, answer: string) =>
      `${chief} respondió · ${question} · ${answer}`,
  },
});
