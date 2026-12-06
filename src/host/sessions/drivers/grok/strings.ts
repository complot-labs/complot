/**
 * The Grok driver's own words for the person. Words that belong to Grok (its
 * errors, model names, mode names) are passed through untouched and never
 * appear here.
 */

import { defineStrings, type Language } from '../../../../shared/i18n.ts';

export const grokStrings = defineStrings({
  en: {
    notInstalled: 'Grok is not installed. Install it, then check again.',
    overrideMissing: (path: string) =>
      `No Grok executable at ${path}. Fix the path in Settings, then check again.`,
    signedOut: 'Grok is not signed in. Run grok login in a terminal, then check again.',
    probeFailed: (detail: string) => `Grok did not answer: ${detail}`,
    noAgentProtocol: (version: string) =>
      `This Grok (${version}) does not speak the agent protocol. Update Grok, then check again.`,
    questions: 'Grok asks for approvals over its agent protocol, but not open questions',
    steer: 'Grok takes a new message only between turns over its agent protocol',
    fork: 'Grok offers branching only in its own interface, not over its agent protocol',
    limits:
      'Grok reports plan usage only from its background service, which the app does not start. Run /usage inside Grok instead.',
    sandbox:
      'Grok has no sandbox on Windows: commands it runs can reach everything your account can',
    toolServerFailed: (name: string, reason: string) => `${name}: ${reason}`,
    decidedAlone:
      'Grok decided a call itself instead of asking you. Settings outside the app (Auto-review, or an approval you saved in Grok) decide here, and the app cannot override them.',
    // The controls' names; their values are the tool's own words.
    model: 'Model',
    reasoningEffort: 'Reasoning effort',
    permissionMode: 'Permission mode',
  },
  es: {
    notInstalled: 'Grok no está instalado. Instalarlo y volver a verificar.',
    overrideMissing: (path: string) =>
      `No hay un ejecutable de Grok en ${path}. Corregir la ruta en Configuración y volver a verificar.`,
    signedOut:
      'Grok no tiene sesión iniciada. Ejecutar grok login en una terminal y volver a verificar.',
    probeFailed: (detail: string) => `Grok no respondió: ${detail}`,
    noAgentProtocol: (version: string) =>
      `Este Grok (${version}) no habla el protocolo de agentes. Actualizar Grok y volver a verificar.`,
    questions:
      'Grok pide aprobaciones por su protocolo de agentes, pero no hace preguntas abiertas',
    steer: 'Grok acepta un mensaje nuevo solo entre turnos por su protocolo de agentes',
    fork: 'Grok permite ramificar solo en su propia interfaz, no por su protocolo de agentes',
    limits:
      'Grok informa del uso del plan solo desde su servicio en segundo plano, que la app no inicia. Se ve con /usage dentro de Grok.',
    sandbox:
      'Grok no tiene sandbox en Windows: los comandos que ejecuta llegan a todo lo que alcanza esta cuenta de Windows',
    toolServerFailed: (name: string, reason: string) => `${name}: ${reason}`,
    decidedAlone:
      'Grok decidió una llamada por su cuenta en vez de preguntarte. Aquí decide una configuración de fuera de la app (Auto-review, o una aprobación que guardaste en Grok), y la app no puede anularla.',
    model: 'Modelo',
    reasoningEffort: 'Esfuerzo de razonamiento',
    permissionMode: 'Modo de permisos',
  },
});

export type GrokStrings = (typeof grokStrings)['en'];

export function grokWords(language: Language | undefined): GrokStrings {
  return grokStrings[language ?? 'en'];
}
