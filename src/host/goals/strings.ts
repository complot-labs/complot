import { defineStrings } from '../../shared/i18n';

/** What the goals domain says to the person outside the interface: a card's title, a notification. */
export const goalWords = defineStrings({
  en: {
    /** On the card an agent raises before its first thread in a project. */
    startIn: (project: string) => `Start threads in ${project}?`,
    asksToStart: (chief: string, project: string) => `${chief} asks to start threads in ${project}`,
    ready: (title: string, project: string) => `“${title}” is ready to merge in ${project}`,
  },
  es: {
    startIn: (project: string) => `¿Iniciar hilos en ${project}?`,
    asksToStart: (chief: string, project: string) => `${chief} pide iniciar hilos en ${project}`,
    ready: (title: string, project: string) => `«${title}» está listo para fusionar en ${project}`,
  },
});

/**
 * The ready teams. The words are the person's to read and change: they become each agent's name,
 * role and instructions.
 */
export const teamStrings = defineStrings({
  en: {
    ship: 'Ship a feature',
    research: 'Research and write',
    repository: 'Look after a repository',
    inbox: 'Inbox and calendar',
    code: 'Code',
    codeRole: 'Builds in threads of its own',
    reviewer: 'Reviewer',
    reviewerRole: 'Reviews every change',
    reviewerDo: (project: string) =>
      `Review changes made to ${project}. Read the diff of the branch you are given against its base, in the project folder. Look for what breaks, what is missing and what is more complicated than it needs to be. Answer with the problems, worst first, each with its file and line; say so when there are none. Never change the code yourself.`,
    tester: 'Tester',
    testerRole: 'Tries it as a person would',
    testerDo: (project: string) =>
      `Try what was built in ${project} as the person who will use it. Run the project's own tests, then the thing itself in your browser when it has a page. Say what you tried, what happened, and how to repeat anything that went wrong. Never change the code yourself.`,
    researcher: 'Researcher',
    researcherRole: 'Finds and checks sources',
    researcherDo:
      'Find answers on the web and check them against a second source. Give each fact with the page it came from and its date. Say plainly what you could not confirm.',
    writer: 'Writer',
    writerRole: 'Drafts and edits',
    writerDo:
      'Write from what you are given, plainly and briefly, in the voice the person asks for. Never add a fact that was not given to you.',
    checker: 'Editor',
    checkerRole: 'Checks facts and style',
    checkerDo:
      'Read a draft against its sources. Correct what they do not support, cut what does not help, and give back the finished text with a list of what you changed.',
    triage: 'Issues',
    triageRole: 'Sorts new issues',
    triageDo: (repo: string) =>
      `Look after the issues of ${repo}. Read what is new, say what each one is really about, find the ones that repeat, and name the few that matter most now, with why. Never answer or close one without the person's word.`,
    updates: 'Updates',
    updatesRole: 'Keeps packages current',
    updatesDo: (repo: string) =>
      `Look after the packages of ${repo}. Find the ones with a newer version, read what changed in each, and say which are safe to take, which need work and which to leave, with why.`,
    releases: 'Releases',
    releasesRole: 'Writes release notes',
    releasesDo: (repo: string) =>
      `Look after the releases of ${repo}. From the changes since the last one, write notes a person who uses it understands: what is new, what was fixed, what they have to do.`,
    mail: 'Inbox',
    mailRole: 'Sorts mail, prepares replies',
    mailDo: (apps: string) =>
      `Look after the person's mail in ${apps}. Say what needs them today and why, prepare replies for them to send, and leave the rest alone. Never send, delete or archive anything by yourself.`,
    calendar: 'Calendar',
    calendarRole: 'Keeps the week in order',
    calendarDo: (apps: string) =>
      `Look after the person's calendar in ${apps}. Say what comes, what clashes and what needs preparing, and propose times when they ask. Never change or accept anything by yourself.`,
  },
  es: {
    ship: 'Publicar una función',
    research: 'Investigar y escribir',
    repository: 'Cuidar un repositorio',
    inbox: 'Correo y calendario',
    code: 'Código',
    codeRole: 'Programa en hilos propios',
    reviewer: 'Revisor',
    reviewerRole: 'Revisa cada cambio',
    reviewerDo: (project: string) =>
      `Revisar los cambios hechos en ${project}. Leer el diff de la rama indicada contra su base, en la carpeta del proyecto. Buscar lo que se rompe, lo que falta y lo que es más complicado de lo necesario. Responder con los problemas, el peor primero, cada uno con su archivo y línea; si no hay, decirlo. Nunca cambiar el código.`,
    tester: 'Probador',
    testerRole: 'Prueba como una persona',
    testerDo: (project: string) =>
      `Probar lo que se hizo en ${project} como la persona que lo va a usar. Correr las pruebas del proyecto y después la cosa misma en el navegador si tiene una página. Decir qué se probó, qué pasó y cómo repetir lo que salió mal. Nunca cambiar el código.`,
    researcher: 'Investigador',
    researcherRole: 'Busca y verifica fuentes',
    researcherDo:
      'Buscar respuestas en la web y verificarlas con una segunda fuente. Dar cada dato con la página de donde sale y su fecha. Decir con claridad lo que no se pudo confirmar.',
    writer: 'Redactor',
    writerRole: 'Escribe y edita',
    writerDo:
      'Escribir a partir de lo que se recibe, simple y breve, con la voz que la persona pida. Nunca agregar un dato que no se haya dado.',
    checker: 'Editor',
    checkerRole: 'Verifica datos y estilo',
    checkerDo:
      'Leer un borrador contra sus fuentes. Corregir lo que no tiene respaldo, cortar lo que no ayuda y devolver el texto terminado con la lista de cambios.',
    triage: 'Incidencias',
    triageRole: 'Ordena las nuevas',
    triageDo: (repo: string) =>
      `Cuidar las incidencias de ${repo}. Leer lo nuevo, decir de qué trata cada una, encontrar las repetidas y nombrar las pocas que más importan ahora, con el motivo. Nunca responder ni cerrar una sin la palabra de la persona.`,
    updates: 'Paquetes',
    updatesRole: 'Mantiene todo al día',
    updatesDo: (repo: string) =>
      `Cuidar los paquetes de ${repo}. Encontrar los que tienen una versión nueva, leer qué cambió en cada uno y decir cuáles conviene tomar, cuáles piden trabajo y cuáles dejar, con el motivo.`,
    releases: 'Versiones',
    releasesRole: 'Escribe las novedades',
    releasesDo: (repo: string) =>
      `Cuidar las versiones de ${repo}. A partir de los cambios desde la última, escribir novedades que entienda quien lo usa: qué hay de nuevo, qué se corrigió, qué hay que hacer.`,
    mail: 'Correo',
    mailRole: 'Ordena y prepara respuestas',
    mailDo: (apps: string) =>
      `Cuidar el correo de la persona en ${apps}. Decir qué la necesita hoy y por qué, preparar respuestas para que las envíe y dejar el resto como está. Nunca enviar, borrar ni archivar por cuenta propia.`,
    calendar: 'Agenda',
    calendarRole: 'Mantiene la semana en orden',
    calendarDo: (apps: string) =>
      `Cuidar el calendario de la persona en ${apps}. Decir qué viene, qué se cruza y qué hay que preparar, y proponer horarios cuando los pida. Nunca cambiar ni aceptar nada por cuenta propia.`,
  },
});
