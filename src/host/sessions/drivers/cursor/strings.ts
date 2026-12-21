/**
 * The Cursor driver's own words for the person. Words that belong to Cursor
 * (its model names, its mode names, its errors, its choices on an approval)
 * are passed through untouched and never appear here.
 */

import { defineStrings, type Language } from '../../../../shared/i18n.ts';

export const cursorStrings = defineStrings({
  en: {
    notInstalled: "Cursor's terminal agent is not installed. Install it, then check again.",
    overrideMissing: (path: string) =>
      `No Cursor agent at ${path}. Fix the path in Settings, then check again.`,
    signedOut: 'Cursor is not signed in',
    probeFailed: (detail: string) => `Cursor did not answer: ${detail}`,
    questions: 'Cursor asks for approvals over its agent protocol, but not open questions',
    steer: 'Cursor takes a new message only between turns over its agent protocol',
    fork: 'Cursor cannot branch a conversation over its agent protocol',
    // Its usage is only on its own /usage screen (2026.09.02): nothing the app can ask for.
    limits: 'Cursor shows its usage only inside Cursor',
    instructions: 'Cursor reads instructions only from its own rule files, not per session',
    look: 'Cursor can’t look at these pages: it has no way to allow looking ahead of time',
    // The controls' names; their values are the tool's own words.
    model: 'Model',
    mode: 'Mode',
    permissions: 'Permissions',
    askFirst: 'Ask first',
    askFirstHint: 'Asks before commands and edits its own settings do not allow',
    runEverythingHint: 'Runs every command unless Cursor’s settings deny it, without asking',
  },
  es: {
    notInstalled:
      'El agente de terminal de Cursor no está instalado. Instalarlo y volver a verificar.',
    overrideMissing: (path: string) =>
      `No hay un agente de Cursor en ${path}. Corregir la ruta en Configuración y volver a verificar.`,
    signedOut: 'Cursor no tiene la sesión iniciada',
    probeFailed: (detail: string) => `Cursor no respondió: ${detail}`,
    questions:
      'Cursor pide aprobaciones por su protocolo de agentes, pero no hace preguntas abiertas',
    steer: 'Cursor acepta un mensaje nuevo solo entre turnos por su protocolo de agentes',
    fork: 'Cursor no puede ramificar una conversación por su protocolo de agentes',
    limits: 'Cursor muestra su uso solo dentro de Cursor',
    instructions: 'Cursor lee instrucciones solo de sus propios archivos de reglas, no por sesión',
    look: 'Cursor no puede mirar estas páginas: no tiene forma de permitir mirar de antemano',
    model: 'Modelo',
    mode: 'Modo',
    permissions: 'Permisos',
    askFirst: 'Preguntar antes',
    askFirstHint: 'Pregunta antes de los comandos y las ediciones que su configuración no permite',
    runEverythingHint:
      'Ejecuta todos los comandos que la configuración de Cursor no prohíbe, sin preguntar',
  },
});

export type CursorStrings = (typeof cursorStrings)['en'];

export function cursorWords(language: Language | undefined): CursorStrings {
  return cursorStrings[language ?? 'en'];
}
