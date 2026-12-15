import { aLaHora, defineStrings } from '../../../shared/i18n';

/** Spanish span adjectives agree with "créditos": "Créditos mensuales". */
const CREDIT_SPANS: Readonly<Record<string, string>> = {
  Diario: 'diarios',
  Semanal: 'semanales',
  Mensual: 'mensuales',
  Anual: 'anuales',
};

export const usageStrings = defineStrings({
  en: {
    usage: 'Plan usage',
    usageOf: (tool: string) => `${tool} usage`,
    // A window's own line in the popover: the clock time says it once.
    resets: (clock: string) => `Resets ${clock}`,
    // A piece of one line after a percentage: "62 % · resets 3:45 pm".
    lineResets: (clock: string) => `resets ${clock}`,
    underMinute: 'under a minute',
    // A figure that is not current says when the tool gave it.
    asOf: (ago: string) => `As of ${ago} ago`,
    asOfFailed: (ago: string) => `As of ${ago} ago · could not be read again`,
    reading: 'Reading usage…',
    // An account of a tool with several whose figure is not here: its one line in the popover.
    notKnown: 'Usage not known yet',
    signedOut: 'Signed out',
    // A tool with no figure that refused a turn on its limit: its own sentence, untouched.
    refused: (tool: string, text: string) => `${tool} said: ${text}`,
    seen: (clock: string) => `Seen ${clock}`,
    warning: (limit: string, percent: string) => `${limit}: ${percent} used`,
    // A full window is said in these words in every place, in place of "100 %".
    reached: 'Limit reached',
    reachedOf: (limit: string) => `${limit} reached`,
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
    // A window the tool counts in credits ("Monthly credit limit", as Codex says it).
    creditsOf: (window: string) => `${window} credits`,
    creditLimitOf: (window: string) => `${window} credit limit`,
    // Settings
    warnAt: 'Warn at',
    warnAtTip:
      'The composer says so above the message once a plan window of its tool passes this share, and the usage ring turns to the warning color',
  },
  es: {
    usage: 'Uso del plan',
    usageOf: (tool: string) => `Uso de ${tool}`,
    resets: (clock: string) => `Se restablece ${aLaHora(clock)}`,
    lineResets: (clock: string) => `se restablece ${aLaHora(clock)}`,
    underMinute: 'menos de un minuto',
    asOf: (ago: string) => `Leído hace ${ago}`,
    asOfFailed: (ago: string) => `Leído hace ${ago} · no se pudo actualizar`,
    reading: 'Leyendo el uso…',
    notKnown: 'Uso aún desconocido',
    signedOut: 'Sin sesión',
    refused: (tool: string, text: string) => `${tool} dijo: ${text}`,
    seen: (clock: string) => `Visto ${aLaHora(clock)}`,
    warning: (limit: string, percent: string) => `${limit}: ${percent} usado`,
    reached: 'Límite alcanzado',
    reachedOf: (limit: string) => `${limit} alcanzado`,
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
    // "Créditos mensuales", "Créditos de 5 horas"; "Límite mensual de créditos".
    creditsOf: (window: string) =>
      /^\d/.test(window)
        ? `Créditos de ${window}`
        : `Créditos ${CREDIT_SPANS[window] ?? window.toLowerCase()}`,
    creditLimitOf: (window: string) =>
      /^\d/.test(window)
        ? `Límite de créditos de ${window}`
        : `Límite ${window.toLowerCase()} de créditos`,
    warnAt: 'Avisar al llegar a',
    warnAtTip:
      'El editor lo dice encima del mensaje cuando una ventana del plan de su herramienta pasa de esta proporción, y el anillo de uso toma el color de aviso',
  },
});
