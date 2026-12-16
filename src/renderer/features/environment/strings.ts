import { defineStrings } from '../../../shared/i18n';

/** The words of the Environment cards and of their switch in the thread's header. */
export const environmentStrings = defineStrings({
  en: {
    environment: 'Environment',
    where: 'Where it runs',
    changes: 'Changes',
    working: 'Who is working',
    running: 'What is running',
    thisComputer: 'This computer',
    worktree: 'Worktree',
    more: (count: number) => `${count} more`,
    agentRunning: 'Working',
    agentDone: 'Done',
    agentFailed: 'Failed',
    agentStopped: 'Stopped',
  },
  es: {
    environment: 'Entorno',
    where: 'Dónde se ejecuta',
    changes: 'Cambios',
    working: 'Quién trabaja',
    running: 'Qué se ejecuta',
    thisComputer: 'Este equipo',
    worktree: 'Worktree',
    more: (count: number) => `${count} más`,
    agentRunning: 'Trabajando',
    agentDone: 'Hecho',
    agentFailed: 'Falló',
    agentStopped: 'Detenido',
  },
});
