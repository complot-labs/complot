import { defineStrings } from '../shared/i18n';

/** Strings main shows itself: the tray menu and native dialogs. */
export const mainStrings = defineStrings({
  en: {
    trayOpen: 'Open',
    trayQuit: 'Quit',
    quitTitle: 'Quit Complot?',
    quitBusy: (count: number) =>
      count === 1 ? '1 task is still running.' : `${count} tasks are still running.`,
    quitDetail: 'Quitting stops everything that is running.',
    quitConfirm: 'Quit',
    quitCancel: 'Cancel',
  },
  es: {
    trayOpen: 'Abrir',
    trayQuit: 'Salir',
    quitTitle: '¿Salir de Complot?',
    quitBusy: (count: number) =>
      count === 1 ? 'Hay 1 tarea en marcha.' : `Hay ${count} tareas en marcha.`,
    quitDetail: 'Al salir se detiene todo lo que está en marcha.',
    quitConfirm: 'Salir',
    quitCancel: 'Cancelar',
  },
});
