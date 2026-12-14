/** Words of the Apps page, an agent's apps and its watches. Service names stay the services' own. */
import { defineStrings } from '../../../../shared/i18n';

export const appsStrings = defineStrings({
  en: {
    search: 'Search apps',
    allApps: 'All apps',
    yourApps: 'Your apps',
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
    watchEvery: 'Look every',
    watchQuiet: 'Quiet hours',
    watchQuietFrom: 'From',
    watchQuietTo: 'To',
    watchPerHour: 'Wakes per hour',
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
    watchLog: 'Looks',
    watchNoLooks: 'Not looked yet',
    lookFirst: (count: number) =>
      count === 1 ? 'First look · 1 already there' : `First look · ${count} already there`,
    lookNothing: (looks: number) => (looks === 1 ? 'Nothing new' : `Nothing new · ${looks} looks`),
    lookWoke: (count: number) => (count === 1 ? 'Woke it · 1 new' : `Woke it · ${count} new`),
    lookCeiling: (count: number) => `${count} new · waits for the next hour`,
    lookQuiet: 'Quiet hours',
    lookPaused: 'Agent paused',
    lookLapsed: 'Sign-in lapsed',
    lookNoLister: 'The app has no tool that lists what arrives',
    lookNoFeed: 'The site gives this browser no list of what arrives',
    lookUnreachable: 'The app did not answer',
    lookAppGone: 'The app was removed',
    lookFailed: (detail: string) =>
      detail === '' ? 'The look failed' : `The look failed · ${detail}`,
    watchMarker: (app: string, count: number) =>
      count === 1 ? `Watch · ${app} · 1 new` : `Watch · ${app} · ${count} new`,
  },
  es: {
    search: 'Buscar aplicaciones',
    allApps: 'Todas las aplicaciones',
    yourApps: 'Agregadas',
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
    watchEvery: 'Mirar cada',
    watchQuiet: 'Horas de silencio',
    watchQuietFrom: 'Desde',
    watchQuietTo: 'Hasta',
    watchPerHour: 'Despertares por hora',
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
    watchLog: 'Miradas',
    watchNoLooks: 'Todavía no miró',
    lookFirst: (count: number) =>
      count === 1 ? 'Primera mirada · 1 ya estaba' : `Primera mirada · ${count} ya estaban`,
    lookNothing: (looks: number) => (looks === 1 ? 'Nada nuevo' : `Nada nuevo · ${looks} miradas`),
    lookWoke: (count: number) =>
      count === 1 ? 'Lo despertó · 1 nuevo' : `Lo despertó · ${count} nuevos`,
    lookCeiling: (count: number) =>
      count === 1
        ? '1 nuevo · espera a la próxima hora'
        : `${count} nuevos · esperan a la próxima hora`,
    lookQuiet: 'Horas de silencio',
    lookPaused: 'Agente en pausa',
    lookLapsed: 'Sesión caducada',
    lookNoLister: 'La aplicación no tiene una herramienta que liste lo que llega',
    lookNoFeed: 'El sitio no le da a este navegador una lista de lo que llega',
    lookUnreachable: 'La aplicación no respondió',
    lookAppGone: 'Se quitó la aplicación',
    lookFailed: (detail: string) =>
      detail === '' ? 'La mirada falló' : `La mirada falló · ${detail}`,
    watchMarker: (app: string, count: number) =>
      count === 1 ? `Vigilancia · ${app} · 1 nuevo` : `Vigilancia · ${app} · ${count} nuevos`,
  },
});

export type AppsStrings = (typeof appsStrings)['en'];
