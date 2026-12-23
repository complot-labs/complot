import { defineStrings } from '../../shared/i18n';

/** What the updater says itself: the question before a restart that would stop work. */
export const updateStrings = defineStrings({
  en: {
    title: 'Restart to update?',
    busy: (count: number) =>
      count === 1 ? '1 task is still running' : `${count} tasks are still running`,
    detail: 'Restarting stops them. The update installs and Complot opens again.',
    // The same in one line, for the app's own dialog.
    body: (count: number) =>
      count === 1 ? '1 task is running and will stop' : `${count} tasks are running and will stop`,
    confirm: 'Restart and update',
    cancel: 'Not now',
    badFeed: 'The update feed answered with something that is not a release',
    badFile: 'The downloaded update did not match its checksum and was removed',
    noFile: 'The new version has no installer yet',
    offline: 'There is no connection to the update server',
    stalled: 'The download stopped receiving data and was dropped',
    unreachable: (status: string) => `The update feed could not be reached (${status})`,
  },
  es: {
    title: '¿Reiniciar para actualizar?',
    busy: (count: number) =>
      count === 1 ? 'Hay 1 tarea en marcha' : `Hay ${count} tareas en marcha`,
    detail: 'Al reiniciar se detienen. La actualización se instala y Complot vuelve a abrirse.',
    body: (count: number) =>
      count === 1
        ? 'Hay 1 tarea en marcha y se detendrá'
        : `Hay ${count} tareas en marcha y se detendrán`,
    confirm: 'Reiniciar y actualizar',
    cancel: 'Ahora no',
    badFeed: 'El servidor de actualizaciones respondió con algo que no es una versión',
    badFile: 'La actualización descargada no coincidía con su suma de control y se eliminó',
    noFile: 'La versión nueva aún no tiene instalador',
    offline: 'No hay conexión con el servidor de actualizaciones',
    stalled: 'La descarga dejó de recibir datos y se descartó',
    unreachable: (status: string) => `No se pudo llegar al servidor de actualizaciones (${status})`,
  },
});
