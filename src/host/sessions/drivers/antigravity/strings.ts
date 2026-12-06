/**
 * The Antigravity driver's own words for the person. Words that belong to
 * Antigravity (its model, effort and mode names, its warnings and refusals)
 * are passed through untouched and never appear here.
 */

import { defineStrings, type Language } from '../../../../shared/i18n.ts';

export const agyStrings = defineStrings({
  en: {
    notInstalled: 'Antigravity is not installed. Install it, then check again.',
    overrideMissing: (path: string) =>
      `No Antigravity executable at ${path}. Fix the path in Settings, then check again.`,
    unsupported:
      'This Antigravity version cannot take messages as a stream. Update Antigravity, then check again.',
    probeFailed: (detail: string) => `Antigravity did not answer: ${detail}`,
    approvals:
      'Antigravity cannot ask you for approval when the app drives it: whatever the chosen mode would ask about is refused, and the refusal is shown',
    questions: 'Antigravity cannot ask you questions when the app drives it',
    steer: 'Antigravity takes a new message only between turns',
    images: 'The app sends Antigravity text only: its message stream takes no pictures here',
    fork: 'Antigravity cannot branch a conversation from the command line',
    limits: 'Antigravity reports no plan usage to the app',
    instructions: 'Antigravity reads instructions only from its own rule files, not per session',
    tools: 'Antigravity takes tool servers only from its own settings, not per session',
    mode: 'Mode',
    effort: 'Effort',
    requestReviewHint: 'Refuses what needs approval: Antigravity cannot ask you here',
    refused: (names: string) =>
      `Antigravity refused ${names} without asking you: it cannot ask for approval when the app drives it`,
  },
  es: {
    notInstalled: 'Antigravity no está instalado. Instalarlo y volver a verificar.',
    overrideMissing: (path: string) =>
      `No hay un ejecutable de Antigravity en ${path}. Corregir la ruta en Configuración y volver a verificar.`,
    unsupported:
      'Esta versión de Antigravity no acepta mensajes en flujo. Actualizar Antigravity y volver a verificar.',
    probeFailed: (detail: string) => `Antigravity no respondió: ${detail}`,
    approvals:
      'Antigravity no puede pedirte aprobación cuando lo maneja la app: lo que el modo elegido preguntaría se rechaza, y el rechazo se muestra',
    questions: 'Antigravity no puede hacerte preguntas cuando lo maneja la app',
    steer: 'Antigravity acepta un mensaje nuevo solo entre turnos',
    images: 'La app envía a Antigravity solo texto: su flujo de mensajes no lleva imágenes aquí',
    fork: 'Antigravity no puede ramificar una conversación desde la línea de comandos',
    limits: 'Antigravity no informa del uso del plan a la app',
    instructions:
      'Antigravity lee instrucciones solo de sus propios archivos de reglas, no por sesión',
    tools:
      'Antigravity toma servidores de herramientas solo de su propia configuración, no por sesión',
    mode: 'Modo',
    effort: 'Esfuerzo',
    requestReviewHint: 'Rechaza lo que necesita aprobación: Antigravity no puede preguntarte aquí',
    refused: (names: string) =>
      `Antigravity rechazó ${names} sin preguntarte: no puede pedir aprobación cuando lo maneja la app`,
  },
});

export type AgyStrings = (typeof agyStrings)['en'];

export function agyWords(language: Language | undefined): AgyStrings {
  return agyStrings[language ?? 'en'];
}
