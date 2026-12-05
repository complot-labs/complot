import { defineStrings } from '../../shared/i18n';

/** Words the agents domain shows the person: notices in conversations and requests. */
export const agentStrings = defineStrings({
  en: {
    remembered: (text: string) => `Remembered: ${text}`,
    rememberUndone: (text: string) => `Forgot again: ${text}`,
    forgot: (text: string) => `Forgot: ${text}`,
    questionOpen: (text: string) => `Waiting for your answer: ${text}`,
    questionAnswered: (text: string, answer: string) => `${text} — you answered: ${answer}`,
    questionDismissed: (text: string) => `Not answered: ${text}`,
    answerLabel: 'Answer',
    noReply: (name: string, minutes: number) => `${name} did not reply within ${minutes} min.`,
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
    notifyTitle: (name: string) => name,
    paused: (name: string) => `${name} is paused.`,
    // The chief of staff's template: the person can rename and reshape it.
    chiefName: 'Chief of staff',
    chiefRole: 'Leads your other agents and hands them the work',
    chiefInstructions:
      'Be my one point of contact. When I give you work, hand it to the agent whose job it is and tell me when it is done. Keep routine routing off my plate and bring me in only when a decision needs me. Keep your updates short.',
  },
  es: {
    remembered: (text: string) => `Recordado: ${text}`,
    rememberUndone: (text: string) => `Olvidado de nuevo: ${text}`,
    forgot: (text: string) => `Olvidado: ${text}`,
    questionOpen: (text: string) => `Esperando tu respuesta: ${text}`,
    questionAnswered: (text: string, answer: string) => `${text} — respondiste: ${answer}`,
    questionDismissed: (text: string) => `Sin respuesta: ${text}`,
    answerLabel: 'Responder',
    noReply: (name: string, minutes: number) => `${name} no respondió en ${minutes} min.`,
    routinePaused: (name: string) =>
      `La rutina «${name}» falló tres veces seguidas y está en pausa. Reanúdala cuando esté arreglada.`,
    routineStarted: (name: string) => `Rutina: ${name}`,
    routineCreate: (agent: string, name: string) => `${agent} quiere crear la rutina «${name}»`,
    routineChange: (agent: string, name: string) => `${agent} quiere cambiar la rutina «${name}»`,
    routineFirst:
      'Las rutinas empiezan turnos con un temporizador mientras Complot está abierto (también en la bandeja). Cada ejecución usa tu suscripción a la herramienta, como si enviaras tú el mensaje.',
    allow: 'Permitir',
    deny: 'Denegar',
    notifyTitle: (name: string) => name,
    paused: (name: string) => `${name} está en pausa.`,
    chiefName: 'Jefe de gabinete',
    chiefRole: 'Dirige a tus otros agentes y les reparte el trabajo',
    chiefInstructions:
      'Sé mi único punto de contacto. Cuando te dé trabajo, pásaselo al agente al que le toca y avísame cuando esté hecho. Encárgate tú de repartir el trabajo y tráeme solo las decisiones que me necesitan. Que tus mensajes sean breves.',
  },
});
