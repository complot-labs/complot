/**
 * The OpenCode driver's own words for the person. Words that belong to
 * OpenCode (its model, agent and variant names, its errors and its choices
 * on an approval) are passed through untouched and never appear here.
 */

import { defineStrings, type Language } from '../../../../shared/i18n.ts';

export const openCodeStrings = defineStrings({
  en: {
    notInstalled: 'OpenCode is not installed. Install it, then check again.',
    overrideMissing: (path: string) =>
      `No OpenCode executable at ${path}. Fix the path in Settings, then check again.`,
    signedOut:
      'OpenCode has no model it can use. Run opencode auth login in a terminal, then check again.',
    probeFailed: (detail: string) => `OpenCode did not answer: ${detail}`,
    questions: 'OpenCode asks for approvals over its agent protocol, but not open questions',
    steer: 'OpenCode takes a new message only between turns over its agent protocol',
    // It reports what a session costs and its context, with no ceiling (1.19.6): no plan figure.
    limits: 'OpenCode reports cost, not plan usage',
    instructions:
      'OpenCode takes extra instructions only from its own rule files, not per session over its agent protocol',
    sandbox:
      'OpenCode has no sandbox on Windows: commands it runs can reach everything your account can',
    // The controls' names; their values are the tool's own words.
    model: 'Model',
    permissions: 'Permissions',
    askFirst: 'Ask first',
    askFirstHint: 'Asks before edits, commands, work outside the project and acting on a page',
    asConfigured: 'As configured',
    asConfiguredHint: "OpenCode's own permission settings, unchanged",
    free: 'Free',
    agent: 'Agent',
    variant: 'Variant',
  },
  es: {
    notInstalled: 'OpenCode no está instalado. Instalarlo y volver a verificar.',
    overrideMissing: (path: string) =>
      `No hay un ejecutable de OpenCode en ${path}. Corregir la ruta en Configuración y volver a verificar.`,
    signedOut:
      'OpenCode no tiene ningún modelo que pueda usar. Ejecutar opencode auth login en una terminal y volver a verificar.',
    probeFailed: (detail: string) => `OpenCode no respondió: ${detail}`,
    questions:
      'OpenCode pide aprobaciones por su protocolo de agentes, pero no hace preguntas abiertas',
    steer: 'OpenCode acepta un mensaje nuevo solo entre turnos por su protocolo de agentes',
    limits: 'OpenCode informa del costo, no del uso del plan',
    instructions:
      'OpenCode toma instrucciones extra solo de sus propios archivos de reglas, no por sesión en su protocolo de agentes',
    sandbox:
      'OpenCode no tiene sandbox en Windows: los comandos que ejecuta llegan a todo lo que alcanza esta cuenta de Windows',
    model: 'Modelo',
    permissions: 'Permisos',
    askFirst: 'Preguntar antes',
    askFirstHint:
      'Pregunta antes de editar, ejecutar comandos, salir del proyecto o actuar en una página',
    asConfigured: 'Según su configuración',
    asConfiguredHint: 'Los permisos de OpenCode, sin cambios',
    free: 'Gratis',
    agent: 'Agente',
    variant: 'Variante',
  },
});

export type OpenCodeStrings = (typeof openCodeStrings)['en'];

export function openCodeWords(language: Language | undefined): OpenCodeStrings {
  return openCodeStrings[language ?? 'en'];
}
