import { defineStrings } from '../../shared/i18n';
import { appAction, appActionSpanish, argumentLabelSpanish, humanize } from '../../shared/wording';

/** Words the agents domain shows the person: notices in conversations and requests. */
export const agentStrings = defineStrings({
  en: {
    remembered: (text: string) => `Remembered: ${text}`,
    rememberUndone: (text: string) => `Forgot: ${text}`,
    forgot: (text: string) => `Forgot: ${text}`,
    questionOpen: (text: string) => `Waiting for your answer: ${text}`,
    /** The person's side of a page asked for before the app was closed, handed back. */
    pageHandedBack: 'Page handed back',
    turnFailed: 'Its last turn failed',
    questionAnswered: (text: string, answer: string) => `Answered · ${text} · ${answer}`,
    questionDismissed: (text: string) => `Not answered: ${text}`,
    answerLabel: 'Answer',
    noReply: (name: string, minutes: number) => `${name} did not reply within ${minutes} min`,
    routinePaused: (name: string) =>
      `The routine “${name}” failed three times in a row and is paused. Resume it when it is fixed.`,
    routineStarted: (name: string) => `Routine: ${name}`,
    routineCreate: (agent: string, name: string) =>
      `${agent} wants to create the routine “${name}”`,
    routineChange: (agent: string, name: string) =>
      `${agent} wants to change the routine “${name}”`,
    routineFirst:
      'Routines start turns on a timer while Complot runs (the tray counts). Each run uses your subscription to the coding tool, as if you had sent the message yourself.',
    allow: 'Allow',
    deny: 'Deny',
    /** "Always allow" followed by what it covers: the site, every page of it. */
    allowSiteAlways: (site: string) => `Always allow ${site}`,
    // A purchase the agent asks to make: what the title does not say, one labelled line each.
    spendItem: 'Item',
    spendPage: 'Site',
    notifyTitle: (name: string) => name,
    paused: (name: string) => `${name} is paused`,
    // Why an agent cannot use something: the app's words (a tool's own reason is shown as given).
    abilityNoTool: 'The tool is not available',
    abilityTurnedOff: 'Turned off for this agent',
    abilityBrowserOutside: 'The browser opens only inside the app',
    abilityNoTools: (tool: string) => `${tool} cannot take the app's tools`,
    abilityNoInstructions: (tool: string) => `${tool} cannot take the app's instructions`,
    // The chief of staff's template: the person can rename and reshape it.
    /** Its name, where none was given: what it does is said beside it. */
    chiefName: 'Vera',
    chiefRole: 'Leads the team',
    chiefInstructions:
      'Be my one point of contact. When I give you work, hand it to the agent whose job it is and tell me when it is done. Keep routine routing off my plate and bring me in only when a decision needs me. Keep your updates short.',
    // Delegations: one notice in each conversation, rewritten when the task ends.
    delegationAssigned: (name: string, task: string) => `Assigned to ${name}: ${task}`,
    delegationAnswered: (name: string, task: string) => `${name} answered: ${task}`,
    delegationFailed: (name: string, task: string) => `${name} could not finish: ${task}`,
    delegationRefused: (name: string, reason: string) => `Not assigned to ${name}. ${reason}`,
    delegationTaken: (chief: string, task: string) => `Task from ${chief}: ${task}`,
    delegationDone: (chief: string, task: string) => `Answered for ${chief}: ${task}`,
    delegationDropped: (chief: string, task: string) => `Not finished for ${chief}: ${task}`,
    // A message to another agent: an event in the sender's conversation, as a task is.
    messageSent: (name: string, text: string) => `Message to ${name}: ${text}`,
    atLimit: (name: string, time: string | null) =>
      time === null
        ? `${name} reached its plan limit`
        : `${name} reached its plan limit · resets ${time}`,
    // Why a task was not taken, from its reason code (paused and limited use the lines above).
    notTakenCapacity: (name: string) => `${name} already has as many tasks as it takes at once`,
    notTakenDuplicate: 'The same task is already assigned',
    notTakenChain: 'Too many agents handed this on already',
    notTakenRate: 'Too many tasks handed out in the last hour',
    notTakenUnknown: (name: string) => `There is no agent called ${name}`,
    notTakenSelf: (name: string) => `${name} cannot assign a task to itself`,
    // The first message a new agent gets, sent by the app.
    greeting:
      'Hello. Introduce yourself in a sentence or two, then ask me the first thing you need to know to get started.',
    // Proposals: a card in the proposing conversation.
    proposalRoutine: (name: string) => `Suggested routine: ${name}`,
    proposalAgent: (name: string) => `Proposed agent: ${name}`,
    proposalTeam: (names: string) => `Proposed team: ${names}`,
    proposalAdded: (what: string) => `Added: ${what}`,
    proposalDismissed: (what: string) => `Dismissed: ${what}`,
    proposalExpired: (what: string) => `Expired: ${what}`,
    // What waits for the person, one line each.
    waitTakeOver: (reason: string) => `Take over a page: ${reason}`,
    waitRoutine: (name: string) => `The routine “${name}” is paused after three failures`,
    waitSignedOut: (tool: string, names: string) => `${tool} is signed out; ${names} need it`,
    // The daily briefing: the routine's words and the marker in the chief's conversation.
    briefingName: 'Daily briefing',
    briefingInstruction: 'Brief me: what my agents did, what needs me, and what comes next.',
    briefingQuiet: (since: string) => `Nothing new since ${since}`,
    briefingWriting: (since: string) => `Briefing: what happened since ${since}`,
    briefingDone: (count: number) =>
      count === 0
        ? 'Briefing: nothing needs you'
        : count === 1
          ? 'Briefing: 1 thing needs you'
          : `Briefing: ${count} things need you`,
    briefingFailed: (error: string) => `The briefing could not be written: ${error}`,
    // Check-ins: one line per fact, written by the engine in the chief's conversation.
    checkInWaiting: (name: string, minutes: number, text: string) =>
      `${name} has waited ${minutes} min for you: ${text}`,
    checkInFailed: (name: string, error: string) => `${name} failed: ${error}`,
    // One line for every fire skipped of a routine: it counts them.
    checkInSkipped: (name: string, routine: string, count: number, waiting: boolean) =>
      `${name}: the routine “${routine}” was skipped${count === 1 ? '' : ` ${count} times`} because its previous run ${waiting ? 'waits for your answer' : 'was still going'}`,
    // Runs whose time passed with the app closed or the computer asleep: one line for them all.
    missedRun: (name: string, when: string) => `Missed “${name}” ${when}`,
    missedRuns: (list: string) => `Missed: ${list}`,
    missedItem: (name: string, when: string, count: number) =>
      count === 1 ? `“${name}” ${when}` : `“${name}” ${count} times, the last ${when}`,
    missedAt: (time: string, day: string | null) =>
      day === null ? `at ${time}` : `on ${day} at ${time}`,
    routineResume: (agent: string, name: string) =>
      `${agent} wants to turn the routine “${name}” back on`,
    checkInMany: (count: number) => `${count} things need a look:`,
    // Rooms: the engine's notices about a member.
    roomRequest: (name: string, title: string) =>
      `${name} needs you in its conversation for this room: ${title}`,
    roomFailed: (name: string, error: string) => `${name} could not answer: ${error}`,
    roomStopped: (name: string) => `${name} stopped`,
    // Apps a person signs in to.
    appApproval: (app: string, tool: string) => {
      const action = appAction(tool);
      return action.verb ? `Let ${app} ${action.words}?` : `Let ${app} use “${action.words}”?`;
    },
    yes: 'Yes',
    no: 'No',
    /** An argument's name on an approval's labelled line. */
    argumentLabel: (key: string): string => humanize(key),
    appLapsed: (app: string) => `The sign-in to ${app} lapsed. Reconnect it in Settings.`,
    appStopped: (app: string) => `${app} needs its sign-in again`,
    appAsked: (app: string) => `${app} asked for its sign-in again`,
    appBack: (app: string) => `${app} is connected again`,
    signInDone: 'Signed in',
    signInFailed: 'The sign-in did not finish',
    signInClose: 'You can close this tab and go back to Complot',
  },
  es: {
    remembered: (text: string) => `Recordado: ${text}`,
    rememberUndone: (text: string) => `Olvidado: ${text}`,
    forgot: (text: string) => `Olvidado: ${text}`,
    questionOpen: (text: string) => `Esperando respuesta: ${text}`,
    pageHandedBack: 'Página devuelta',
    turnFailed: 'Su último turno falló',
    questionAnswered: (text: string, answer: string) => `Respondido · ${text} · ${answer}`,
    questionDismissed: (text: string) => `Sin respuesta: ${text}`,
    answerLabel: 'Responder',
    noReply: (name: string, minutes: number) => `${name} no respondió en ${minutes} min`,
    routinePaused: (name: string) =>
      `La rutina «${name}» falló tres veces seguidas y está en pausa. Se puede reanudar cuando esté arreglada.`,
    routineStarted: (name: string) => `Rutina: ${name}`,
    routineCreate: (agent: string, name: string) => `${agent} quiere crear la rutina «${name}»`,
    routineChange: (agent: string, name: string) => `${agent} quiere cambiar la rutina «${name}»`,
    routineFirst:
      'Las rutinas empiezan turnos con un temporizador mientras Complot está abierto (también en la bandeja). Cada ejecución usa la suscripción a la herramienta, como un mensaje enviado a mano.',
    allow: 'Permitir',
    deny: 'Denegar',
    allowSiteAlways: (site: string) => `Permitir siempre ${site}`,
    spendItem: 'Artículo',
    spendPage: 'Sitio',
    notifyTitle: (name: string) => name,
    paused: (name: string) => `${name} está en pausa`,
    abilityNoTool: 'La herramienta no está disponible',
    abilityTurnedOff: 'Desactivado para este agente',
    abilityBrowserOutside: 'El navegador solo se abre dentro de la app',
    abilityNoTools: (tool: string) => `${tool} no puede recibir las herramientas de la app`,
    abilityNoInstructions: (tool: string) => `${tool} no puede recibir las instrucciones de la app`,
    chiefName: 'Vera',
    chiefRole: 'Dirige al equipo',
    chiefInstructions:
      'Sé mi único punto de contacto. Cuando te dé trabajo, pásaselo al agente al que le toca y avísame cuando esté hecho. Encárgate tú de repartir el trabajo y tráeme solo las decisiones que me necesitan. Que tus mensajes sean breves.',
    delegationAssigned: (name: string, task: string) => `Asignado a ${name}: ${task}`,
    delegationAnswered: (name: string, task: string) => `${name} respondió: ${task}`,
    delegationFailed: (name: string, task: string) => `${name} no pudo terminar: ${task}`,
    delegationRefused: (name: string, reason: string) => `No se asignó a ${name}. ${reason}`,
    delegationTaken: (chief: string, task: string) => `Encargo de ${chief}: ${task}`,
    delegationDone: (chief: string, task: string) => `Respondido a ${chief}: ${task}`,
    messageSent: (name: string, text: string) => `Mensaje a ${name}: ${text}`,
    delegationDropped: (chief: string, task: string) => `Sin terminar para ${chief}: ${task}`,
    atLimit: (name: string, time: string | null) =>
      time === null
        ? `${name} alcanzó el límite de su plan`
        : `${name} alcanzó el límite de su plan · se restablece a ${time.startsWith('1:') ? 'la' : 'las'} ${time}`,
    notTakenCapacity: (name: string) => `${name} ya tiene todos los encargos que admite a la vez`,
    notTakenDuplicate: 'El mismo encargo ya está asignado',
    notTakenChain: 'Demasiados agentes se pasaron ya este encargo',
    notTakenRate: 'Demasiados encargos repartidos en la última hora',
    notTakenUnknown: (name: string) => `No hay ningún agente llamado ${name}`,
    notTakenSelf: (name: string) => `${name} no puede asignarse un encargo a sí mismo`,
    greeting:
      'Hola. Preséntate en una o dos frases y luego pregúntame lo primero que necesitas saber para empezar.',
    proposalRoutine: (name: string) => `Rutina sugerida: ${name}`,
    proposalAgent: (name: string) => `Agente propuesto: ${name}`,
    proposalTeam: (names: string) => `Equipo propuesto: ${names}`,
    proposalAdded: (what: string) => `Agregado: ${what}`,
    proposalDismissed: (what: string) => `Descartado: ${what}`,
    proposalExpired: (what: string) => `Caducado: ${what}`,
    waitTakeOver: (reason: string) => `Tomar el control de una página: ${reason}`,
    waitRoutine: (name: string) => `La rutina «${name}» está en pausa tras tres fallos`,
    waitSignedOut: (tool: string, names: string) =>
      `${tool} no tiene la sesión iniciada; la necesitan ${names}`,
    briefingName: 'Informe diario',
    briefingInstruction:
      'Hazme un informe: qué hicieron mis agentes, qué me necesita y qué viene después.',
    briefingQuiet: (since: string) => `Nada nuevo desde ${since}`,
    briefingWriting: (since: string) => `Informe: lo ocurrido desde ${since}`,
    briefingDone: (count: number) =>
      count === 0
        ? 'Informe: nada requiere atención'
        : count === 1
          ? 'Informe: 1 cosa requiere atención'
          : `Informe: ${count} cosas requieren atención`,
    briefingFailed: (error: string) => `No se pudo escribir el informe: ${error}`,
    checkInWaiting: (name: string, minutes: number, text: string) =>
      `${name} lleva ${minutes} min esperando respuesta: ${text}`,
    checkInFailed: (name: string, error: string) => `${name} falló: ${error}`,
    checkInSkipped: (name: string, routine: string, count: number, waiting: boolean) =>
      `${name}: la rutina «${routine}» se saltó${count === 1 ? '' : ` ${count} veces`} porque la ejecución anterior ${waiting ? 'espera una respuesta' : 'seguía en marcha'}`,
    missedRun: (name: string, when: string) => `No se ejecutó «${name}» ${when}`,
    missedRuns: (list: string) => `No se ejecutaron: ${list}`,
    missedItem: (name: string, when: string, count: number) =>
      count === 1 ? `«${name}» ${when}` : `«${name}» ${count} veces, la última ${when}`,
    missedAt: (time: string, day: string | null) =>
      `${day === null ? '' : `el ${day} `}a ${time.startsWith('1:') ? 'la' : 'las'} ${time}`,
    routineResume: (agent: string, name: string) =>
      `${agent} quiere volver a activar la rutina «${name}»`,
    checkInMany: (count: number) => `${count} cosas requieren atención:`,
    roomRequest: (name: string, title: string) =>
      `${name} requiere atención en su conversación de esta sala: ${title}`,
    roomFailed: (name: string, error: string) => `${name} no pudo responder: ${error}`,
    roomStopped: (name: string) => `${name} se detuvo`,
    appApproval: (app: string, tool: string) => {
      const action = appActionSpanish(tool);
      return action === null
        ? `¿Permitir «${appAction(tool).words}» en ${app}?`
        : `¿Permitir a ${app} ${action}?`;
    },
    yes: 'Sí',
    no: 'No',
    argumentLabel: (key: string): string => argumentLabelSpanish(key),
    appLapsed: (app: string) =>
      `La sesión de ${app} caducó. Se puede volver a conectar en Configuración.`,
    appStopped: (app: string) => `${app} necesita iniciar sesión otra vez`,
    appAsked: (app: string) => `${app} pidió iniciar sesión otra vez`,
    appBack: (app: string) => `${app} volvió a conectarse`,
    signInDone: 'Sesión iniciada',
    signInFailed: 'El inicio de sesión no terminó',
    signInClose: 'Ya se puede cerrar esta pestaña y volver a Complot',
  },
});

