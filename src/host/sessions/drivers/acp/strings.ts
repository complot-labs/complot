/**
 * The words the shared protocol layer writes itself, for any agent. The
 * agent's name is filled in; everything the agent says is passed through
 * untouched and never appears here.
 */

import { defineStrings, type Language } from '../../../../shared/i18n.ts';
import type { AcpWords } from './session.ts';

export const acpStrings = defineStrings({
  en: {
    turnRunning: 'A turn is already running. Wait for it to end or stop it.',
    notRunning: (tool: string) =>
      `${tool} is not running for this thread. Send again to restart it.`,
    exited: (tool: string, detail: string) => `${tool} stopped unexpectedly (${detail})`,
    startFailed: (tool: string, detail: string) => `${tool} could not start: ${detail}`,
    resumeUnsupported: (tool: string) =>
      `This ${tool} version cannot continue an earlier conversation. Update ${tool}, then try again.`,
    forkUnsupported: (tool: string) =>
      `This ${tool} version cannot branch a conversation. Update ${tool}, then try again.`,
    unknownControl: (tool: string, id: string) => `${tool} has no control named ${id}`,
    unknownOption: (control: string, value: string) => `${value} is not an option of ${control}`,
    refused: (tool: string) => `${tool} declined to answer this request`,
    maxTokens: (tool: string) => `${tool} stopped: the answer reached its length limit`,
    maxTurnRequests: (tool: string) => `${tool} stopped: the turn reached its step limit`,
    imageType: (name: string) => `${name} is not a PNG, JPEG, GIF or WebP picture`,
    imageTooLarge: (name: string, megabytes: number) =>
      `${name} is larger than ${megabytes} MB. Attach a smaller picture.`,
    unreadable: (name: string) => `${name} could not be read. Check that the file still exists.`,
    /** One quiet line: the tool has sent nothing for a while; the turn goes on waiting. */
    silent: (tool: string, span: string) => `${tool} has said nothing for ${span}`,
    /** Why a turn nobody watched was ended. */
    silentEnded: (tool: string, span: string) => `${tool} said nothing for ${span}`,
    seconds: (count: number) => (count === 1 ? '1 second' : `${count} seconds`),
    minutes: (count: number) => (count === 1 ? '1 minute' : `${count} minutes`),
  },
  es: {
    turnRunning: 'Ya hay un turno en curso. Esperar a que termine o detenerlo.',
    notRunning: (tool: string) =>
      `${tool} no está en marcha para este hilo. Enviar de nuevo lo reinicia.`,
    exited: (tool: string, detail: string) => `${tool} se detuvo de forma inesperada (${detail})`,
    startFailed: (tool: string, detail: string) => `${tool} no pudo arrancar: ${detail}`,
    resumeUnsupported: (tool: string) =>
      `Esta versión de ${tool} no puede continuar una conversación anterior. Actualizar ${tool} y volver a intentarlo.`,
    forkUnsupported: (tool: string) =>
      `Esta versión de ${tool} no puede ramificar una conversación. Actualizar ${tool} y volver a intentarlo.`,
    unknownControl: (tool: string, id: string) => `${tool} no tiene un control llamado ${id}`,
    unknownOption: (control: string, value: string) => `${value} no es una opción de ${control}`,
    refused: (tool: string) => `${tool} se negó a responder esta solicitud`,
    maxTokens: (tool: string) => `${tool} se detuvo: la respuesta llegó a su límite de longitud`,
    maxTurnRequests: (tool: string) => `${tool} se detuvo: el turno llegó a su límite de pasos`,
    imageType: (name: string) => `${name} no es una imagen PNG, JPEG, GIF ni WebP`,
    imageTooLarge: (name: string, megabytes: number) =>
      `${name} pesa más de ${megabytes} MB. Adjunta una imagen más pequeña.`,
    unreadable: (name: string) =>
      `No se pudo leer ${name}. Verificar que el archivo siga existiendo.`,
    silent: (tool: string, span: string) => `${tool} no dice nada desde hace ${span}`,
    silentEnded: (tool: string, span: string) => `${tool} no dijo nada en ${span}`,
    seconds: (count: number) => (count === 1 ? '1 segundo' : `${count} segundos`),
    minutes: (count: number) => (count === 1 ? '1 minuto' : `${count} minutos`),
  },
});

/** A stretch of time in words: seconds under two minutes, whole minutes after. */
function span(s: (typeof acpStrings)['en'], ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 120 ? s.seconds(seconds) : s.minutes(Math.floor(seconds / 60));
}

/** The protocol layer's words for one agent, in one language. */
export function acpWords(tool: string, language: Language | undefined): AcpWords {
  const s = acpStrings[language ?? 'en'];
  return {
    silent: (ms) => s.silent(tool, span(s, ms)),
    silentEnded: (ms) => s.silentEnded(tool, span(s, ms)),
    turnRunning: s.turnRunning,
    notRunning: s.notRunning(tool),
    exited: (detail) => s.exited(tool, detail),
    startFailed: (detail) => s.startFailed(tool, detail),
    resumeUnsupported: s.resumeUnsupported(tool),
    forkUnsupported: s.forkUnsupported(tool),
    unknownControl: (id) => s.unknownControl(tool, id),
    unknownOption: s.unknownOption,
    refused: s.refused(tool),
    maxTokens: s.maxTokens(tool),
    maxTurnRequests: s.maxTurnRequests(tool),
    imageType: s.imageType,
    imageTooLarge: s.imageTooLarge,
    unreadable: s.unreadable,
  };
}
