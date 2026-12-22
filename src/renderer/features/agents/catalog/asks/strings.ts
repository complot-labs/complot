/**
 * What to ask an agent once an app is connected: three things per family of
 * apps, each sent as it reads, and the one thing it can keep an eye on. The
 * words are the person's own request, so they are in their language and say
 * the app's name where a person would.
 */
import { defineStrings } from '../../../../../shared/i18n';

export const askStrings = defineStrings({
  en: {
    ask: 'Ask',
    askTo: (agent: string) => `Ask ${agent}`,
    askWho: 'Agent to ask',
    keepEye: 'Keep an eye on it',

    mail1: 'What in my mail needs an answer from me?',
    mail2: 'Find invoices and payments waiting in my mail',
    mail3: 'Prepare replies to today’s mail and show them to me before sending',
    mailWatch: 'When mail arrives, tell me only if it needs me',

    calendar1: 'What do I have today and tomorrow?',
    calendar2: 'Find me two free hours this week',
    calendar3: 'Get me ready for my next meeting',
    calendarWatch: (app: string) => `Tell me when something new lands on my ${app}`,

    booking1: (app: string) => `Who booked time with me on ${app} this week?`,
    booking2: (app: string) => `Which hours do I leave open on ${app}?`,
    booking3: 'Get me ready for my next booking',
    bookingWatch: (app: string) => `Tell me about each new booking on ${app}`,

    chat1: (app: string) => `What did I miss on ${app} today?`,
    chat2: (app: string) => `Which messages on ${app} wait for my answer?`,
    chat3: (app: string) => `Sum up a conversation on ${app}: ask me which one`,
    chatWatch: (app: string) => `Tell me when someone needs me on ${app}`,

    support1: (app: string) => `Which conversations on ${app} have waited longest?`,
    support2: 'What do customers complain about most this week?',
    support3: (app: string) => `Draft answers to the oldest ones on ${app} without sending them`,
    supportWatch: (app: string) => `Tell me when something urgent arrives on ${app}`,

    issues1: (app: string) => `Show my open issues on ${app}, the urgent ones first`,
    issues2: (app: string) => `What is stuck on ${app}, and why?`,
    issues3: (app: string) => `Write an issue on ${app}: ask me about what`,
    issuesWatch: (app: string) => `Tell me when an issue is assigned to me on ${app}`,

    tasks1: (app: string) => `What is due this week on ${app}?`,
    tasks2: (app: string) => `Plan my day from my tasks on ${app}`,
    tasks3: (app: string) => `Add a task to ${app}: ask me which`,
    tasksWatch: (app: string) => `Tell me when a task of mine is late on ${app}`,

    docs1: (app: string) => `What changed on ${app} this week?`,
    docs2: (app: string) => `Find what is left to do in my notes on ${app}`,
    docs3: (app: string) => `Write a page on ${app}: ask me about what`,
    docsWatch: (app: string) => `Tell me when a page of mine changes on ${app}`,

    reading1: (app: string) => `What did I save on ${app} this week?`,
    reading2: (app: string) => `Find what I saved on ${app} about a topic: ask me which`,
    reading3: (app: string) => `Turn my latest highlights on ${app} into five ideas`,

    meetings1: (app: string) => `Sum up my last meeting on ${app}`,
    meetings2: 'What did I promise in this week’s meetings?',
    meetings3: 'Write the follow-up for my last meeting',
    meetingsWatch: (app: string) => `Sum up each new meeting on ${app} for me`,

    design1: (app: string) => `Show me what is newest on ${app}`,
    design2: (app: string) => `Turn a board on ${app} into a list of tasks: ask me which`,
    design3: (app: string) => `Draw a diagram on ${app}: ask me of what`,

    slides1: (app: string) => `Make a presentation on ${app}: ask me about what`,
    slides2: (app: string) => `Turn a document into slides on ${app}: ask me which`,
    slides3: (app: string) => `Show me my latest work on ${app}`,

    site1: (app: string) => `What did I publish last on ${app}?`,
    site2: 'Read my site as a visitor and tell me what to fix',
    site3: (app: string) => `Draft a new page on ${app}: ask me about what`,
    siteWatch: 'Tell me if my site stops answering',

    forms1: (app: string) => `Sum up this week’s answers on ${app}`,
    forms2: (app: string) => `Which of my forms on ${app} gets the most answers?`,
    forms3: (app: string) => `Make a form on ${app}: ask me what for`,
    formsWatch: (app: string) => `Tell me about each new answer on ${app}`,

    ads1: 'How are my ads doing this week?',
    ads2: 'Which campaigns spend without results?',
    ads3: 'Compare what a result costs me this month and last',
    adsWatch: 'Tell me when a campaign starts spending more than usual',

    newsletter1: (app: string) => `How did my last campaign on ${app} do?`,
    newsletter2: 'Which of my lists grew this month?',
    newsletter3: 'Draft the next newsletter and show it to me before sending',
    newsletterWatch: 'Tell me how each campaign did a day after it goes out',

    social1: 'Which of my posts did best this month?',
    social2: (app: string) => `What is scheduled on ${app} this week?`,
    social3: 'Plan next week’s posts as drafts',
    socialWatch: 'Tell me when a post does much better than usual',

    posts1: (app: string) => `What are people saying on ${app} about a topic? Ask me which.`,
    posts2: (app: string) => `Sum up what an account posted on ${app} this week: ask me which`,
    posts3: (app: string) => `Find the most shared posts on ${app} about my field: ask me which`,

    sales1: 'Which deals need me this week?',
    sales2: 'Who have I not written to in a month?',
    sales3: (app: string) => `Sum up this month’s sales on ${app}`,
    salesWatch: (app: string) => `Tell me when a deal moves on ${app}`,

    seo1: 'Which searches bring people to my site?',
    seo2: 'Which search positions did I lose this month?',
    seo3: 'Compare my site with another one: ask me which',

    payments1: 'How much came in this week, and from whom?',
    payments2: 'Which payments failed, and why?',
    payments3: 'List the refunds and disputes still open',
    paymentsWatch: (app: string) => `Tell me when a payment fails on ${app}`,

    books1: 'Which invoices are still unpaid?',
    books2: 'Where did the money go this month?',
    books3: 'What do I have to pay in the next two weeks?',
    booksWatch: (app: string) => `Tell me when a large payment leaves on ${app}`,

    shop1: 'How are sales going this week?',
    shop2: 'Which orders wait to be sent?',
    shop3: 'What is about to run out of stock?',
    shopWatch: (app: string) => `Tell me about each new order on ${app}`,

    files1: (app: string) => `Find the latest version of a file on ${app}: ask me which`,
    files2: (app: string) => `What changed in my files on ${app} this week?`,
    files3: (app: string) => `Sum up the documents of a folder on ${app}: ask me which`,

    tables1: (app: string) => `What tables do I have on ${app}, and what is in them?`,
    tables2: (app: string) => `Answer a question with my data on ${app}: ask me which`,
    tables3: (app: string) => `Find gaps and repeated rows on ${app}`,

    database1: (app: string) => `What databases do I have on ${app}, and what is in them?`,
    database2: 'Is anything slow or in trouble?',
    database3: 'Answer a question with the data, only reading: ask me which',

    search1: 'Look something up with sources: ask me what',
    search2: 'Compare two things for me with sources: ask me which',
    search3: 'What is new this week about a topic? Ask me which.',

    papers1: 'What does research say about a question? Ask me which.',
    papers2: 'Find the most cited studies on a topic: ask me which',
    papers3: 'Compare what two studies found: ask me which',

    learn1: (app: string) => `Explain something from ${app} to me: ask me what`,
    learn2: (app: string) => `Find the right way to do something on ${app}: ask me what`,
    learn3: 'Check a piece of my code against the documentation: ask me which',

    deploys1: (app: string) => `Did my last deploys on ${app} go well?`,
    deploys2: 'What is failing right now, and why?',
    deploys3: (app: string) => `What do I run on ${app}, and is it all needed?`,
    deploysWatch: (app: string) => `Tell me when a deploy fails on ${app}`,

    errors1: 'What broke since yesterday?',
    errors2: 'Which problem affects the most people?',
    errors3: 'Explain the newest one and its likely cause',
    errorsWatch: (app: string) => `Tell me when something new breaks on ${app}`,

    product1: 'What changed in how people use my product this week?',
    product2: 'Where do people give up?',
    product3: 'Which features are used most?',
    productWatch: 'Tell me when new accounts fall below normal',

    tool1: (app: string) => `What can you do for me with ${app}?`,
    tool2: (app: string) => `Show me what I have on ${app}`,
    tool3: (app: string) => `Do something on ${app} for me: ask me what`,
  },
  es: {
    ask: 'Pedir',
    askTo: (agent: string) => `Pedir a ${agent}`,
    askWho: 'A qué agente',
    keepEye: 'Seguirlo de cerca',

    mail1: '¿Qué correos necesitan una respuesta mía?',
    mail2: 'Buscar facturas y pagos pendientes en mi correo',
    mail3: 'Preparar respuestas al correo de hoy y mostrarlas antes de enviar',
    mailWatch: 'Cuando llegue un correo, avisarme solo si me necesita',

    calendar1: '¿Qué tengo hoy y mañana?',
    calendar2: 'Buscarme dos horas libres esta semana',
    calendar3: 'Prepararme para mi próxima reunión',
    calendarWatch: (app: string) => `Avisarme cuando aparezca algo nuevo en ${app}`,

    booking1: (app: string) => `¿Quién reservó tiempo conmigo en ${app} esta semana?`,
    booking2: (app: string) => `¿Qué horas dejo libres en ${app}?`,
    booking3: 'Prepararme para mi próxima reserva',
    bookingWatch: (app: string) => `Avisarme de cada reserva nueva en ${app}`,

    chat1: (app: string) => `¿Qué me perdí hoy en ${app}?`,
    chat2: (app: string) => `¿Qué mensajes de ${app} esperan mi respuesta?`,
    chat3: (app: string) => `Resumir una conversación de ${app}: preguntarme cuál`,
    chatWatch: (app: string) => `Avisarme cuando alguien me necesite en ${app}`,

    support1: (app: string) => `¿Qué conversaciones de ${app} esperan hace más tiempo?`,
    support2: '¿De qué se quejan más los clientes esta semana?',
    support3: (app: string) => `Redactar respuestas a las más viejas de ${app}, sin enviarlas`,
    supportWatch: (app: string) => `Avisarme cuando llegue algo urgente a ${app}`,

    issues1: (app: string) => `Mostrar mis incidencias abiertas en ${app}, primero las urgentes`,
    issues2: (app: string) => `¿Qué está trabado en ${app}, y por qué?`,
    issues3: (app: string) => `Escribir una incidencia en ${app}: preguntarme sobre qué`,
    issuesWatch: (app: string) => `Avisarme cuando me asignen una incidencia en ${app}`,

    tasks1: (app: string) => `¿Qué vence esta semana en ${app}?`,
    tasks2: (app: string) => `Planear mi día con mis tareas de ${app}`,
    tasks3: (app: string) => `Agregar una tarea a ${app}: preguntarme cuál`,
    tasksWatch: (app: string) => `Avisarme cuando una tarea mía se atrase en ${app}`,

    docs1: (app: string) => `¿Qué cambió en ${app} esta semana?`,
    docs2: (app: string) => `Buscar lo que falta hacer en mis notas de ${app}`,
    docs3: (app: string) => `Escribir una página en ${app}: preguntarme sobre qué`,
    docsWatch: (app: string) => `Avisarme cuando cambie una página mía en ${app}`,

    reading1: (app: string) => `¿Qué guardé en ${app} esta semana?`,
    reading2: (app: string) => `Buscar lo que guardé en ${app} sobre un tema: preguntarme cuál`,
    reading3: (app: string) => `Convertir mis últimos subrayados de ${app} en cinco ideas`,

    meetings1: (app: string) => `Resumir mi última reunión en ${app}`,
    meetings2: '¿Qué prometí en las reuniones de esta semana?',
    meetings3: 'Escribir el seguimiento de mi última reunión',
    meetingsWatch: (app: string) => `Resumirme cada reunión nueva de ${app}`,

    design1: (app: string) => `Mostrarme lo más nuevo de ${app}`,
    design2: (app: string) =>
      `Convertir un tablero de ${app} en una lista de tareas: preguntarme cuál`,
    design3: (app: string) => `Dibujar un diagrama en ${app}: preguntarme de qué`,

    slides1: (app: string) => `Hacer una presentación en ${app}: preguntarme sobre qué`,
    slides2: (app: string) => `Convertir un documento en diapositivas con ${app}: preguntarme cuál`,
    slides3: (app: string) => `Mostrarme mis últimos trabajos en ${app}`,

    site1: (app: string) => `¿Qué fue lo último que publiqué en ${app}?`,
    site2: 'Leer mi sitio como una visita y decirme qué arreglar',
    site3: (app: string) => `Redactar una página nueva en ${app}: preguntarme sobre qué`,
    siteWatch: 'Avisarme si mi sitio deja de responder',

    forms1: (app: string) => `Resumir las respuestas de esta semana en ${app}`,
    forms2: (app: string) => `¿Qué formulario mío de ${app} recibe más respuestas?`,
    forms3: (app: string) => `Hacer un formulario en ${app}: preguntarme para qué`,
    formsWatch: (app: string) => `Avisarme de cada respuesta nueva en ${app}`,

    ads1: '¿Cómo van mis anuncios esta semana?',
    ads2: '¿Qué campañas gastan sin resultados?',
    ads3: 'Comparar lo que cuesta un resultado este mes y el pasado',
    adsWatch: 'Avisarme cuando una campaña empiece a gastar más de lo normal',

    newsletter1: (app: string) => `¿Cómo le fue a mi última campaña en ${app}?`,
    newsletter2: '¿Qué listas mías crecieron este mes?',
    newsletter3: 'Redactar el próximo boletín y mostrarlo antes de enviar',
    newsletterWatch: 'Contarme cómo le fue a cada campaña un día después de salir',

    social1: '¿Qué publicaciones mías funcionaron mejor este mes?',
    social2: (app: string) => `¿Qué hay programado en ${app} esta semana?`,
    social3: 'Planear las publicaciones de la próxima semana como borradores',
    socialWatch: 'Avisarme cuando una publicación funcione mucho mejor de lo normal',

    posts1: (app: string) => `¿Qué se dice en ${app} sobre un tema? Preguntarme cuál.`,
    posts2: (app: string) =>
      `Resumir lo que publicó una cuenta en ${app} esta semana: preguntarme cuál`,
    posts3: (app: string) =>
      `Buscar lo más compartido en ${app} sobre mi rubro: preguntarme cuál es`,

    sales1: '¿Qué negocios me necesitan esta semana?',
    sales2: '¿A quién no le escribo hace un mes?',
    sales3: (app: string) => `Resumir las ventas de este mes en ${app}`,
    salesWatch: (app: string) => `Avisarme cuando un negocio avance en ${app}`,

    seo1: '¿Qué búsquedas traen gente a mi sitio?',
    seo2: '¿Qué posiciones de búsqueda perdí este mes?',
    seo3: 'Comparar mi sitio con otro: preguntarme con cuál',

    payments1: '¿Cuánto entró esta semana, y de quién?',
    payments2: '¿Qué pagos fallaron, y por qué?',
    payments3: 'Listar los reembolsos y disputas abiertos',
    paymentsWatch: (app: string) => `Avisarme cuando falle un pago en ${app}`,

    books1: '¿Qué facturas siguen sin pagarse?',
    books2: '¿En qué se fue el dinero este mes?',
    books3: '¿Qué tengo que pagar en las próximas dos semanas?',
    booksWatch: (app: string) => `Avisarme cuando salga un pago grande en ${app}`,

    shop1: '¿Cómo van las ventas esta semana?',
    shop2: '¿Qué pedidos esperan ser enviados?',
    shop3: '¿Qué está por quedarse sin stock?',
    shopWatch: (app: string) => `Avisarme de cada pedido nuevo en ${app}`,

    files1: (app: string) => `Buscar la última versión de un archivo en ${app}: preguntarme cuál`,
    files2: (app: string) => `¿Qué cambió en mis archivos de ${app} esta semana?`,
    files3: (app: string) => `Resumir los documentos de una carpeta de ${app}: preguntarme cuál`,

    tables1: (app: string) => `¿Qué tablas tengo en ${app}, y qué hay en ellas?`,
    tables2: (app: string) => `Responder una pregunta con mis datos de ${app}: preguntarme cuál`,
    tables3: (app: string) => `Buscar huecos y filas repetidas en ${app}`,

    database1: (app: string) => `¿Qué bases de datos tengo en ${app}, y qué hay en ellas?`,
    database2: '¿Hay algo lento o con problemas?',
    database3: 'Responder una pregunta con los datos, solo leyendo: preguntarme cuál',

    search1: 'Averiguar algo con fuentes: preguntarme qué',
    search2: 'Comparar dos cosas con fuentes: preguntarme cuáles',
    search3: '¿Qué hay de nuevo esta semana sobre un tema? Preguntarme cuál.',

    papers1: '¿Qué dicen los estudios sobre una pregunta? Preguntarme cuál.',
    papers2: 'Buscar los estudios más citados sobre un tema: preguntarme cuál',
    papers3: 'Comparar lo que hallaron dos estudios: preguntarme cuáles',

    learn1: (app: string) => `Explicarme algo de ${app}: preguntarme qué`,
    learn2: (app: string) => `Buscar la forma correcta de hacer algo en ${app}: preguntarme qué`,
    learn3: 'Revisar una parte de mi código con la documentación: preguntarme cuál',

    deploys1: (app: string) => `¿Salieron bien mis últimos despliegues en ${app}?`,
    deploys2: '¿Qué está fallando ahora, y por qué?',
    deploys3: (app: string) => `¿Qué tengo corriendo en ${app}, y hace falta todo?`,
    deploysWatch: (app: string) => `Avisarme cuando falle un despliegue en ${app}`,

    errors1: '¿Qué se rompió desde ayer?',
    errors2: '¿Qué problema afecta a más gente?',
    errors3: 'Explicar el más nuevo y su causa probable',
    errorsWatch: (app: string) => `Avisarme cuando se rompa algo nuevo en ${app}`,

    product1: '¿Qué cambió esta semana en el uso de mi producto?',
    product2: '¿Dónde abandona la gente?',
    product3: '¿Qué funciones se usan más?',
    productWatch: 'Avisarme cuando los registros caigan por debajo de lo normal',

    tool1: (app: string) => `¿Qué se puede hacer con ${app}?`,
    tool2: (app: string) => `Mostrarme lo que tengo en ${app}`,
    tool3: (app: string) => `Hacer algo en ${app}: preguntarme qué`,
  },
});

export type AskStrings = (typeof askStrings)['en'];
