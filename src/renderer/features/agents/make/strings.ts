import { defineStrings } from '../../../../shared/i18n';

/**
 * The words of an agent's first minute: making it from one sentence, and the first things to hand
 * it. The rules are what the agent is told and the asks are what the person says to it, so both
 * speak to the agent.
 */
export const makeStrings = defineStrings({
  en: {
    whatDo: 'What should it do?',
    whatPlaceholder: 'Watch the prices of our five suppliers and tell me when one changes',
    examples: 'Examples',
    example1: 'Keep my inbox in order',
    example2: 'Review pull requests every morning',
    example3: 'Research a topic and compare sources',
    example4: 'Prepare the monthly report',
    changeFace: 'Change its look',
    howItWorks: 'Instructions',
    runsOn: 'Model and permissions',
    askApp: (app: string) => `Look at ${app} and tell me what needs me`,
    askFolder: (folder: string) => `Look at ${folder} and tell me what is in it`,
    firstThings: 'First things to hand over',

    mailRule: 'Show me a reply before you send it. Never delete or archive without asking me.',
    mail1: 'What in my mail needs an answer from me?',
    mail2: 'Find invoices and payments waiting in my mail',
    mail3: 'Every weekday at 9, tell me what came in overnight',

    calendarRule: 'Propose times first. Never change my calendar without asking me.',
    calendar1: 'What do I have today and tomorrow?',
    calendar2: 'Find me two free hours this week',
    calendar3: 'Get me ready for my next meeting',

    moneyRule:
      'Never pay or send anything: prepare it and ask me. Always say the amount and the date.',
    money1: 'List what is unpaid, the oldest first',
    money2: 'Prepare this month’s report and show it to me',
    money3: 'On the first of every month, remind me what is due',

    supportRule:
      'Show me an answer before it goes to a customer. Write in the customer’s language.',
    support1: 'Which customers have waited longest for an answer?',
    support2: 'Draft answers to the three oldest messages',
    support3: 'What do customers complain about most this week?',

    codeRule: 'Ask before you change files. Point at the file and the line you talk about.',
    code1: 'What changed this week, in five lines?',
    code2: 'Which pull requests wait for me?',
    code3: 'Every morning, tell me if a check failed overnight',

    pricesRule: 'Remember the last prices you saw. Tell me only what changed, with the link.',
    prices1: 'Make a table of today’s prices with their links',
    prices2: 'Which one is the cheapest today, delivery included?',
    prices3: 'Look again every morning and tell me only what changed',

    newsRule: 'Tell me only what is new since the last time, with the links',
    news1: 'What is new today, in five lines with links?',
    news2: 'Find two sources that disagree and say why',
    news3: 'Every weekday at 8, send me the headlines',

    writingRule: 'Write short and plain. Show me a draft before anything is published.',
    writing1: 'Ask me three questions, then write a first draft',
    writing2: 'Make this shorter without losing anything: I will paste it',
    writing3: 'Give me ten titles for my next piece',

    socialRule: 'Show me a post before it is published',
    social1: 'Draft five posts for this week',
    social2: 'What worked best last month, and why?',
    social3: 'Make a calendar for the next two weeks',

    dataRule: 'Put the result first, then the table. Say where each figure comes from.',
    data1: 'Show me the last three months in one table',
    data2: 'What stands out in the numbers, and since when?',
    data3: 'Every Monday, send me last week in five lines',

    travelRule:
      'Compare at least three options with their price and link. Never book without asking me.',
    travel1: 'Compare three options for my next trip',
    travel2: 'Plan three days with places close to each other',
    travel3: 'What do I need before I leave?',

    studyRule: 'Explain in small steps and end with a question for me',
    study1: 'Explain it to me as if I had never heard of it',
    study2: 'Ask me ten questions and correct my answers',
    study3: 'Make a plan for the next four weeks',

    filesRule: 'Never delete a file. Say what you would move before you move it.',
    files1: 'What is in my folder, by kind and by date?',
    files2: 'Find what is there twice',
    files3: 'Propose an order for it before you move anything',

    researchRule: 'Compare sources and keep the links. Say what is certain and what is not.',
    research1: 'Compare the three best options in a table',
    research2: 'Find out what is certain about it and what is not',
    research3: 'Read a page I give you and tell me what matters',

    anyRule: 'Ask me when something is not clear. Say first what you found, then how.',
    any1: 'Tell me your first step, then take it',
    any2: 'What do you need from me to do this well?',
    any3: 'Do it every weekday morning and tell me what changed',

    chief1: 'Ask me what I do, then propose a team for it',
    chief2: 'Every weekday morning, tell me what needs me',
    chief3: 'What can I hand to the team today?',
  },
  es: {
    whatDo: '¿Qué debe hacer?',
    whatPlaceholder: 'Vigilar los precios de los cinco proveedores y avisar cuando uno cambie',
    examples: 'Ejemplos',
    example1: 'Mantener ordenado mi correo',
    example2: 'Revisar los pull requests cada mañana',
    example3: 'Investigar un tema y comparar fuentes',
    example4: 'Preparar el informe del mes',
    changeFace: 'Cambiar su aspecto',
    howItWorks: 'Instrucciones',
    runsOn: 'Modelo y permisos',
    askApp: (app: string) => `Mira ${app} y dime qué me necesita`,
    askFolder: (folder: string) => `Mira ${folder} y dime qué contiene`,
    firstThings: 'Lo primero para encargarle',

    mailRule:
      'Muéstrame una respuesta antes de enviarla. Nunca borres ni archives sin preguntarme.',
    mail1: '¿Qué de mi correo espera una respuesta mía?',
    mail2: 'Busca facturas y pagos pendientes en mi correo',
    mail3: 'Cada día hábil a las 9, dime qué llegó por la noche',

    calendarRule: 'Propón horarios primero. Nunca cambies mi calendario sin preguntarme.',
    calendar1: '¿Qué tengo hoy y mañana?',
    calendar2: 'Búscame dos horas libres esta semana',
    calendar3: 'Prepárame para mi próxima reunión',

    moneyRule:
      'Nunca pagues ni envíes nada: prepáralo y pregúntame. Di siempre el importe y la fecha.',
    money1: 'Haz una lista de lo impago, lo más antiguo primero',
    money2: 'Prepara el informe de este mes y muéstramelo',
    money3: 'El primero de cada mes, recuérdame qué vence',

    supportRule:
      'Muéstrame una respuesta antes de que llegue a un cliente. Escribe en el idioma del cliente.',
    support1: '¿Qué clientes esperan una respuesta hace más tiempo?',
    support2: 'Redacta respuestas a los tres mensajes más antiguos',
    support3: '¿De qué se quejan más los clientes esta semana?',

    codeRule: 'Pregunta antes de cambiar archivos. Señala el archivo y la línea de la que hablas.',
    code1: '¿Qué cambió esta semana, en cinco líneas?',
    code2: '¿Qué pull requests esperan por mí?',
    code3: 'Cada mañana, dime si algo falló por la noche',

    pricesRule: 'Recuerda los últimos precios que viste. Dime solo lo que cambió, con el enlace.',
    prices1: 'Haz una tabla con los precios de hoy y sus enlaces',
    prices2: '¿Cuál es el más barato hoy, con el envío?',
    prices3: 'Mira de nuevo cada mañana y dime solo lo que cambió',

    newsRule: 'Dime solo lo nuevo desde la última vez, con los enlaces',
    news1: '¿Qué hay de nuevo hoy, en cinco líneas con enlaces?',
    news2: 'Encuentra dos fuentes que no coincidan y di por qué',
    news3: 'Cada día hábil a las 8, envíame los titulares',

    writingRule: 'Escribe corto y claro. Muéstrame un borrador antes de publicar nada.',
    writing1: 'Hazme tres preguntas y escribe un primer borrador',
    writing2: 'Acorta esto sin perder nada: ahora lo pego',
    writing3: 'Dame diez títulos para mi próximo texto',

    socialRule: 'Muéstrame una publicación antes de publicarla',
    social1: 'Redacta cinco publicaciones para esta semana',
    social2: '¿Qué funcionó mejor el mes pasado y por qué?',
    social3: 'Arma un calendario para las próximas dos semanas',

    dataRule: 'Pon primero el resultado y después la tabla. Di de dónde sale cada cifra.',
    data1: 'Muéstrame los últimos tres meses en una tabla',
    data2: '¿Qué llama la atención en los números y desde cuándo?',
    data3: 'Cada lunes, envíame la semana pasada en cinco líneas',

    travelRule:
      'Compara al menos tres opciones con su precio y su enlace. Nunca reserves sin preguntarme.',
    travel1: 'Compara tres opciones para mi próximo viaje',
    travel2: 'Planea tres días con lugares cercanos entre sí',
    travel3: '¿Qué necesito antes de salir?',

    studyRule: 'Explica en pasos pequeños y termina con una pregunta para mí',
    study1: 'Explícamelo como si nunca hubiera oído de esto',
    study2: 'Hazme diez preguntas y corrige mis respuestas',
    study3: 'Haz un plan para las próximas cuatro semanas',

    filesRule: 'Nunca borres un archivo. Di qué moverías antes de moverlo.',
    files1: '¿Qué hay en mi carpeta, por tipo y por fecha?',
    files2: 'Encuentra lo que está repetido',
    files3: 'Propón un orden antes de mover nada',

    researchRule: 'Compara fuentes y guarda los enlaces. Di qué es seguro y qué no.',
    research1: 'Compara las tres mejores opciones en una tabla',
    research2: 'Averigua qué es seguro y qué no',
    research3: 'Lee una página que te doy y dime qué importa',

    anyRule: 'Pregúntame cuando algo no esté claro. Di primero qué encontraste y después cómo.',
    any1: 'Dime tu primer paso y después dalo',
    any2: '¿Qué necesitas de mí para hacerlo bien?',
    any3: 'Hazlo cada día hábil por la mañana y dime qué cambió',

    chief1: 'Pregúntame a qué me dedico y propón un equipo',
    chief2: 'Cada día hábil por la mañana, dime qué me necesita',
    chief3: '¿Qué puedo encargarle hoy al equipo?',
  },
});
