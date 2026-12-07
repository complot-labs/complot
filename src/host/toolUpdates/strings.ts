import { defineStrings } from '../../shared/i18n';

/** Words the tool updates domain writes itself: the title of an update's terminal. */
export const toolUpdatesHostStrings = defineStrings({
  en: {
    terminalTitle: (tool: string) => `Update ${tool}`,
    noPowerShell: 'PowerShell was not found on this computer',
  },
  es: {
    terminalTitle: (tool: string) => `Actualizar ${tool}`,
    noPowerShell: 'No se encontró PowerShell en este equipo',
  },
});