/**
 * What the engine says about a routine's life: the line an ended routine
 * leaves in its conversation, the one question about a temporary routine that
 * outlived its sense, and what the person reads in an approval.
 */
export const lifeStrings = defineStrings({
  en: {
    ended: (name: string, reason: string) =>
      reason === '' ? `${name} ended` : `${name} ended: ${reason}`,
    endedByDate: (date: string) => `It was set to run until ${date}`,
    endedByTime: (time: string) => `It was set to run until ${time}`,
    endedByYou: 'You ended it',
    stillWanted: (name: string) => `Keep “${name}”?`,
    staleReason: (condition: string, days: number) =>
      `Waiting until ${condition}: nothing new for ${days} ${days === 1 ? 'day' : 'days'}`,
    lifeAlways: 'No end set',
    lifeUntil: (date: string) => `Until ${date}`,
    lifeWhen: (condition: string) => `Until ${condition}`,
    lifePassed: 'Its end date has passed',
    endPassed: 'That end date has already passed',
    endedRuns: 'It ended: start it again first',
  },
  es: {
    ended: (name: string, reason: string) =>
      reason === '' ? `Terminó «${name}»` : `Terminó «${name}»: ${reason}`,
    endedByDate: (date: string) => `Estaba programada hasta el ${date}`,
    endedByTime: (time: string) =>
      `Estaba programada hasta ${time.startsWith('1:') ? 'la' : 'las'} ${time}`,
    endedByYou: 'Se terminó a mano',
    stillWanted: (name: string) => `¿Mantener «${name}»?`,
    staleReason: (condition: string, days: number) =>
      `Espera hasta que ${condition}: sin novedades hace ${days} ${days === 1 ? 'día' : 'días'}`,
    lifeAlways: 'Sin fecha de fin',
    lifeUntil: (date: string) => `Hasta el ${date}`,
    lifeWhen: (condition: string) => `Hasta que ${condition}`,
    lifePassed: 'Su fecha de fin ya pasó',
    endPassed: 'Esa fecha de fin ya pasó',
    endedRuns: 'Terminó: primero hay que volver a empezarla',
  },
});

