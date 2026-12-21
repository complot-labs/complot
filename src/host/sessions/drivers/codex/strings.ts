/**
 * The driver's own words for the person. Words that belong to the tool (its
 * errors, warnings, model names, policies) are passed through untouched and
 * never appear here.
 */

import { defineStrings, type Language } from '../../../../shared/i18n.ts';

export const codexStrings = defineStrings({
  en: {
    notInstalled: 'Codex is not installed. Install it with npm, then check again.',
    overrideMissing: (path: string) =>
      `No Codex executable at ${path}. Fix the path in Settings, then check again.`,
    signedOut: 'Codex is not signed in',
    unsupported: (version: string, method: string) =>
      `This Codex (${version}) has no ${method}. Update Codex, then check again.`,
    startFailed: (detail: string) => `Codex could not start: ${detail}`,
    missingMethod: (method: string) => `This Codex version has no ${method}`,
    limitsNeedPlan: 'Codex reports its usage only when signed in with ChatGPT',
    exited: (detail: string) => `Codex stopped unexpectedly (${detail})`,
    /** Why a turn nobody watched was ended. */
    silent: (minutes: number) =>
      `Codex said nothing for ${minutes === 1 ? '1 minute' : `${minutes} minutes`}`,
    noFolder: (path: string) => `The folder ${path} does not exist. Choose an existing folder.`,
    turnRunning: 'A turn is already running. Steer it or wait for it to end.',
    noTurn: 'No turn is running',
    unknownOption: (control: string, value: string) => `${value} is not an option of ${control}`,
    unknownControl: (control: string) => `Codex has no control named ${control}`,
    compacted: 'Context compacted',
    // Persistent is Codex's word for its mode; the tool stopped offering it with the model.
    persistentUnavailable: 'Persistent is off: Codex no longer offers it with this model',
    // Long-running work waits between two checks, spending nothing.
    resting: (minutes: number) => `Codex rests for ${minutes} min, then checks again`,
    // The thread's goal, by the state Codex reports for it.
    goal: (status: string, objective: string) =>
      status === 'active'
        ? objective === ''
          ? 'Codex is pursuing a goal'
          : `Codex is pursuing a goal: ${objective}`
        : status === 'paused'
          ? 'Codex paused its goal'
          : status === 'blocked'
            ? 'Codex is blocked on its goal'
            : status === 'usageLimited'
              ? "Codex stopped its goal at the plan's usage limit"
              : status === 'budgetLimited'
                ? "Codex stopped its goal at the goal's token budget"
                : status === 'complete'
                  ? 'Codex reached its goal'
                  : status === 'cleared'
                    ? "Codex's goal was cleared"
                    : "Codex's goal changed",
    // Codex's Windows sandbox readiness (`notConfigured`, `updateRequired`), said in words.
    sandboxNotReady: (status: string) =>
      status === 'updateRequired'
        ? 'Codex reports that its Windows sandbox has to be set up again, and runs no command until it is'
        : status === 'notConfigured'
          ? 'Codex reports that its Windows sandbox is not set up, and runs no command until it is'
          : 'Codex reports that its Windows sandbox is not ready, and runs no command until it is',
    sandboxSetup: (status: string) =>
      status === 'updateRequired'
        ? 'Set up the Windows sandbox of Codex again, so it can run commands'
        : 'Set up the Windows sandbox of Codex, so it can run commands',
    sandboxLater: 'Not now',
    // After "Not now": what happens without the sandbox, and where the setup comes back.
    sandboxSkipped:
      "Codex's edits and commands fail until its sandbox is set up · a new thread offers the setup again",
    // After "Ask again" on the line above.
    sandboxAgain: 'The next message offers the setup again',
    sandboxReady: 'The Windows sandbox of Codex is set up',
    sandboxFailed: (error: string) => `Codex could not set up its Windows sandbox: ${error}`,
    sandboxNoAnswer: 'Codex did not say whether its Windows sandbox was set up',
    worldWritable: (paths: string, more: number) =>
      more > 0
        ? `Codex found folders anyone can write to: ${paths} and ${more} more`
        : `Codex found folders anyone can write to: ${paths}`,
    worldWritableScanFailed: 'Codex could not check which folders anyone can write to',
    rerouted: (from: string, to: string, reason: string) => `${from} → ${to} (${reason})`,
    toolServerFailed: (name: string, error: string) => `${name}: ${error}`,
    generateFailed: (detail: string) => `Codex could not write it: ${detail}`,
    // A request's choices: the app's verbs, with the scope the tool gives each decision.
    accept: 'Allow',
    acceptForSession: 'Allow for this session',
    acceptAlways: (command: string) => `Always allow ${command}`,
    networkAllow: (host: string) => `Always allow ${host}`,
    networkDeny: (host: string) => `Always block ${host}`,
    decline: 'Deny',
    cancel: 'Deny and stop',
    dismiss: 'Cancel',
    yes: 'Yes',
    no: 'No',
    grantTurn: 'Allow for this turn',
    grantSession: 'Allow for this session',
    networkAccess: 'Network access',
    readAccess: (paths: string) => `Read ${paths}`,
    writeAccess: (paths: string) => `Write ${paths}`,
    // The controls' names; their values are the tool's own words.
    model: 'Model',
    reasoningEffort: 'Reasoning effort',
    approvalPolicy: 'Approval policy',
    sandbox: 'Sandbox',
  },
  es: {
    notInstalled: 'Codex no está instalado. Instalarlo con npm y volver a verificar.',
    overrideMissing: (path: string) =>
      `No hay un ejecutable de Codex en ${path}. Corregir la ruta en Configuración y volver a verificar.`,
    signedOut: 'Codex no tiene la sesión iniciada',
    unsupported: (version: string, method: string) =>
      `Este Codex (${version}) no tiene ${method}. Actualizar Codex y volver a verificar.`,
    startFailed: (detail: string) => `Codex no pudo arrancar: ${detail}`,
    missingMethod: (method: string) => `Esta versión de Codex no tiene ${method}`,
    limitsNeedPlan: 'Codex informa de su uso solo con la sesión iniciada en ChatGPT',
    exited: (detail: string) => `Codex se detuvo de forma inesperada (${detail})`,
    silent: (minutes: number) =>
      `Codex no dijo nada en ${minutes === 1 ? '1 minuto' : `${minutes} minutos`}`,
    noFolder: (path: string) => `La carpeta ${path} no existe. Elegir una carpeta que exista.`,
    turnRunning: 'Ya hay un turno en curso. Redirigirlo o esperar a que termine.',
    noTurn: 'No hay ningún turno en curso',
    unknownOption: (control: string, value: string) => `${value} no es una opción de ${control}`,
    unknownControl: (control: string) => `Codex no tiene un control llamado ${control}`,
    compacted: 'Contexto compactado',
    persistentUnavailable: 'Persistent se apagó: Codex ya no lo ofrece con este modelo',
    resting: (minutes: number) => `Codex descansa ${minutes} min y vuelve a revisar`,
    goal: (status: string, objective: string) =>
      status === 'active'
        ? objective === ''
          ? 'Codex persigue un objetivo'
          : `Codex persigue un objetivo: ${objective}`
        : status === 'paused'
          ? 'Codex pausó su objetivo'
          : status === 'blocked'
            ? 'Codex está bloqueado en su objetivo'
            : status === 'usageLimited'
              ? 'Codex detuvo su objetivo en el límite de uso del plan'
              : status === 'budgetLimited'
                ? 'Codex detuvo su objetivo en el presupuesto de tokens del objetivo'
                : status === 'complete'
                  ? 'Codex alcanzó su objetivo'
                  : status === 'cleared'
                    ? 'El objetivo de Codex se quitó'
                    : 'El objetivo de Codex cambió',
    sandboxNotReady: (status: string) =>
      status === 'updateRequired'
        ? 'Codex indica que su sandbox de Windows se tiene que configurar de nuevo, y no ejecuta ningún comando hasta que lo esté'
        : status === 'notConfigured'
          ? 'Codex indica que su sandbox de Windows no está configurado, y no ejecuta ningún comando hasta que lo esté'
          : 'Codex indica que su sandbox de Windows no está listo, y no ejecuta ningún comando hasta que lo esté',
    sandboxSetup: (status: string) =>
      status === 'updateRequired'
        ? 'Configurar de nuevo el sandbox de Windows de Codex, para que pueda ejecutar comandos'
        : 'Configurar el sandbox de Windows de Codex, para que pueda ejecutar comandos',
    sandboxLater: 'Ahora no',
    sandboxSkipped:
      'Las ediciones y los comandos de Codex fallan hasta configurar su sandbox · un hilo nuevo vuelve a ofrecer la configuración',
    sandboxAgain: 'El próximo mensaje vuelve a ofrecer la configuración',
    sandboxReady: 'El sandbox de Windows de Codex está configurado',
    sandboxFailed: (error: string) => `Codex no pudo configurar su sandbox de Windows: ${error}`,
    sandboxNoAnswer: 'Codex no dijo si su sandbox de Windows quedó configurado',
    worldWritable: (paths: string, more: number) =>
      more > 0
        ? `Codex encontró carpetas en las que cualquiera puede escribir: ${paths} y ${more} más`
        : `Codex encontró carpetas en las que cualquiera puede escribir: ${paths}`,
    worldWritableScanFailed: 'Codex no pudo verificar en qué carpetas puede escribir cualquiera',
    rerouted: (from: string, to: string, reason: string) => `${from} → ${to} (${reason})`,
    toolServerFailed: (name: string, error: string) => `${name}: ${error}`,
    generateFailed: (detail: string) => `Codex no pudo escribirlo: ${detail}`,
    accept: 'Permitir',
    acceptForSession: 'Permitir en esta sesión',
    acceptAlways: (command: string) => `Permitir siempre ${command}`,
    networkAllow: (host: string) => `Permitir siempre ${host}`,
    networkDeny: (host: string) => `Bloquear siempre ${host}`,
    decline: 'Denegar',
    cancel: 'Denegar y detener',
    dismiss: 'Cancelar',
    yes: 'Sí',
    no: 'No',
    grantTurn: 'Permitir en este turno',
    grantSession: 'Permitir en esta sesión',
    networkAccess: 'Acceso a la red',
    readAccess: (paths: string) => `Leer ${paths}`,
    writeAccess: (paths: string) => `Escribir ${paths}`,
    model: 'Modelo',
    reasoningEffort: 'Esfuerzo de razonamiento',
    approvalPolicy: 'Política de aprobación',
    sandbox: 'Sandbox',
  },
});

export type CodexStrings = (typeof codexStrings)['en'];

export function stringsFor(language: Language | undefined): CodexStrings {
  return codexStrings[language ?? 'en'];
}
