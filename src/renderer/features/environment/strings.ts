import { defineStrings } from '../../../shared/i18n';

/** The words of the Environment cards and of their switch in the thread's header. */
export const environmentStrings = defineStrings({
  en: {
    environment: 'Environment',
    changes: 'Changes',
    working: 'Who is working',
    running: 'What is running',
    more: (count: number) => `${count} more`,
    agentRunning: 'Working',
    agentDone: 'Done',
    agentFailed: 'Failed',
    agentStopped: 'Stopped',
  },
  es: {
    environment: 'Entorno',
    changes: 'Cambios',
    working: 'Quién trabaja',
    running: 'Qué se ejecuta',
    more: (count: number) => `${count} más`,
    agentRunning: 'Trabajando',
    agentDone: 'Hecho',
    agentFailed: 'Falló',
    agentStopped: 'Detenido',
  },
});
