import { aLaHora, defineStrings } from '../../../shared/i18n';

export const toolUpdatesStrings = defineStrings({
  en: {
    section: 'Tool updates',
    check: 'Check for tool updates',
    checkTip:
      'At start and every 6 h, the newest version of each installed tool is read where it was installed from. Off: nothing is contacted.',
    newer: (installed: string, latest: string) => `${installed} → ${latest}`,
    update: 'Update',
    updating: 'Updating…',
    updated: (version: string) => `Updated to ${version}`,
    failed: (code: number | null) =>
      code === null ? 'The update failed' : `The update failed (exit code ${code})`,
    unchanged: 'The update ended, but the version did not change',
    notStarted: 'The update could not start',
    elsewhere: 'Update it the way it was installed',
    readFailed: 'Could not check for a newer version',
    close: 'Close',
    retry: 'Try again',
    terminal: (tool: string) => `Update of ${tool}`,
    notice: (count: number) =>
      count === 1 ? '1 tool has an update' : `${count} tools have updates`,
    show: 'Show',
    lastCheck: 'Last check',
    checking: 'Checking…',
    notChecked: 'Not checked yet',
    checkedAt: (when: string) => `Checked ${when}`,
    checkNow: 'Check now',
  },
  es: {
    section: 'Actualizaciones de herramientas',
    check: 'Buscar actualizaciones de las herramientas',
    checkTip:
      'Al iniciar y cada 6 h se lee la versión más reciente de cada herramienta instalada, donde se instaló. Desactivado: no se contacta nada.',
    newer: (installed: string, latest: string) => `${installed} → ${latest}`,
    update: 'Actualizar',
    updating: 'Actualizando…',
    updated: (version: string) => `Se actualizó a ${version}`,
    failed: (code: number | null) =>
      code === null
        ? 'La actualización falló'
        : `La actualización falló (código de salida ${code})`,
    unchanged: 'La actualización terminó, pero la versión no cambió',
    notStarted: 'No se pudo iniciar la actualización',
    elsewhere: 'Actualizarla como se instaló',
    readFailed: 'No se pudo verificar si hay una versión más reciente',
    close: 'Cerrar',
    retry: 'Reintentar',
    terminal: (tool: string) => `Actualización de ${tool}`,
    notice: (count: number) =>
      count === 1
        ? '1 herramienta tiene una actualización'
        : `${count} herramientas tienen actualizaciones`,
    show: 'Ver',
    lastCheck: 'Última búsqueda',
    checking: 'Buscando…',
    notChecked: 'Aún sin buscar',
    checkedAt: (when: string) => `Última búsqueda ${aLaHora(when)}`,
    checkNow: 'Buscar ahora',
  },
});
