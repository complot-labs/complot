import { defineStrings } from '../shared/i18n';

/** Strings main shows itself: the tray menu and native dialogs. */
export const mainStrings = defineStrings({
  en: {
    trayOpen: 'Open',
    // The menu hangs from the icon, far from the window: the row names what it ends.
    trayQuit: 'Quit Complot',
    quitTitle: 'Quit Complot?',
    quitBusy: (count: number) =>
      count === 1 ? '1 task is still running' : `${count} tasks are still running`,
    quitDetail: 'Quitting stops everything that is running',
    // The same in one line, for the app's own dialog.
    quitBody: (count: number) =>
      count === 1 ? '1 task is running and will stop' : `${count} tasks are running and will stop`,
    quitConfirm: 'Quit',
    quitCancel: 'Cancel',
    windowStopped: 'The window stopped three times in a minute',
    // Its agents and terminals live in another process.
    windowStoppedDetail: 'What was running goes on',
    windowAgain: 'Open it again',
    windowQuit: 'Quit Complot',
  },
  es: {
    trayOpen: 'Abrir',
    trayQuit: 'Salir de Complot',
    quitTitle: '¿Salir de Complot?',
    quitBusy: (count: number) =>
      count === 1 ? 'Hay 1 tarea en marcha' : `Hay ${count} tareas en marcha`,
    quitDetail: 'Al salir se detiene todo lo que está en marcha',
    quitBody: (count: number) =>
      count === 1
        ? 'Hay 1 tarea en marcha y se detendrá'
        : `Hay ${count} tareas en marcha y se detendrán`,
    quitConfirm: 'Salir',
    quitCancel: 'Cancelar',
    windowStopped: 'La ventana se detuvo tres veces en un minuto',
    windowStoppedDetail: 'Lo que estaba en marcha sigue',
    windowAgain: 'Abrirla de nuevo',
    windowQuit: 'Salir de Complot',
  },
});
