/** Words of the Apps page, an agent's apps and its watches. Service names stay the services' own. */
import { defineStrings, laHora } from '../../../../shared/i18n';

/** How often a watch looks, inside a sentence: "every second", "every 5 min", "once a day". */
function lookPaceEn(seconds: number): string {
  if (seconds === 1) return 'every second';
  if (seconds < 60) return `every ${seconds} s`;
  if (seconds === 60) return 'every minute';
  if (seconds < 3600) return `every ${Math.round(seconds / 60)} min`;
  if (seconds === 3600) return 'every hour';
  if (seconds < 86400) return `every ${Math.round(seconds / 3600)} h`;
  return 'once a day';
}

function lookPaceEs(seconds: number): string {
  if (seconds === 1) return 'cada segundo';
  if (seconds < 60) return `cada ${seconds} s`;
  if (seconds === 60) return 'cada minuto';
  if (seconds < 3600) return `cada ${Math.round(seconds / 60)} min`;
  if (seconds === 3600) return 'cada hora';
  if (seconds < 86400) return `cada ${Math.round(seconds / 3600)} h`;
  return 'una vez al día';
}

export const appsStrings = defineStrings({
  en: {
    search: 'Search apps',
    allApps: 'All apps',
    yourApps: 'Your apps',
    toBegin: 'To begin with',
    results: 'Results',
    notOffered: 'Not offered',
    seeAll: 'See all',
    noMatch: (query: string) => `No app matches “${query}”`,
    custom: 'Custom',

    connect: 'Connect',
    connected: 'Connected',
    reconnect: 'Reconnect',
    tryAgain: 'Try again',
    stop: 'Stop',
    remove: 'Remove',
    test: 'Test',
    signingIn: 'Waiting for the browser',
    connectedTools: (count: number) =>
      count === 1 ? 'Connected · 1 tool' : `Connected · ${count} tools`,
    lapsed: 'Sign-in lapsed',
    // The card where an agent stopped.
    cardSignIn: (app: string) => `${app} needs your sign-in again`,
    cardKey: (app: string) => `${app} needs a new key`,
    cardPassword: (app: string) => `${app} needs a new app password`,
    cardAddress: (app: string) => `${app} needs its address again`,
    failedDenied: 'The sign-in was declined',
    failedTimeout: 'Nobody finished the sign-in in time',
    failedCancelled: 'The sign-in was stopped',
    failedNoSignIn: 'This server asks for no sign-in: add it as a custom app',
    failedUnsupported: 'This service lets no new app register itself',
    failedUnreachable: 'The service did not answer',
    failedRefused: 'The service refused the sign-in',
    failedStorage: 'The sign-in could not be stored safely',
    failedUnknownClient: (app: string) => `${app} does not know this client ID`,
    failedWrongSecret: (app: string) => `${app} refused the secret`,
    failedRedirect: (app: string) =>
      `Your app on ${app} does not list this return address. Add it there, then try again.`,
    failedPortBusy: (port: number) =>
      `Another program uses port ${port} on this computer. Close it, then try again.`,
    pasteAgain: 'Paste it again',
    pasteSecretAgain: 'Paste the secret again',
    tools: (count: number) => (count === 1 ? '1 tool' : `${count} tools`),
    agents: (count: number) =>
      count === 0 ? 'No agent' : count === 1 ? '1 agent' : `${count} agents`,
    signOutTitle: (app: string, agent: string) => `Sign out of ${app} on ${agent}’s computer?`,
    removeTitle: (name: string) => `Remove ${name}?`,
    removeBody: 'Agents stop using it and its watches end. Its sign-in is forgotten.',

    // What a connected app that is not listed reaches.
    lineAdded: 'A server you added',
    lineAddedTools: (count: number) =>
      count === 1 ? 'A server you added, with 1 tool' : `A server you added, with ${count} tools`,
    lineCommand: 'A program on this computer',
    lineSite: (host: string) => `Signed in at ${host}`,

    // Signed in on an agent's computer.
    signIn: 'Sign in',
    onComputerOf: (agent: string) => `${agent}’s computer`,
    signInNeedsAgent: 'Create an agent first: the sign-in stays on its computer',
    gmailRefusal: 'Google may refuse to sign in from a browser inside an app',
    siteSignedIn: (agent: string) => `Signed in on ${agent}’s computer`,
    siteSigningIn: (agent: string) => `Signing in on ${agent}’s computer`,
    siteSignedOutOn: (agent: string) => `Signed out on ${agent}’s computer`,
    siteExpiredOn: (agent: string) => `The site signed it out on ${agent}’s computer`,
    siteNotSignedIn: (agent: string) => `Not signed in on ${agent}’s computer`,
    siteCan: (agent: string, app: string) => `${agent} can do anything in ${app} that you can`,
    signOut: 'Sign out',
    signInAgain: 'Sign in again',
    openComputer: 'Open computer',
    siteRemoveBody: 'The sign-in is erased from that agent’s browser, and its watches end',

    // Watches.
    watches: 'Watches',
    watchAdd: 'Add a watch',
    watchNone: 'No watches',
    watchNeedsApp: 'Connect a mail app to watch it',
    watchOpenApps: 'Open Settings',
    watchApp: 'App',
    watchInstruction: 'When something new arrives',
    watchInstructionHint: 'Tell me if a client writes about an invoice',
    watchEvery: 'Check every',
    // What the pace means, said before saving: the app looks, the agent is woken only on a change.
    watchLooksLine: (seconds: number, agent: string) =>
      `Looks ${lookPaceEn(seconds)}. Wakes ${agent} only when something changes.`,
    watchLooksMail: (seconds: number, agent: string) =>
      `Looks ${lookPaceEn(seconds)}. Wakes ${agent} only when new mail arrives.`,
    watchLimit: 'Set a limit',
    watchNoLimit: 'No limit: every change is told',
    watchAtMost: (count: number) =>
      count === 1 ? 'At most once an hour' : `At most ${count} an hour`,
    // When a watch wakes its agent, first on its line.
    watchWhenChanges: 'When it changes',
    watchWhenMail: 'When mail arrives',
    watchWhenAppears: (words: string) => `When “${words}” appears`,
    watchWhenDisappears: (words: string) => `When “${words}” disappears`,
    watchWhenAbove: (value: string) => `When it goes above ${value}`,
    watchWhenBelow: (value: string) => `When it goes below ${value}`,
    watchWhenGains: 'When a new item arrives',
    watchQuiet: 'Quiet hours',
    watchQuietFrom: 'From',
    watchQuietTo: 'To',
    watchPerHour: (agent: string) => `Wake ${agent} at most`,
    watchPerHourUnit: 'times an hour',
    watchActs: 'Act without asking',
    watchActsLine: 'Its wakes may send, move and delete without asking first',
    watchSiteAsks: 'In its browser, sending and deleting always ask first',
    /** Its permission asks nothing: a watch's own switch does not apply. */
    watchFree: 'Its wakes act without asking: its permission asks nothing',
    watchSiteFeed: (app: string) => `Reads ${app}’s unread list · not a documented way`,
    watchSave: 'Save',
    watchCancel: 'Cancel',
    watchEdit: 'Edit',
    watchRemove: 'Remove',
    watchMore: 'More',
    watchRemoveTitle: 'Remove this watch?',
    watchRemoveBody:
      'The app stops looking. What the agent already said stays in its conversation.',
    watchPause: 'Pause',
    watchResume: 'Resume',
    watchPaused: 'Paused',
    watchEveryWords: (minutes: number) => (minutes === 1 ? 'Every minute' : `Every ${minutes} min`),
    watchQuietWords: (from: string, to: string) => `Quiet ${from}–${to}`,
    watchPerHourWords: (count: number) =>
      count === 1 ? 'At most 1 wake an hour' : `At most ${count} wakes an hour`,
    watchActsWords: 'Acts without asking',
    watchLog: 'Checks',
    watchNoLooks: 'Not checked yet',
    lookFirst: (count: number) =>
      count === 1 ? 'First check · 1 already there' : `First check · ${count} already there`,
    lookNothing: (looks: number) => (looks === 1 ? 'Nothing new' : `Nothing new · ${looks} checks`),
    lookWoke: (agent: string, count: number) =>
      count === 1 ? `Woke ${agent} · 1 new` : `Woke ${agent} · ${count} new`,
    lookCeiling: (count: number) => `${count} new · waits for the next hour`,
    lookQuiet: 'Quiet hours',
    lookPaused: 'Agent paused',
    lookLapsed: 'Signed out',
    lookNoLister: 'The app has no tool that lists what arrives',
    lookNoFeed: 'The site gives this browser no list of what arrives',
    lookUnreachable: 'The app did not answer',
    lookAppGone: 'The app was removed',
    lookFailed: (detail: string) =>
      detail === '' ? 'The check failed' : `The check failed · ${detail}`,
    watchMarker: (app: string, count: number) =>
      count === 1 ? `Watch · ${app} · 1 new` : `Watch · ${app} · ${count} new`,
    // Watches of every kind: a page, an address, an app's tool, mail.
    watchEmpty: (agent: string) =>
      `Ask ${agent} to keep an eye on something: “Tell me when the score changes”`,
    watchKind: 'What to watch',
    watchKindMail: 'Mail',
    watchKindAddress: 'A web address',
    watchKindPage: 'A page in its browser',
    watchKindTool: 'An app',
    watchKindsMore: (agent: string) => `For a page in its browser or an app’s tool, ask ${agent}`,
    watchName: 'Name',
    watchAddress: 'Web address',
    watchAddressHint: 'https://scores.example.com/live.json',
    watchPart: 'Which part',
    watchPartAll: 'Everything',
    watchPartReading: 'Reading the address…',
    watchPartFailed: (detail: string) => `Could not read it · ${detail}`,
    watchPartRead: 'Read it',
    watchThen: 'Then',
    watchThenHint: 'Tell me the new score',
    watchWake: (agent: string) => `Wake ${agent} when`,
    watchTestChanges: 'Anything changes',
    watchTestAppears: 'Words appear',
    watchTestDisappears: 'Words disappear',
    watchTestAbove: 'A number goes above',
    watchTestBelow: 'A number goes below',
    watchTestGains: 'A list gets a new item',
    watchTestWords: 'Words',
    watchTestNumber: 'Number',
    watchReason: 'Why',
    watchReasonHint: 'You want the final score',
    watchLasts: 'How long',
    watchLastsAlways: 'Always',
    watchLastsUntil: 'Until a date',
    watchLastsWhen: 'Until something happens',
    watchLastsOnce: 'Once, then it ends',
    watchLastsDate: 'Last day',
    watchLastsTime: 'Time',
    watchLastsCondition: 'Until',
    watchLastsConditionHint: 'The match ends',
    watchPace: (seconds: number) =>
      seconds === 1
        ? 'Every second'
        : seconds < 60
          ? `Every ${seconds} s`
          : seconds === 60
            ? 'Every minute'
            : seconds < 3600
              ? `Every ${Math.round(seconds / 60)} min`
              : seconds === 3600
                ? 'Every hour'
                : seconds < 86400
                  ? `Every ${Math.round(seconds / 3600)} h`
                  : 'Every day',
    watchLookedAgo: (seconds: number) => `Checked ${seconds} s ago`,
    watchLookedAt: (when: string) => `Checked ${when}`,
    watchChangedAt: (when: string) => `Changed ${when}`,
    watchNotLooked: 'Not checked yet',
    watchUntil: (when: string) => `Until ${when}`,
    watchUntilDay: (day: string, time: string) => `Until ${day} at ${time}`,
    watchUntilWhen: (condition: string) => `Until ${condition}`,
    watchOnce: 'Once',
    watchStoppedSignedOut: 'Signed out',
    watchSignIn: 'Sign in',
    watchSignInLabel: (agent: string) => `Sign in on ${agent}’s computer`,
    watchStoppedBlocked: 'The site is blocked for this agent',
    watchStoppedGone: 'What it checked is gone',
    watchStoppedRefused: 'The site refuses its checks',
    watchNothingToDo: 'Nothing to do from here',
    watchUnblock: 'Unblock',
    watchUnblockLabel: (agent: string) => `Unblock the site for ${agent} and turn the watch on`,
    watchRemoveLabel: (name: string) => `Remove ${name}`,
    watchStoppedFailing: 'Failed 3 checks in a row',
    watchStoppedTurns: (agent: string) => `${agent} failed 3 times with a change`,
    watchTurnOn: 'Turn on',
    watchEnded: 'Ended',
    watchEndedDate: 'Its end date came',
    watchEndedAgent: 'Ended by the agent',
    watchStartAgain: 'Start again',
    lookFirstRead: 'First check',
    lookSame: (looks: number) => (looks === 1 ? 'No change' : `No change · ${looks} checks`),
    lookWokeLine: (agent: string, line: string) => `Woke ${agent} · ${line}`,
    lookWokeItems: (agent: string, count: number) =>
      count === 1 ? `Woke ${agent} · 1 new` : `Woke ${agent} · ${count} new`,
    lookHeldWindow: 'Changed · told with the next wake',
    lookHeldRunning: 'Changed · told after the agent’s turn',
    lookHeldWaiting: 'Changed · waits for your answer to the agent',
    lookHeldLimit: 'Changed · told when the plan limit resets',
    lookHeldSignIn: 'Changed · told once the tool is signed in',
    lookTurnFailed: (agent: string) => `Changed · ${agent} failed, told again soon`,
    lookCeilingLine: 'Changed · waits for the next hour',
    lookSignedOut: 'Signed out',
    lookBlocked: 'The site is blocked',
    lookGone: 'What it checks is not there',
    lookSiteDown: 'The site did not answer',
    lookStopped: 'Turned off after failing',
    lookEnded: 'Ended',
  },
  es: {
    search: 'Buscar aplicaciones',
    allApps: 'Todas las aplicaciones',
    yourApps: 'Agregadas',
    toBegin: 'Para empezar',
    results: 'Resultados',
    notOffered: 'No disponibles',
    seeAll: 'Ver todas',
    noMatch: (query: string) => `Ninguna aplicación coincide con «${query}»`,
    custom: 'Propia',

    connect: 'Conectar',
    connected: 'Conectada',
    reconnect: 'Volver a conectar',
    tryAgain: 'Reintentar',
    stop: 'Detener',
    remove: 'Quitar',
    test: 'Probar',
    signingIn: 'Esperando al navegador',
    connectedTools: (count: number) =>
      count === 1 ? 'Conectada · 1 herramienta' : `Conectada · ${count} herramientas`,
    lapsed: 'Sesión caducada',
    cardSignIn: (app: string) => `${app} necesita iniciar sesión otra vez`,
    cardKey: (app: string) => `${app} necesita una clave nueva`,
    cardPassword: (app: string) => `${app} necesita una contraseña de aplicación nueva`,
    cardAddress: (app: string) => `${app} necesita otra vez su dirección`,
    failedDenied: 'Se rechazó el inicio de sesión',
    failedTimeout: 'Nadie terminó el inicio de sesión a tiempo',
    failedCancelled: 'Se detuvo el inicio de sesión',
    failedNoSignIn: 'Este servidor no pide inicio de sesión: se agrega como otra aplicación',
    failedUnsupported: 'Este servicio no deja que una aplicación nueva se registre',
    failedUnreachable: 'El servicio no respondió',
    failedRefused: 'El servicio rechazó el inicio de sesión',
    failedStorage: 'No se pudo guardar el inicio de sesión de forma segura',
    failedUnknownClient: (app: string) => `${app} no conoce este ID de cliente`,
    failedWrongSecret: (app: string) => `${app} rechazó el secreto`,
    failedRedirect: (app: string) =>
      `La app registrada en ${app} no tiene esta dirección de vuelta. Agregarla allí y reintentar.`,
    failedPortBusy: (port: number) =>
      `Otro programa usa el puerto ${port} de este equipo. Cerrarlo y reintentar.`,
    pasteAgain: 'Volver a pegarlo',
    pasteSecretAgain: 'Volver a pegar el secreto',
    tools: (count: number) => (count === 1 ? '1 herramienta' : `${count} herramientas`),
    agents: (count: number) =>
      count === 0 ? 'Ningún agente' : count === 1 ? '1 agente' : `${count} agentes`,
    signOutTitle: (app: string, agent: string) =>
      `¿Cerrar la sesión de ${app} en la computadora de ${agent}?`,
    removeTitle: (name: string) => `¿Quitar ${name}?`,
    removeBody:
      'Los agentes dejan de usarla y sus vigilancias terminan. Se olvida su inicio de sesión.',

    lineAdded: 'Un servidor agregado',
    lineAddedTools: (count: number) =>
      count === 1
        ? 'Un servidor agregado, con 1 herramienta'
        : `Un servidor agregado, con ${count} herramientas`,
    lineCommand: 'Un programa de este equipo',
    lineSite: (host: string) => `Sesión iniciada en ${host}`,

    signIn: 'Iniciar sesión',
    onComputerOf: (agent: string) => `La computadora de ${agent}`,
    signInNeedsAgent: 'Hace falta crear un agente: la sesión queda en su computadora',
    gmailRefusal: 'Google puede rechazar el inicio de sesión desde una aplicación',
    siteSignedIn: (agent: string) => `Sesión iniciada en la computadora de ${agent}`,
    siteSigningIn: (agent: string) => `Iniciando sesión en la computadora de ${agent}`,
    siteSignedOutOn: (agent: string) => `Sesión cerrada en la computadora de ${agent}`,
    siteExpiredOn: (agent: string) => `El sitio cerró la sesión en la computadora de ${agent}`,
    siteNotSignedIn: (agent: string) => `Sin sesión en la computadora de ${agent}`,
    siteCan: (agent: string, app: string) =>
      `${agent} puede hacer en ${app} todo lo que permite la sesión`,
    signOut: 'Cerrar sesión',
    signInAgain: 'Volver a iniciar sesión',
    openComputer: 'Abrir la computadora',
    siteRemoveBody: 'Se borra su sesión del navegador de ese agente y sus vigilancias terminan',

    watches: 'Vigilancias',
    watchAdd: 'Agregar una vigilancia',
    watchNone: 'Sin vigilancias',
    watchNeedsApp: 'Hace falta conectar una aplicación de correo para vigilarla',
    watchOpenApps: 'Abrir Configuración',
    watchApp: 'Aplicación',
    watchInstruction: 'Cuando llegue algo nuevo',
    watchInstructionHint: 'Avisar si un cliente escribe sobre una factura',
    watchEvery: 'Revisar cada',
    watchLooksLine: (seconds: number, agent: string) =>
      `Mira ${lookPaceEs(seconds)}. Despierta a ${agent} solo cuando algo cambia.`,
    watchLooksMail: (seconds: number, agent: string) =>
      `Mira ${lookPaceEs(seconds)}. Despierta a ${agent} solo cuando llega correo nuevo.`,
    watchLimit: 'Poner un límite',
    watchNoLimit: 'Sin límite: se avisa cada cambio',
    watchAtMost: (count: number) =>
      count === 1 ? 'Como máximo una vez por hora' : `Como máximo ${count} por hora`,
    watchWhenChanges: 'Cuando cambia',
    watchWhenMail: 'Cuando llega correo',
    watchWhenAppears: (words: string) => `Cuando aparece «${words}»`,
    watchWhenDisappears: (words: string) => `Cuando desaparece «${words}»`,
    watchWhenAbove: (value: string) => `Cuando pasa de ${value}`,
    watchWhenBelow: (value: string) => `Cuando baja de ${value}`,
    watchWhenGains: 'Cuando llega un elemento nuevo',
    watchQuiet: 'Horas de silencio',
    watchQuietFrom: 'Desde',
    watchQuietTo: 'Hasta',
    watchPerHour: (agent: string) => `Despertar a ${agent} como máximo`,
    watchPerHourUnit: 'veces por hora',
    watchActs: 'Actuar sin preguntar',
    watchActsLine: 'Al despertar puede enviar, mover y borrar sin preguntar antes',
    watchSiteAsks: 'En su navegador, enviar y borrar siempre preguntan antes',
    watchFree: 'Al despertar actúa sin preguntar: su permiso no pregunta nada',
    watchSiteFeed: (app: string) =>
      `Lee la lista de no leídos de ${app} · no es una forma documentada`,
    watchSave: 'Guardar',
    watchCancel: 'Cancelar',
    watchEdit: 'Editar',
    watchRemove: 'Quitar',
    watchMore: 'Más',
    watchRemoveTitle: '¿Quitar esta vigilancia?',
    watchRemoveBody:
      'La aplicación deja de mirar. Lo que el agente ya dijo sigue en su conversación.',
    watchPause: 'Pausar',
    watchResume: 'Reanudar',
    watchPaused: 'En pausa',
    watchEveryWords: (minutes: number) => (minutes === 1 ? 'Cada minuto' : `Cada ${minutes} min`),
    watchQuietWords: (from: string, to: string) => `Silencio ${from}–${to}`,
    watchPerHourWords: (count: number) =>
      count === 1
        ? 'Lo despierta como máximo 1 vez por hora'
        : `Lo despierta como máximo ${count} veces por hora`,
    watchActsWords: 'Actúa sin preguntar',
    watchLog: 'Revisiones',
    watchNoLooks: 'Todavía no revisó',
    lookFirst: (count: number) =>
      count === 1 ? 'Primera revisión · 1 ya estaba' : `Primera revisión · ${count} ya estaban`,
    lookNothing: (looks: number) =>
      looks === 1 ? 'Nada nuevo' : `Nada nuevo · ${looks} revisiones`,
    lookWoke: (agent: string, count: number) =>
      count === 1 ? `Despertó a ${agent} · 1 nuevo` : `Despertó a ${agent} · ${count} nuevos`,
    lookCeiling: (count: number) =>
      count === 1
        ? '1 nuevo · espera a la próxima hora'
        : `${count} nuevos · esperan a la próxima hora`,
    lookQuiet: 'Horas de silencio',
    lookPaused: 'Agente en pausa',
    lookLapsed: 'Sesión cerrada',
    lookNoLister: 'La aplicación no tiene una herramienta que liste lo que llega',
    lookNoFeed: 'El sitio no le da a este navegador una lista de lo que llega',
    lookUnreachable: 'La aplicación no respondió',
    lookAppGone: 'Se quitó la aplicación',
    lookFailed: (detail: string) =>
      detail === '' ? 'La revisión falló' : `La revisión falló · ${detail}`,
    watchMarker: (app: string, count: number) =>
      count === 1 ? `Vigilancia · ${app} · 1 nuevo` : `Vigilancia · ${app} · ${count} nuevos`,
    watchEmpty: (agent: string) =>
      `Se le puede pedir a ${agent} que vigile algo: «Avisar cuando cambie el marcador»`,
    watchKind: 'Qué vigilar',
    watchKindMail: 'Correo',
    watchKindAddress: 'Una dirección web',
    watchKindPage: 'Una página en su navegador',
    watchKindTool: 'Una aplicación',
    watchKindsMore: (agent: string) =>
      `Para una página en su navegador o la herramienta de una aplicación, se le pide a ${agent}`,
    watchName: 'Nombre',
    watchAddress: 'Dirección web',
    watchAddressHint: 'https://resultados.example.com/vivo.json',
    watchPart: 'Qué parte',
    watchPartAll: 'Todo',
    watchPartReading: 'Leyendo la dirección…',
    watchPartFailed: (detail: string) => `No se pudo leer · ${detail}`,
    watchPartRead: 'Leer',
    watchThen: 'Entonces',
    watchThenHint: 'Avisar el nuevo marcador',
    watchWake: (agent: string) => `Despertar a ${agent} cuando`,
    watchTestChanges: 'Cambie algo',
    watchTestAppears: 'Aparezcan unas palabras',
    watchTestDisappears: 'Desaparezcan unas palabras',
    watchTestAbove: 'Un número supere',
    watchTestBelow: 'Un número baje de',
    watchTestGains: 'Una lista sume un elemento',
    watchTestWords: 'Palabras',
    watchTestNumber: 'Número',
    watchReason: 'Para qué',
    watchReasonHint: 'Saber el resultado final',
    watchLasts: 'Duración',
    watchLastsAlways: 'Siempre',
    watchLastsUntil: 'Hasta una fecha',
    watchLastsWhen: 'Hasta que pase algo',
    watchLastsOnce: 'Una vez y termina',
    watchLastsDate: 'Último día',
    watchLastsTime: 'Hora',
    watchLastsCondition: 'Hasta que',
    watchLastsConditionHint: 'Termine el partido',
    watchPace: (seconds: number) =>
      seconds === 1
        ? 'Cada segundo'
        : seconds < 60
          ? `Cada ${seconds} s`
          : seconds === 60
            ? 'Cada minuto'
            : seconds < 3600
              ? `Cada ${Math.round(seconds / 60)} min`
              : seconds === 3600
                ? 'Cada hora'
                : seconds < 86400
                  ? `Cada ${Math.round(seconds / 3600)} h`
                  : 'Cada día',
    watchLookedAgo: (seconds: number) => `Revisó hace ${seconds} s`,
    watchLookedAt: (when: string) => `Revisó ${when}`,
    watchChangedAt: (when: string) => `Cambió ${when}`,
    watchNotLooked: 'Todavía no revisó',
    watchUntil: (when: string) => `Hasta ${when}`,
    watchUntilDay: (day: string, time: string) => `Hasta el ${day} a ${laHora(time)} ${time}`,
    watchUntilWhen: (condition: string) => `Hasta que ${condition}`,
    watchOnce: 'Una vez',
    watchStoppedSignedOut: 'Sesión cerrada',
    watchSignIn: 'Iniciar sesión',
    watchSignInLabel: (agent: string) => `Iniciar sesión en la computadora de ${agent}`,
    watchStoppedBlocked: 'El sitio está bloqueado para este agente',
    watchStoppedGone: 'Lo que revisaba ya no está',
    watchStoppedRefused: 'El sitio rechaza sus revisiones',
    watchNothingToDo: 'Nada que hacer desde aquí',
    watchUnblock: 'Desbloquear',
    watchUnblockLabel: (agent: string) =>
      `Desbloquear el sitio para ${agent} y activar la vigilancia`,
    watchRemoveLabel: (name: string) => `Quitar ${name}`,
    watchStoppedFailing: 'Falló 3 revisiones seguidas',
    watchStoppedTurns: (agent: string) => `${agent} falló 3 veces con un cambio`,
    watchTurnOn: 'Activar',
    watchEnded: 'Terminada',
    watchEndedDate: 'Llegó su fecha de fin',
    watchEndedAgent: 'La terminó el agente',
    watchStartAgain: 'Volver a empezar',
    lookFirstRead: 'Primera revisión',
    lookSame: (looks: number) =>
      looks === 1 ? 'Sin cambios' : `Sin cambios · ${looks} revisiones`,
    lookWokeLine: (agent: string, line: string) => `Despertó a ${agent} · ${line}`,
    lookWokeItems: (agent: string, count: number) =>
      count === 1 ? `Despertó a ${agent} · 1 nuevo` : `Despertó a ${agent} · ${count} nuevos`,
    lookHeldWindow: 'Cambió · se cuenta con el próximo aviso',
    lookHeldRunning: 'Cambió · se cuenta cuando el agente termine',
    lookHeldWaiting: 'Cambió · espera la respuesta al agente',
    lookHeldLimit: 'Cambió · se cuenta cuando se restablezca el límite del plan',
    lookHeldSignIn: 'Cambió · se cuenta cuando se inicie sesión en la herramienta',
    lookTurnFailed: (agent: string) => `Cambió · ${agent} falló, se cuenta de nuevo pronto`,
    lookCeilingLine: 'Cambió · espera a la próxima hora',
    lookSignedOut: 'Sesión cerrada',
    lookBlocked: 'El sitio está bloqueado',
    lookGone: 'Lo que revisa no está',
    lookSiteDown: 'El sitio no respondió',
    lookStopped: 'Se desactivó tras fallar',
    lookEnded: 'Terminó',
  },
});

export type AppsStrings = (typeof appsStrings)['en'];
