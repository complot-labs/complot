/**
 * The demo tool's own words for the person: its controls, the names of its
 * modes and the choices of its requests. The demo tool is the app's fixture,
 * so its vocabulary is the app's and follows the language; what its scripted
 * agent writes in a conversation stays as scripted.
 */

import { defineStrings, type Language } from '../../../../shared/i18n.ts';

export const demoStrings = defineStrings({
  en: {
    model: 'Model',
    effort: 'Effort',
    mode: 'Mode',
    askFirst: 'Ask first',
    acceptEdits: 'Accept edits',
    neverAsk: 'Never ask',
    reach: 'Reach',
    reachFolder: 'This folder',
    reachEverywhere: 'Everywhere',
    low: 'Low',
    medium: 'Medium',
    high: 'High',

    runCommand: (command: string) => `Run ${command}?`,
    allow: 'Allow',
    allowSession: 'Allow for this session',
    allowAlways: 'Always allow',
    deny: 'Deny',
    denyStop: 'Deny and stop',
    question: 'A question',
    startPlan: 'Start',
    keepPlanning: 'Keep planning',
    accessToken: 'Access token',
    setUpSandbox: 'Set up the sandbox',
    // A limit in the thread in the words the composer and the usage ring use for it.
    limitWarning: '5-hour limit: 85 % used',
    limitReached: '5-hour limit reached',
    reviewCommand: 'Review the changes in this folder',
    explainCommand: 'Explain a file or a function',
  },
  es: {
    model: 'Modelo',
    effort: 'Esfuerzo',
    mode: 'Modo',
    askFirst: 'Preguntar antes',
    acceptEdits: 'Aceptar ediciones',
    neverAsk: 'No preguntar nunca',
    reach: 'Alcance',
    reachFolder: 'Esta carpeta',
    reachEverywhere: 'Todo el equipo',
    low: 'Bajo',
    medium: 'Medio',
    high: 'Alto',

    runCommand: (command: string) => `¿Ejecutar ${command}?`,
    allow: 'Permitir',
    allowSession: 'Permitir en esta sesión',
    allowAlways: 'Permitir siempre',
    deny: 'Denegar',
    denyStop: 'Denegar y detener',
    question: 'Una pregunta',
    startPlan: 'Empezar',
    keepPlanning: 'Seguir planificando',
    accessToken: 'Token de acceso',
    setUpSandbox: 'Configurar el sandbox',
    limitWarning: 'Límite de 5 horas: 85 % usado',
    limitReached: 'Límite de 5 horas alcanzado',
    reviewCommand: 'Revisar los cambios de esta carpeta',
    explainCommand: 'Explicar un archivo o una función',
  },
});

export type DemoStrings = (typeof demoStrings)['en'];

export function demoWords(language: Language | undefined): DemoStrings {
  return demoStrings[language ?? 'en'];
}
