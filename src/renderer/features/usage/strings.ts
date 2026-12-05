import { defineStrings } from '../../../shared/i18n';

export const usageStrings = defineStrings({
  en: {
    usage: 'Plan usage',
    usageOf: (tool: string) => `${tool} usage`,
    resets: (clock: string) => `resets ${clock}`,
    inTime: (left: string) => `in ${left}`,
    updated: (ago: string) => `Updated ${ago} ago`,
    updatedNow: 'Updated just now',
    warning: (window: string, percent: string) => `${window} limit ${percent} used`,
    warningResets: (window: string, percent: string, clock: string) =>
      `${window} limit ${percent} used · resets ${clock}`,
    // Settings
    warnAt: 'Warn when a limit is this full',
    warnAtTip:
      'The composer says so above the message once a plan window of its tool passes this share, and the usage ring turns to the warning color',
  },
  es: {
    usage: 'Uso del plan',
    usageOf: (tool: string) => `Uso de ${tool}`,
    resets: (clock: string) => `se reinicia ${clock}`,
    inTime: (left: string) => `en ${left}`,
    updated: (ago: string) => `Actualizado hace ${ago}`,
    updatedNow: 'Actualizado ahora',
    warning: (window: string, percent: string) => `Límite ${window}: ${percent} usado`,
    warningResets: (window: string, percent: string, clock: string) =>
      `Límite ${window}: ${percent} usado · se reinicia ${clock}`,
    warnAt: 'Avisar cuando un límite esté así de lleno',
    warnAtTip:
      'El editor lo dice encima del mensaje cuando una ventana del plan de su herramienta pasa de esta proporción, y el anillo de uso toma el color de aviso',
  },
});
