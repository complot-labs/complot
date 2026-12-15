import { defineStrings } from '../../../../shared/i18n';

/** The words of the Environment tab. */
export const environmentStrings = defineStrings({
  en: {
    environment: 'Environment',
    where: 'Where it runs',
    changes: 'Changes',
    working: 'Who is working',
    running: 'What is running',
    thisComputer: 'This computer',
    worktree: 'Worktree',
    filesChanged: (count: number) => (count === 1 ? '1 file changed' : `${count} files changed`),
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
    filesChanged: (count: number) =>
      count === 1 ? '1 archivo modificado' : `${count} archivos modificados`,
    agentRunning: 'Trabajando',
    agentDone: 'Hecho',
    agentFailed: 'Falló',
    agentStopped: 'Detenido',
  },
});
