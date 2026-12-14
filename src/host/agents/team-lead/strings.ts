import { defineStrings } from '../../../shared/i18n';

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
    /**
     * The person's words for what woke the chief (one line each): who needs the person, and
     * no more. What it asks, or when its limit resets, is on the task's card right there.
     */
    newsQuestion: (name: string) => `${name} waits for your answer`,
    newsApproval: (name: string) => `${name} waits for you to allow it`,
    newsLimit: (name: string) => `${name} reached its plan limit`,
    /** A question the chief answered for the person, as the asking agent's conversation keeps it. */
    answeredBy: (chief: string, question: string, answer: string) =>
      `${chief} answered · ${question} · ${answer}`,
  },
  es: {
    agentMade: (name: string, role: string) =>
      role === '' ? `Agente nuevo: ${name}` : `Agente nuevo: ${name} · ${role}`,
    newsQuestion: (name: string) => `${name} espera respuesta`,
    newsApproval: (name: string) => `${name} espera autorización`,
    newsLimit: (name: string) => `${name} alcanzó el límite de su plan`,
    answeredBy: (chief: string, question: string, answer: string) =>
      `${chief} respondió · ${question} · ${answer}`,
  },
});
