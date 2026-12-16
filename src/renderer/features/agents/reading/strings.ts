import { defineStrings, laHora } from '../../../../shared/i18n';

/** How an agent's work reads in its conversation: the lines that start, fold and end its runs. */
export const readingStrings = defineStrings({
  en: {
    // A turn's work, closed: what was done, in the steps' own terms
    browsed: (sites: string) => `Browsed ${sites}`,
    usedBrowser: 'Used its browser',
    fetched: (sites: string) => `Fetched ${sites}`,
    edited: (what: string) => `Edited ${what}`,
    read: (what: string) => `Read ${what}`,
    ran: (what: string) => `Ran ${what}`,
    searchedFor: (what: string) => `Searched for “${what}”`,
    searchedTimes: (count: number) => `Searched ${count} times`,
    checkedMemory: 'Checked its memory',
    savedMemory: 'Saved to its memory',
    workedRoutines: 'Worked on its routines',
    workedWatches: 'Worked on its watches',
    startedWatching: (names: string) => `Started watching ${names}`,
    checkedTeam: 'Checked on the team',
    updatedPlan: 'Updated its plan',
    thoughtOver: 'Thought it over',
    files: (count: number) => (count === 1 ? '1 file' : `${count} files`),
    commands: (count: number) => (count === 1 ? '1 command' : `${count} commands`),
    sitesMore: (first: string, more: number) =>
      more === 1 ? `${first} and 1 more site` : `${first} and ${more} more sites`,
    both: (first: string, second: string) => `${first} and ${second}`,

    // A row that stands for more than one step
    times: (count: number) => `${count} times`,
    tries: (count: number) => `${count} tries`,
    noAnswer: 'No answer',
    /** An ask allowed with a plain Allow: this once, never read as allowed for good. */
    allowedOnce: 'Allowed once',
    askedTimes: (count: number) => `Asked ${count} times`,

    // The step under way, in one line
    opening: (site: string) => `Opening ${site}`,
    reading: (site: string) => `Reading ${site}`,
    waitingFor: (site: string) => `Waiting for ${site}`,
    workingOn: (site: string) => `Working on ${site}`,
    openingPage: 'Opening a page',
    readingPage: 'Reading the page',
    waitingPage: 'Waiting for the page',
    workingPage: 'Working on the page',
    changingPages: 'Changing pages',
    thinking: 'Thinking',
    stepsBehind: (count: number) => (count === 1 ? '1 step' : `${count} steps`),

    // What started a turn
    routine: 'Routine',
    reminder: 'Reminder',
    watch: 'Watch',
    watchNew: (app: string, count: number) => `${app} · ${count} new`,
    newCount: (count: number) => `${count} new`,
    // After a watch's name: what it follows has another value now.
    changed: 'changed',
    checks: (count: number) => (count === 1 ? '1 check' : `${count} checks`),
    // A watch's wakes in a row whose turn had nothing to tell the person.
    quietWakes: (count: number) =>
      count === 1 ? '1 wake, nothing to tell' : `${count} wakes, nothing to tell`,
    since: (clock: string) => `since ${clock}`,
    showAll: 'Show all',
    showLess: 'Show less',
    showEarlier: (count: number) => `Show ${count} more`,
    openRoutine: 'Open the routine',
    openWatch: 'Open the watch',

    // What the agent told the person
    notification: 'Notification',
    notShownOff: 'Not shown: notifications are off',
    notShown: 'Not shown',

    // A routine's or a watch's life
    ended: (name: string) => `Ended · ${name}`,
    stoppedWatching: (name: string) => `Stopped watching ${name}`,
    startAgain: 'Start again',
    stillWanted: (name: string) => `Keep “${name}”?`,
    stillWatching: (name: string) => `Keep watching “${name}”?`,
    keep: 'Keep',
    end: 'End',
    kept: 'Kept',
    endedByYou: 'You ended it',

    // A briefing that failed
    briefingStopped: 'Complot closed before it was written',
    briefingInterrupted: 'It was stopped',
    briefingNoReason: 'The tool ended the turn without saying why',
    retry: 'Retry',
  },
  es: {
    browsed: (sites: string) => `Navegó en ${sites}`,
    usedBrowser: 'Usó su navegador',
    fetched: (sites: string) => `Consultó ${sites}`,
    edited: (what: string) => `Editó ${what}`,
    read: (what: string) => `Leyó ${what}`,
    ran: (what: string) => `Ejecutó ${what}`,
    searchedFor: (what: string) => `Buscó «${what}»`,
    searchedTimes: (count: number) => `Buscó ${count} veces`,
    checkedMemory: 'Consultó su memoria',
    savedMemory: 'Guardó en su memoria',
    workedRoutines: 'Trabajó en sus rutinas',
    workedWatches: 'Trabajó en sus vigilancias',
    startedWatching: (names: string) => `Empezó a vigilar ${names}`,
    checkedTeam: 'Revisó el equipo',
    updatedPlan: 'Actualizó su plan',
    thoughtOver: 'Lo pensó',
    files: (count: number) => (count === 1 ? '1 archivo' : `${count} archivos`),
    commands: (count: number) => (count === 1 ? '1 comando' : `${count} comandos`),
    sitesMore: (first: string, more: number) =>
      more === 1 ? `${first} y 1 sitio más` : `${first} y ${more} sitios más`,
    both: (first: string, second: string) => `${first} y ${second}`,

    times: (count: number) => `${count} veces`,
    tries: (count: number) => `${count} intentos`,
    noAnswer: 'Sin respuesta',
    allowedOnce: 'Permitido una vez',
    askedTimes: (count: number) => `Preguntó ${count} veces`,

    opening: (site: string) => `Abriendo ${site}`,
    reading: (site: string) => `Leyendo ${site}`,
    waitingFor: (site: string) => `Esperando a ${site}`,
    workingOn: (site: string) => `Trabajando en ${site}`,
    openingPage: 'Abriendo una página',
    readingPage: 'Leyendo la página',
    waitingPage: 'Esperando a la página',
    workingPage: 'Trabajando en la página',
    changingPages: 'Cambiando de página',
    thinking: 'Pensando',
    stepsBehind: (count: number) => (count === 1 ? '1 paso' : `${count} pasos`),

    routine: 'Rutina',
    reminder: 'Recordatorio',
    watch: 'Vigilancia',
    watchNew: (app: string, count: number) =>
      count === 1 ? `${app} · 1 nuevo` : `${app} · ${count} nuevos`,
    newCount: (count: number) => (count === 1 ? '1 nuevo' : `${count} nuevos`),
    changed: 'cambió',
    checks: (count: number) => (count === 1 ? '1 revisión' : `${count} revisiones`),
    quietWakes: (count: number) =>
      count === 1 ? '1 vez sin novedad' : `${count} veces sin novedad`,
    since: (clock: string) => `desde ${laHora(clock)} ${clock}`,
    showAll: 'Mostrar todo',
    showLess: 'Mostrar menos',
    showEarlier: (count: number) => `Mostrar ${count} más`,
    openRoutine: 'Abrir la rutina',
    openWatch: 'Abrir la vigilancia',

    notification: 'Aviso',
    notShownOff: 'No se mostró: los avisos están desactivados',
    notShown: 'No se mostró',

    ended: (name: string) => `Terminada · ${name}`,
    stoppedWatching: (name: string) => `Dejó de vigilar ${name}`,
    startAgain: 'Volver a empezar',
    stillWanted: (name: string) => `¿Mantener «${name}»?`,
    stillWatching: (name: string) => `¿Seguir vigilando «${name}»?`,
    keep: 'Mantener',
    end: 'Terminar',
    kept: 'Se mantiene',
    endedByYou: 'Se terminó a mano',

    briefingStopped: 'Complot se cerró antes de escribirlo',
    briefingInterrupted: 'Se detuvo',
    briefingNoReason: 'La herramienta terminó el turno sin decir por qué',
    retry: 'Reintentar',
  },
});

export type ReadingStrings = (typeof readingStrings)['en'];