export type LifeWords = (typeof lifeStrings)['en'];

/** What the agents domain says to the person about a watch: lines in the conversation and notifications. */
export const watchStrings = defineStrings({
  en: {
    stoppedSignedOut: (name: string, agent: string) =>
      `The watch “${name}” failed: the site signed out. Sign in on ${agent}’s computer and it starts again.`,
    stoppedBlocked: (name: string, agent: string) =>
      `The watch “${name}” failed: the site is blocked for ${agent}. Allow it, then turn the watch on.`,
    stoppedGone: (name: string, agent: string) =>
      `The watch “${name}” failed: what it checked is no longer there. Ask ${agent} to watch it again.`,
    stoppedFailing: (name: string) =>
      `The watch “${name}” failed 3 checks in a row. Turn it on to try again.`,
    stoppedTurns: (name: string, agent: string) =>
      `The watch “${name}” saw a change and ${agent} failed 3 times with it. Turn it on to try again.`,
    ceiling: (name: string, perHour: number) =>
      `The watch “${name}” changed more than ${perHour === 1 ? 'once' : `${perHour} times`} this hour. The rest waits for the next hour.`,
    endedByDate: 'Its end date came',
    endedByAgent: 'Ended by the agent',
    ended: (name: string) => `Stopped watching “${name}”`,
    endedByYou: 'You ended it',
    stillWanted: (name: string) => `Keep watching “${name}”?`,
    staleReason: (days: number) =>
      `Nothing it follows has changed in ${days === 1 ? 'a day' : `${days} days`}`,
  },
  es: {
    stoppedSignedOut: (name: string, agent: string) =>
      `La vigilancia «${name}» falló: el sitio cerró la sesión. Al iniciar sesión en la computadora de ${agent}, vuelve a empezar.`,
    stoppedBlocked: (name: string, agent: string) =>
      `La vigilancia «${name}» falló: el sitio está bloqueado para ${agent}. Hay que permitirlo y volver a activarla.`,
    stoppedGone: (name: string, agent: string) =>
      `La vigilancia «${name}» falló: lo que revisaba ya no está. Se le puede pedir a ${agent} que lo vigile de nuevo.`,
    stoppedFailing: (name: string) =>
      `La vigilancia «${name}» falló 3 revisiones seguidas. Se puede volver a activar para probar de nuevo.`,
    stoppedTurns: (name: string, agent: string) =>
      `La vigilancia «${name}» vio un cambio y ${agent} falló 3 veces con él. Se puede volver a activar para probar de nuevo.`,
    ceiling: (name: string, perHour: number) =>
      `La vigilancia «${name}» cambió más de ${perHour === 1 ? 'una vez' : `${perHour} veces`} en esta hora. El resto espera a la hora siguiente.`,
    endedByDate: 'Llegó su fecha de fin',
    endedByAgent: 'La terminó el agente',
    ended: (name: string) => `Dejó de vigilar «${name}»`,
    endedByYou: 'Se terminó a mano',
    stillWanted: (name: string) => `¿Seguir vigilando «${name}»?`,
    staleReason: (days: number) =>
      `Lo que sigue no cambió en ${days === 1 ? 'un día' : `${days} días`}`,
  },
});

export type WatchWords = (typeof watchStrings)['en'];
