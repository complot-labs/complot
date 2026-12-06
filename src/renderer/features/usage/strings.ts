import { defineStrings } from '../../../shared/i18n';

export const usageStrings = defineStrings({
  en: {
    usage: 'Plan usage',
    usageOf: (tool: string) => `${tool} usage`,
    // A window's own line in the popover: the clock time says it once.
    resets: (clock: string) => `Resets ${clock}`,
    // Pieces of one line after a percentage: "62 % · resets 3:45 pm · in 1 h 12 min".
    lineResets: (clock: string) => `resets ${clock}`,
    lineIn: (left: string) => `in ${left}`,
    underMinute: 'under a minute',
    updated: (ago: string) => `Updated ${ago} ago`,
    updatedNow: 'Updated just now',
    warning: (limit: string, percent: string) => `${limit}: ${percent} used`,
    warningResets: (limit: string, percent: string, clock: string) =>
      `${limit}: ${percent} used · resets ${clock}`,
    // Plan windows: the tool sends an id or a short label, the app writes the name.
    windowMinutes: (count: number) => `${count}-minute`,
    windowHours: (count: number) => `${count}-hour`,
    windowDays: (count: number) => `${count}-day`,
    windowDaily: 'Daily',
    windowWeekly: 'Weekly',
    windowMonthly: 'Monthly',
    windowAnnual: 'Yearly',
    windowFor: (window: string, scope: string) => `${window} · ${scope}`,
    limitOf: (window: string) => `${window} limit`,
    limitFor: (window: string, scope: string) => `${window} limit for ${scope}`,
    // Settings
    warnAt: 'Warn when a limit is this full',
    warnAtTip:
      'The composer says so above the message once a plan window of its tool passes this share, and the usage ring turns to the warning color',
  },
  es: {
    usage: 'Uso del plan',
    usageOf: (tool: string) => `Uso de ${tool}`,
    resets: (clock: string) => `Se restablece ${clock}`,
    lineResets: (clock: string) => `se restablece ${clock}`,
    lineIn: (left: string) => `en ${left}`,
    underMinute: 'menos de un minuto',
    updated: (ago: string) => `Actualizado hace ${ago}`,
    updatedNow: 'Actualizado ahora',
    warning: (limit: string, percent: string) => `${limit}: ${percent} usado`,
    warningResets: (limit: string, percent: string, clock: string) =>
      `${limit}: ${percent} usado · se restablece ${clock}`,
    windowMinutes: (count: number) => (count === 1 ? '1 minuto' : `${count} minutos`),
    windowHours: (count: number) => (count === 1 ? '1 hora' : `${count} horas`),
    windowDays: (count: number) => (count === 1 ? '1 día' : `${count} días`),
    windowDaily: 'Diario',
    windowWeekly: 'Semanal',
    windowMonthly: 'Mensual',
    windowAnnual: 'Anual',
    windowFor: (window: string, scope: string) => `${window} · ${scope}`,
    // "Límite de 5 horas", "Límite semanal": a length takes "de", an adjective follows the noun.
    limitOf: (window: string) =>
      /^\d/.test(window) ? `Límite de ${window}` : `Límite ${window.toLowerCase()}`,
    limitFor: (window: string, scope: string) =>
      /^\d/.test(window)
        ? `Límite de ${window} de ${scope}`
        : `Límite ${window.toLowerCase()} de ${scope}`,
    warnAt: 'Avisar cuando un límite esté así de lleno',
    warnAtTip:
      'El editor lo dice encima del mensaje cuando una ventana del plan de su herramienta pasa de esta proporción, y el anillo de uso toma el color de aviso',
  },
});
