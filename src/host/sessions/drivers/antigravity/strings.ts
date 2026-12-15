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
    signedOut: 'Antigravity is not signed in',
    probeFailed: (detail: string) => `Antigravity did not answer: ${detail}`,
    probeExit: (code: number | null) =>
      `Antigravity did not answer: ${code === null ? 'no exit code' : `exit code ${code}`}`,
    probeTimedOut: 'Antigravity did not answer: it took too long',
    approvals:
      'Antigravity cannot ask you for approval when the app drives it: whatever the chosen mode would ask about is refused, and the refusal is shown',
    questions: 'Antigravity cannot ask you questions when the app drives it',
    steer: 'Antigravity takes a new message only between turns',
    images: 'The app sends Antigravity text only: its message stream takes no pictures here',
    fork: 'Antigravity cannot branch a conversation from the command line',
    // Plan usage, read with its own `agy usage --json` (see limits.ts).
    limitsOldVersion: 'Antigravity reports its usage from version 1.5.22',
    limitsNotEligible: 'Antigravity says this account is not eligible',
    limitsApiKey: 'Antigravity has no plan usage for an API key',
    limitsNone: 'Antigravity reports no usage for this account',
    limitsTimedOut: 'Antigravity did not give its usage in time',
    limitsUnread: 'Antigravity gave its usage in a form the app cannot read',
    limitsFailed: (code: number | null) =>
      `Antigravity could not give its usage (${code === null ? 'no exit code' : `exit code ${code}`})`,
    // Seen with 1.4.4: a rule file in the session's folder is read; a tool server offered
    // from that folder is listed, and each call to it waits for a permission nobody can give.
    // Checked again on 1.4.4: an allow rule in a settings file inside that folder is not read,
    // and a hook there answering "allow" does not lift the refusal; only the tool's own
    // settings in the person's profile can.
    instructions: 'Antigravity reads instructions only from rule files, not per session',
    tools:
      "Antigravity asks before every call to the app's tools, and cannot ask when the app drives it",
    // The controls' names; their values are the tool's own words.
    model: 'Model',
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
    signedOut: 'Antigravity no tiene la sesión iniciada',
    probeFailed: (detail: string) => `Antigravity no respondió: ${detail}`,
    probeExit: (code: number | null) =>
      `Antigravity no respondió: ${code === null ? 'sin código de salida' : `código de salida ${code}`}`,
    probeTimedOut: 'Antigravity no respondió: tardó demasiado',
    approvals:
      'Antigravity no puede pedirte aprobación cuando lo maneja la app: lo que el modo elegido preguntaría se rechaza, y el rechazo se muestra',
    questions: 'Antigravity no puede hacerte preguntas cuando lo maneja la app',
    steer: 'Antigravity acepta un mensaje nuevo solo entre turnos',
    images: 'La app envía a Antigravity solo texto: su flujo de mensajes no lleva imágenes aquí',
    fork: 'Antigravity no puede ramificar una conversación desde la línea de comandos',
    limitsOldVersion: 'Antigravity informa de su uso desde la versión 1.5.22',
    limitsNotEligible: 'Antigravity indica que esta cuenta no es elegible',
    limitsApiKey: 'Antigravity no tiene uso del plan con una clave de API',
    limitsNone: 'Antigravity no informa del uso de esta cuenta',
    limitsTimedOut: 'Antigravity no dio su uso a tiempo',
    limitsUnread: 'Antigravity dio su uso en una forma que la app no puede leer',
    limitsFailed: (code: number | null) =>
      `Antigravity no pudo dar su uso (${code === null ? 'sin código de salida' : `código de salida ${code}`})`,
    instructions: 'Antigravity lee instrucciones solo de archivos de reglas, no por sesión',
    tools:
      'Antigravity pide permiso antes de cada llamada a las herramientas de la app, y no puede pedirlo cuando lo maneja la app',
    model: 'Modelo',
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
